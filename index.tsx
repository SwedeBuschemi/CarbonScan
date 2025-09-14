/**
 * @license
 * SPDX-License-Identifier: Apache-2.0
 */

// --- Type Definitions ---
type BoundingBox = { x: number; y: number; width: number; height: number; };
type Settings = { defaultCamera: 'user' | 'environment'; units: 'kg' | 'lbs'; location?: string; };
type HistoryItem = { id: string; objectName: string; carbonEstimateKgCO2e: number; thumbnailDataUrl: string; isSavedToFootprint?: boolean; };
type AnalysisResult = { isIdentifiable: boolean; reasonIfNot?: string; objectName?: string; carbonEstimateKgCO2e?: number; explanation?: string; breakdown?: { materials: number; production: number; transport: number; packaging: number; }; alternatives?: { name: string; reason: string; tip: string; }[]; sources?: { title: string; url: string; }[]; boundingBox?: BoundingBox; };
type PromptData = { base64ImageData?: string; text: string; };

// --- Utility Functions ---
function $<T extends HTMLElement>(selector: string): T {
    const element = document.querySelector<T>(selector);
    if (!element) throw new Error(`Element with selector "${selector}" not found.`);
    return element;
}

function createApiError(error: unknown): Error {
    if (error instanceof Error) {
        if (error.message.includes('fetch') || error.message.includes('NetworkError')) {
            return new Error("Could not connect. Please check your internet connection.");
        }
        if (error.message.toLowerCase().includes('safety')) {
            return new Error("The analysis could not be completed due to safety filters. Please try a different item.");
        }
        return error;
    }
    return new Error("An unknown error occurred during analysis.");
}

// --- Constants ---
const HISTORY_KEY = 'embodiedCarbonHistory';
const FOOTPRINT_KEY = 'personalCarbonFootprint';
const SETTINGS_KEY = 'carbonScanSettings';
const ONBOARDING_KEY = 'carbonScanOnboardingComplete';
const KG_TO_LBS = 2.20462;
const PLACEHOLDER_ICON_URL = `data:image/svg+xml,%3Csvg xmlns='http://www.w3.org/2000/svg' width='100' height='100' viewBox='0 0 24 24' fill='none' stroke='%23e0e7ef' stroke-width='1.5' stroke-linecap='round' stroke-linejoin='round'%3E%3Cpath d='M21 15v4a2 2 0 0 1-2 2H5a2 2 0 0 1-2-2v-4'/%3E%3Cpolyline points='17 8 12 3 7 8'/%3E%3Cline x1='12' x2='12' y1='3' y2='15'/%3E%3C/svg%3E`;
const PROMPT_TEMPLATE = `Analyze the user's request to estimate the "cradle-to-gate" embodied carbon footprint. Strictly follow these instructions:
1. Assess if the main object is clear and identifiable from the image or text. If not, state why (e.g., "Too blurry", "Ambiguous description").
2. If identifiable, provide: the object's name, a brief explanation of the carbon estimate, the total carbon estimate in kg CO₂e, and a numerical breakdown for {materials, production, transport, packaging} that sums to the total.
3. Suggest 2-3 lower-carbon alternatives. For each alternative, provide its name, a brief reason why it's lower-carbon, and one actionable tip for the user.
4. Provide 2-3 primary data sources you are referencing, including the title and a real, valid URL.
5. If an image is provided, also provide a normalized bounding box [x, y, width, height] for the main object. Omit this for text-only requests.
`;
function createFollowUpPrompt(prevResult: AnalysisResult, userQuery: string): string {
    return `The user is following up on a previous analysis.
    PREVIOUS ANALYSIS CONTEXT:
    - Object: ${prevResult.objectName}
    - Estimated Footprint: ${prevResult.carbonEstimateKgCO2e} kg CO₂e
    USER'S FOLLOW-UP QUESTION: "${userQuery}"
    
    Based on the original image and this new context, provide an answer.
    - If the user is refining the original item, provide a new, full analysis.
    - If asking for a comparison (e.g., vs. a steel version), analyze the *compared* object, but add comparative details in the "explanation" field.
    - If it's a general question, answer it in the "explanation" field and set "isIdentifiable" to false.
    
    Strictly follow all original instructions and the JSON output schema.`;
}

