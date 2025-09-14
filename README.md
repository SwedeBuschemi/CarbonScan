<div align="center">
<img width="1200" height="475" alt="GHBanner" src="https://github.com/user-attachments/assets/0aa67016-6eaf-458a-adb2-6e31a0763ed6" />
</div>

# Carbon Scan: AI-Powered Carbon Footprint Estimator

Estimate the cradle-to-gate carbon footprint of everyday objects using a photo or a simple text description, powered by Google's Gemini AI.

**Live Demo:** [**https://carbon-scan-1041253706541.us-central1.run.app/**](https://carbon-scan-1041253706541.us-central1.run.app/)
---

## Features

-   **Multimodal Input:** Use your device's camera to scan a physical object or type a text description.
-   **Detailed Carbon Analysis:** Get an estimated cradle-to-gate carbon footprint in kg CO₂e.
-   **Impact Breakdown:** Understand the emissions contributions from materials, production, transport, and packaging.
-   **Actionable Alternatives:** Receive suggestions for lower-carbon alternatives, complete with reasons and practical tips.
-   **Data Transparency:** View the data sources the AI model referenced for its analysis.
-   **Comparative Analysis:** Ask follow-up questions to compare the results with other items.

## How It Works

This application uses a secure and scalable architecture to deliver real-time AI analysis.

-   **Frontend:** A responsive single-page application built with HTML, CSS, and TypeScript, using Vite for a fast development experience. It captures user input (image or text) and displays the formatted results.
-   **Backend:** A lightweight Node.js and Express server acts as a **Backend-for-Frontend (BFF)**. Its primary role is to be a secure proxy that handles the Gemini API key, ensuring it is never exposed to the client-side browser.
-   **AI Integration:** The backend sends user prompts to the `gemini-2.5-flash` model. To ensure reliable and structured data, it uses Gemini's JSON mode, enforced by a detailed `responseSchema`.
-   **Deployment:** The application is containerized with Docker and designed for easy deployment on Google Cloud Run. Production API keys are securely managed using Google Cloud Secret Manager.

### The Gemini Prompt

The core of the analysis is a detailed prompt that instructs the model to act as a carbon footprint expert.

```text
Analyze the user's request to estimate the "cradle-to-gate" embodied carbon footprint. Strictly follow these instructions:
1. Assess if the main object is clear and identifiable...
2. If identifiable, provide: the object's name, a brief explanation..., the total carbon estimate..., and a numerical breakdown...
3. Suggest 2-3 lower-carbon alternatives...
4. Provide 2-3 primary data sources...
5. If an image is provided, also provide a normalized bounding box...
```

## Running Locally

**Prerequisites:** [Node.js](https://nodejs.org/) (v20 or later)

#### 1. Clone & Install Dependencies

```bash
# Clone the repository
git clone https://github.com/swedebuschemi/carbonscan.git

# Navigate to the project directory
cd carbon-scan

# Install all dependencies for the frontend and backend
npm install
```

#### 2. Set Up Environment Variables

Create a new file in the root of the project named `.env`. This file will hold your Gemini API key for local development.

```
# .env
# Get your key from Google AI Studio: https://ai.studio.google.com/
GOOGLE_API_KEY="YOUR_API_KEY_HERE"
```

#### 3. Run the Application

This project has a separate frontend and backend, so you'll need to run both concurrently in two separate terminals.

**In your first terminal, start the backend server:**
```bash
npm run start
```
> You should see the message: `Server listening on port 8080`

**In your second terminal, start the frontend development server:**
```bash
npm run dev
```
> This will open the application in your browser, usually at `http://localhost:5173`. The Vite server is configured to automatically proxy API requests to your backend.
