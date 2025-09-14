/**
 * @license
 * SPDX-License-Identifier: Apache-2.0
 */

const express = require('express');
const path = require('path');
const { SecretManagerServiceClient } = require('@google-cloud/secret-manager');

const app = express();
app.use(express.json({ limit: '10mb' }));
app.use(express.static(path.join(__dirname, 'dist')));

const port = process.env.PORT || 8080;
let geminiApiKey;

// This is the JSON schema we expect from the Gemini API.
// Defining it on the server ensures a consistent response structure.
const RESPONSE_SCHEMA = {
  type: 'OBJECT',
  properties: {
    isIdentifiable: { type: 'BOOLEAN' },
    reasonIfNot: { type: 'STRING' },
    objectName: { type: 'STRING' },
    carbonEstimateKgCO2e: { type: 'NUMBER' },
    explanation: { type: 'STRING' },
    breakdown: {
      type: 'OBJECT',
      properties: {
        materials: { type: 'NUMBER' },
        production: { type: 'NUMBER' },
        transport: { type: 'NUMBER' },
        packaging: { type: 'NUMBER' },
      },
      required: ['materials', 'production', 'transport', 'packaging'],
    },
    alternatives: {
      type: 'ARRAY',
      items: {
        type: 'OBJECT',
        properties: {
          name: { type: 'STRING' },
          reason: { type: 'STRING' },
          tip: { type: 'STRING' },
        },
        required: ['name', 'reason', 'tip'],
      },
    },
    sources: {
      type: 'ARRAY',
      items: {
        type: 'OBJECT',
        properties: {
          title: { type: 'STRING' },
          url: { type: 'STRING' },
        },
        required: ['title', 'url'],
      },
    },
    boundingBox: {
      type: 'OBJECT',
      properties: {
        x: { type: 'NUMBER' },
        y: { type: 'NUMBER' },
        width: { type: 'NUMBER' },
        height: { type: 'NUMBER' },
      },
      required: ['x', 'y', 'width', 'height'],
    },
  },
};


// --- Secret Manager Integration ---
async function accessGeminiApiKey() {
    if (geminiApiKey) return;

    // For local development, fallback to an env var.
    if (process.env.NODE_ENV !== 'production' && process.env.GOOGLE_API_KEY) {
        console.log('Local development: Using GOOGLE_API_KEY from environment.');
        geminiApiKey = process.env.GOOGLE_API_KEY;
        return;
    }
    
    const projectId = process.env.GCP_PROJECT_ID;
    if (!projectId) {
      throw new Error('GCP_PROJECT_ID environment variable is not set.');
    }
    
    const secretName = `projects/${projectId}/secrets/CarbonScanAPI/versions/latest`;

    try {
        const client = new SecretManagerServiceClient();
        console.log(`Fetching secret: ${secretName}`);
        const [version] = await client.accessSecretVersion({ name: secretName });
        
        const payload = version.payload.data.toString('utf8');
        geminiApiKey = payload;
        console.log('Successfully fetched API key from Secret Manager.');
    } catch (error) {
        console.error('Failed to access secret from Secret Manager.', error);
        throw new Error('Could not load API key. The server cannot start.');
    }
}


// --- API Endpoints ---

app.get('/api/health', (req, res) => {
    res.status(geminiApiKey ? 200 : 500).json({ status: geminiApiKey ? 'ok' : 'error' });
});

app.post('/api/generate', async (req, res) => {
    if (!geminiApiKey) {
        return res.status(500).json({ error: 'API key not configured on server.' });
    }
    
    try {
        const { base64ImageData, text } = req.body;

        const parts = [{ text }];
        if (base64ImageData) {
            parts.unshift({
                inlineData: {
                    mimeType: 'image/jpeg',
                    data: base64ImageData
                }
            });
        }
        
        const geminiResponse = await fetch(`https://generativelanguage.googleapis.com/v1beta/models/gemini-2.5-flash:generateContent?key=${geminiApiKey}`, {
            method: 'POST',
            headers: { 'Content-Type': 'application/json' },
            body: JSON.stringify({
                contents: [{ parts }],
                generationConfig: {
                    responseMimeType: 'application/json',
                    responseSchema: RESPONSE_SCHEMA
                },
            }),
        });

        if (!geminiResponse.ok) {
            const errorBody = await geminiResponse.text();
            console.error('Gemini API Error:', errorBody);
            throw new Error(`Gemini API responded with status: ${geminiResponse.status}`);
        }

        const data = await geminiResponse.json();
        
        if (!data.candidates || !data.candidates[0].content.parts[0]) {
             throw new Error('Invalid response structure from Gemini API.');
        }

        // CORRECT WAY to get the JSON object when using responseSchema
        const resultJson = data.candidates[0].content.parts[0];
        res.json(resultJson);

    } catch (error) {
        console.error('Error proxying request to Gemini:', error);
        res.status(500).json({ error: 'Failed to process your request.' });
    }
});


app.get('*', (req, res) => {
    res.sendFile(path.join(__dirname, 'dist', 'index.html'));
});


// --- Server Startup ---
async function startServer() {
    try {
        await accessGeminiApiKey();
        app.listen(port, () => {
            console.log(`Server listening on port ${port}`);
        });
    } catch (error) {
        console.error('Failed to start server:', error.message);
        process.exit(1);
    }
}

startServer();