// --- DOM Elements ---
const videoElement = $<HTMLVideoElement>('#camera-feed');
const canvasElement = $<HTMLCanvasElement>('#capture-canvas');
const captureButton = $<HTMLButtonElement>('#capture-btn');
const retakeButton = $<HTMLButtonElement>('#retake-btn');
const flipCameraButton = $<HTMLButtonElement>('#flip-camera-btn');
const textAnalysisForm = $<HTMLFormElement>('#text-analysis-form');
const textInput = $<HTMLInputElement>('#text-input');
const resultsContent = $<HTMLElement>('#results-content');
const placeholderText = $<HTMLParagraphElement>('#placeholder-text');
const loader = $<HTMLElement>('#loader');
const historyContainer = $<HTMLElement>('#history-container');
const historyList = $<HTMLElement>('#history-list');
const historyEmpty = $<HTMLElement>('#history-empty');
const clearHistoryButton = $<HTMLButtonElement>('#clear-history-btn');
const personalFootprintSection = $<HTMLElement>('#personal-footprint');
const totalFootprintValue = $<HTMLElement>('#total-footprint-value');
const settingsModal = $<HTMLDivElement>('#settings-modal');
const faqModal = $<HTMLDivElement>('#faq-modal');
const onboardingModal = $<HTMLDivElement>('#onboarding-modal');
const allModals = [settingsModal, faqModal, onboardingModal];

// --- App State ---
const appState = {
    stream: null as MediaStream | null,
    settings: { defaultCamera: 'environment', units: 'kg', location: '' } as Settings,
    lastScanContext: null as { imageDataUrl: string; historyItemId: string; result: AnalysisResult; } | null,
    lastFocusedElement: null as HTMLElement | null,
};

// --- Storage Service ---
const storage = {
    get<T>(key: string, fallback: T): T {
        try { const json = localStorage.getItem(key); return json ? JSON.parse(json) : fallback; }
        catch (e) { console.error(`Could not parse ${key}`, e); return fallback; }
    },
    set<T>(key: string, value: T): void { localStorage.setItem(key, JSON.stringify(value)); },
    getHistory: () => storage.get<HistoryItem[]>(HISTORY_KEY, []),
    saveHistory: (history: HistoryItem[]) => storage.set(HISTORY_KEY, history),
    getPersonalFootprint: () => storage.get<Record<string, number>>(FOOTPRINT_KEY, {}),
    savePersonalFootprint: (footprint: Record<string, number>) => storage.set(FOOTPRINT_KEY, footprint),
    getSettings: () => storage.get<Settings>(SETTINGS_KEY, { defaultCamera: 'environment', units: 'kg', location: '' }),
    saveSettings: (settings: Settings) => storage.set(SETTINGS_KEY, settings),
};

// --- Core Logic ---
async function callApi(promptData: PromptData): Promise<AnalysisResult> {
    const response = await fetch('/api/generate', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify(promptData),
    });
    if (!response.ok) {
        const errorData = await response.json();
        throw new Error(errorData.error || 'The analysis service failed.');
    }
    return await response.json() as AnalysisResult;
}

// --- State & Data Management ---
function addToHistory(item: Omit<HistoryItem, 'id' | 'isSavedToFootprint'>): HistoryItem {
    const history = storage.getHistory();
    const newItem: HistoryItem = { ...item, id: new Date().toISOString() };
    history.unshift(newItem);
    if (history.length > 20) history.pop();
    storage.saveHistory(history);
    renderHistory();
    return newItem;
}

function updateHistoryItem(updatedItem: HistoryItem) {
    const history = storage.getHistory();
    const index = history.findIndex(item => item.id === updatedItem.id);
    if (index !== -1) history[index] = updatedItem;
    storage.saveHistory(history);
}

function clearHistory(): void {
    storage.saveHistory([]);
    storage.savePersonalFootprint({});
    renderHistory();
    renderTotalFootprint();
}

function addToPersonalFootprint(item: HistoryItem): void {
    const footprint = storage.getPersonalFootprint();
    footprint[item.id] = item.carbonEstimateKgCO2e;
    storage.savePersonalFootprint(footprint);
    item.isSavedToFootprint = true;
    updateHistoryItem(item);
    renderTotalFootprint();
    renderHistory();
}

// --- Rendering Helpers ---
function formatCarbonValue(kgValue: number): string {
    const { units } = appState.settings;
    const value = units === 'lbs' ? kgValue * KG_TO_LBS : kgValue;
    const unitLabel = units === 'lbs' ? 'lbs CO₂e' : 'kg CO₂e';
    return `${value.toFixed(2)} ${unitLabel}`;
}

function createResultSection(title: string, content: string | null | undefined): string {
    if (!content) return '';
    return `<div class="details-section"><h3>${title}</h3>${content}</div>`;
}

function createBreakdownSection(breakdown?: AnalysisResult['breakdown']): string {
    if (!breakdown) return '';
    const tableContent = Object.entries(breakdown)
        .map(([key, value]) => `<tr><td>${key.charAt(0).toUpperCase() + key.slice(1)}</td><td>${formatCarbonValue(value)}</td></tr>`)
        .join('');
    return createResultSection('Footprint Breakdown', `<table class="breakdown-table">${tableContent}</table>`);
}

function createAlternativesSection(alternatives?: AnalysisResult['alternatives']): string {
    if (!alternatives?.length) return '';
    const listContent = alternatives
        .map(alt => `<li><strong>${alt.name}</strong><p>${alt.reason}<br><em>Tip: ${alt.tip}</em></p></li>`)
        .join('');
    return createResultSection('Lower-Carbon Alternatives', `<ul class="alternatives-list">${listContent}</ul>`);
}

function createSourcesSection(sources?: AnalysisResult['sources']): string {
    if (!sources?.length) return '';
    const listContent = sources
        .map(s => `<li><a href="${s.url}" target="_blank" rel="noopener noreferrer">${s.title}</a></li>`)
        .join('');
    return createResultSection('Data Sources', `<ul class="sources-list">${listContent}</ul>`);
}

function createFollowUpSection(): string {
    if (!appState.lastScanContext) return '';
    return `<div class="refinement-form details-section">
        <form id="follow-up-form">
            <p>Ask a follow-up question.</p>
            <div class="refinement-input-group">
                <input type="text" id="follow-up-input" class="refinement-input" placeholder="e.g., 'How does this compare to a steel version?'" required>
                <button type="submit" class="refinement-button">Ask</button>
            </div>
        </form>
    </div>`;
}

// --- Main Rendering Functions ---
function renderTotalFootprint(): void {
    const footprint = storage.getPersonalFootprint();
    const total = Object.values(footprint).reduce((sum, val) => sum + val, 0);
    if (total > 0) {
        personalFootprintSection.style.display = 'block';
        totalFootprintValue.textContent = formatCarbonValue(total);
    } else {
        personalFootprintSection.style.display = 'none';
    }
}

function renderHistory(): void {
    const history = storage.getHistory();
    if (history.length === 0) {
        historyList.innerHTML = '';
        historyEmpty.style.display = 'block';
    } else {
        historyEmpty.style.display = 'none';
        historyList.innerHTML = history.map(item => `
            <div class="history-item">
                ${item.isSavedToFootprint ? '<div class="history-item__saved-badge">Saved</div>' : ''}
                <img src="${item.thumbnailDataUrl}" alt="${item.objectName}" class="history-item__thumbnail">
                <div class="history-item__info">
                    <h3 class="history-item__name">${item.objectName}</h3>
                    <p class="history-item__estimate">${formatCarbonValue(item.carbonEstimateKgCO2e)}</p>
                </div>
            </div>
        `).join('');
    }
}

function displayResult(result: AnalysisResult, historyItem: HistoryItem): void {
    const saveButtonHtml = historyItem.isSavedToFootprint ? '' : `<button id="save-footprint-btn" class="save-footprint-btn">Save to Personal Footprint</button>`;
    
    resultsContent.innerHTML = `
    <div class="result-card">
      <h2 class="result-card__title">${result.objectName}</h2>
      <div class="carbon-estimate">
        <div class="carbon-estimate__icon"><svg xmlns="http://www.w3.org/2000/svg" width="48" height="48" viewBox="0 0 48 48" aria-hidden="true"><circle cx="24" cy="24" r="22" fill="transparent" stroke="currentColor" stroke-width="2"/><text x="50%" y="54%" dominant-baseline="middle" text-anchor="middle" font-size="14" font-weight="bold" fill="currentColor">CO₂</text></svg></div>
        <div>
          <p class="carbon-estimate__value">${formatCarbonValue(result.carbonEstimateKgCO2e ?? 0)}</p>
          <p class="carbon-estimate__label">Estimated Embodied Carbon</p>
        </div>
      </div>
      ${createResultSection('Explanation', `<p>${result.explanation || 'No explanation provided.'}</p>`)}
      ${createBreakdownSection(result.breakdown)}
      ${createAlternativesSection(result.alternatives)}
      ${createSourcesSection(result.sources)}
      ${saveButtonHtml}
      ${createFollowUpSection()}
    </div>`;
}

function displayError(message: string): void {
    resultsContent.innerHTML = `<p class="error-message">${message}</p>`;
    appState.lastScanContext = null;
}

// --- UI State Changes ---
function setLoadingState(isLoading: boolean) {
    loader.style.display = isLoading ? 'block' : 'none';
    captureButton.disabled = isLoading;
    flipCameraButton.disabled = isLoading;
    retakeButton.disabled = isLoading;
    textInput.disabled = isLoading;
    (textAnalysisForm.querySelector('button') as HTMLButtonElement).disabled = isLoading;
    
    if (isLoading) {
        resultsContent.innerHTML = '';
        placeholderText.style.display = 'none';
    }
}

function showModal(modal: HTMLElement) {
    closeAllModals();
    appState.lastFocusedElement = document.activeElement as HTMLElement;
    modal.classList.add('show');
    modal.focus();
}
function closeAllModals() {
    allModals.forEach(m => m.classList.remove('show'));
    appState.lastFocusedElement?.focus();
}

// --- Camera & Image ---
async function initCamera(facingMode: 'user' | 'environment') {
    if (appState.stream) appState.stream.getTracks().forEach(track => track.stop());
    try {
        appState.stream = await navigator.mediaDevices.getUserMedia({ video: { facingMode, width: { ideal: 1280 }, height: { ideal: 720 } }, audio: false });
        videoElement.srcObject = appState.stream;
        appState.settings.defaultCamera = facingMode;
        videoElement.onloadedmetadata = () => { captureButton.disabled = false; };
    } catch (error) {
        console.error(`Error accessing camera: ${error}`);
        displayError("Could not access the camera. Please check permissions.");
        captureButton.disabled = true;
    }
}

async function createThumbnail(imageDataUrl: string, boundingBox?: BoundingBox): Promise<string> {
    const thumbCanvas = document.createElement('canvas');
    const tempImage = new Image();
    tempImage.src = imageDataUrl;
    await new Promise(res => tempImage.onload = res);

    thumbCanvas.width = 120; thumbCanvas.height = 120;
    const thumbCtx = thumbCanvas.getContext('2d');
    if (thumbCtx) {
        const { x = 0, y = 0, width = 1, height = 1 } = boundingBox ?? {};
        thumbCtx.drawImage(tempImage, x * tempImage.width, y * tempImage.height, width * tempImage.width, height * tempImage.height, 0, 0, 120, 120);
    }
    return thumbCanvas.toDataURL('image/jpeg', 0.8);
}


async function resetToCameraState() {
    canvasElement.style.display = 'none';
    retakeButton.style.display = 'none';
    captureButton.style.display = 'block';
    const devices = await navigator.mediaDevices.enumerateDevices();
    const hasMultipleCameras = devices.filter(d => d.kind === 'videoinput').length > 1;
    flipCameraButton.style.display = hasMultipleCameras ? 'block' : 'none';
    resultsContent.innerHTML = '';
    placeholderText.style.display = 'flex';
    appState.lastScanContext = null;
    await initCamera(appState.settings.defaultCamera);
}

// --- Main App Actions ---
async function performAnalysis(promptData: PromptData, imageDataUrl?: string) {
    setLoadingState(true);
    if (appState.settings.location) {
        promptData.text += ` Assume manufacturing and sale in ${appState.settings.location}.`;
    }

    try {
        const result = await callApi(promptData);
        if (result.isIdentifiable && result.objectName && result.carbonEstimateKgCO2e !== undefined) {
            const thumbnailDataUrl = imageDataUrl 
                ? await createThumbnail(imageDataUrl, result.boundingBox) 
                : PLACEHOLDER_ICON_URL;
            
            const historyItem = addToHistory({ objectName: result.objectName, carbonEstimateKgCO2e: result.carbonEstimateKgCO2e, thumbnailDataUrl });
            
            if (imageDataUrl) {
                 appState.lastScanContext = { imageDataUrl, historyItemId: historyItem.id, result };
            }

            displayResult(result, historyItem);
        } else {
            displayError(result.reasonIfNot || "Could not identify the object.");
        }
    } catch (error) {
        console.error("Error during analysis:", error);
        displayError(createApiError(error).message);
    } finally {
        setLoadingState(false);
    }
}

async function captureAndAnalyze(): Promise<void> {
    if (!appState.stream) return displayError("Camera not available.");
    
    appState.lastScanContext = null;
    appState.stream.getTracks().forEach(track => track.stop());
    captureButton.style.display = 'none';
    flipCameraButton.style.display = 'none';
    retakeButton.style.display = 'block';

    const context = canvasElement.getContext('2d');
    if (!context) return;
    canvasElement.width = videoElement.videoWidth;
    canvasElement.height = videoElement.videoHeight;
    context.drawImage(videoElement, 0, 0, canvasElement.width, canvasElement.height);
    canvasElement.style.display = 'block';

    const imageDataUrl = canvasElement.toDataURL('image/jpeg');
    const base64ImageData = imageDataUrl.split(',')[1];
    
    await performAnalysis({ base64ImageData, text: PROMPT_TEMPLATE }, imageDataUrl);
}

async function handleTextAnalysis(event: Event) {
    event.preventDefault();
    const userText = textInput.value.trim();
    if (!userText) return;

    appState.lastScanContext = null;
    canvasElement.style.display = 'none';
    const promptText = `User text: "${userText}". ${PROMPT_TEMPLATE}`;
    await performAnalysis({ text: promptText });
}

async function handleFollowUp(event: Event) {
    event.preventDefault();
    if (!appState.lastScanContext) return;

    const input = $<HTMLInputElement>('#follow-up-input');
    const userQuery = input.value.trim();
    if (!userQuery) return;

    setLoadingState(true);
    const { imageDataUrl, historyItemId, result: prevResult } = appState.lastScanContext;
    const base64ImageData = imageDataUrl.split(',')[1];
    
    try {
        const promptText = createFollowUpPrompt(prevResult, userQuery);
        const result = await callApi({ base64ImageData, text: promptText });

        if (result.isIdentifiable && result.objectName && result.carbonEstimateKgCO2e !== undefined) {
            const history = storage.getHistory();
            const itemToUpdate = history.find(item => item.id === historyItemId);
            if (itemToUpdate) {
                if (itemToUpdate.isSavedToFootprint) {
                    const footprint = storage.getPersonalFootprint();
                    footprint[itemToUpdate.id] = result.carbonEstimateKgCO2e;
                    storage.savePersonalFootprint(footprint);
                }
                itemToUpdate.objectName = result.objectName;
                itemToUpdate.carbonEstimateKgCO2e = result.carbonEstimateKgCO2e;
                updateHistoryItem(itemToUpdate);
                appState.lastScanContext!.result = result;
                displayResult(result, itemToUpdate);
                renderHistory();
                renderTotalFootprint();
            }
        } else {
             displayError(result.reasonIfNot || "Could not process the follow-up question.");
        }
    } catch (error) {
        console.error("Error during follow-up:", error);
        displayError(createApiError(error).message);
    } finally {
        setLoadingState(false);
    }
}

// --- Event Handlers ---
function setupEventListeners() {
    captureButton.addEventListener('click', captureAndAnalyze);
    retakeButton.addEventListener('click', resetToCameraState);
    textAnalysisForm.addEventListener('submit', handleTextAnalysis);

    flipCameraButton.addEventListener('click', async () => {
        const newFacingMode = appState.settings.defaultCamera === 'user' ? 'environment' : 'user';
        captureButton.disabled = true;
        await initCamera(newFacingMode);
    });
    clearHistoryButton.addEventListener('click', clearHistory);
    $('#faq-btn').addEventListener('click', () => showModal(faqModal));
    
    $('#settings-btn').addEventListener('click', () => {
        const form = $<HTMLFormElement>('#settings-form');
        form.defaultCamera.value = appState.settings.defaultCamera;
        form.units.value = appState.settings.units;
        (form.querySelector<HTMLInputElement>('#settings-location')!).value = appState.settings.location || '';
        showModal(settingsModal);
    });

    $('#onboarding-dismiss-btn').addEventListener('click', () => {
        localStorage.setItem(ONBOARDING_KEY, 'true');
        closeAllModals();
    });

    $('#settings-form').addEventListener('submit', e => {
        e.preventDefault();
        const formData = new FormData(e.target as HTMLFormElement);
        const newSettings: Settings = {
            defaultCamera: formData.get('defaultCamera') as 'user' | 'environment',
            units: formData.get('units') as 'kg' | 'lbs',
            location: (formData.get('location') as string).trim()
        };
        storage.saveSettings(newSettings);
        appState.settings = newSettings;
        renderHistory();
        renderTotalFootprint();
        closeAllModals();
    });

    allModals.forEach(modal => {
        modal.addEventListener('click', e => { if (e.target === modal) closeAllModals(); });
        modal.querySelector('.modal-close-btn')?.addEventListener('click', closeAllModals);
    });
    
    resultsContent.addEventListener('click', e => {
        const target = e.target as HTMLElement;
        const saveBtn = target.closest<HTMLButtonElement>('#save-footprint-btn');
        if (saveBtn) {
            const history = storage.getHistory();
            const item = history.find(h => h.id === appState.lastScanContext?.historyItemId);
            if (item) {
                addToPersonalFootprint(item);
                saveBtn.textContent = 'Saved!';
                saveBtn.disabled = true;
            }
        }
    });
    resultsContent.addEventListener('submit', e => {
        const target = e.target as HTMLElement;
        if (target.id === 'follow-up-form') handleFollowUp(e);
    });

    document.addEventListener('keydown', (e) => {
        const activeModal = allModals.find(m => m.classList.contains('show'));
        if (e.key !== 'Tab' || !activeModal) return;
        const focusableElements = Array.from(activeModal.querySelectorAll<HTMLElement>('button, [href], input, select, textarea, [tabindex]:not([tabindex="-1"])')).filter(el => el.offsetParent !== null);
        if (focusableElements.length === 0) return;
        const firstElement = focusableElements[0];
        const lastElement = focusableElements[focusableElements.length - 1];
        if (e.shiftKey) { if (document.activeElement === firstElement) { lastElement.focus(); e.preventDefault(); }
        } else { if (document.activeElement === lastElement) { firstElement.focus(); e.preventDefault(); } }
    });
}

// --- Initialization ---
async function main() {
    // A server-side check for the API key is now done.
    // This client-side check is for a valid server configuration.
    try {
        const healthCheck = await fetch('/api/health');
        if (!healthCheck.ok) throw new Error('Server health check failed');
    } catch(e) {
        $<HTMLElement>('#app-container').style.display = 'none';
        $<HTMLElement>('.fatal-error-container').style.display = 'flex';
        return;
    }

    appState.settings = storage.getSettings();
    renderHistory();
    renderTotalFootprint();
    setupEventListeners();
    
    if (!localStorage.getItem(ONBOARDING_KEY)) {
        showModal(onboardingModal);
    }

    await resetToCameraState();
}

main().catch(console.error);