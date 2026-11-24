// SPDX-License-Identifier: GPL-3.0-or-later
// Appel à l'API Gemini (Google AI Studio).
const API = 'https://generativelanguage.googleapis.com/v1beta';
const TIMEOUT_MS = { list: 20000, generate: 30000 };

// retry = vrai quand un autre modèle pourrait réussir (modèle surchargé, absent, trop lent...)
class AiError extends Error {
  constructor(message, retry = false) {
    super(message);
    this.retry = retry;
  }
}

// Dans l'application, on passe par le réseau de Chromium (net.fetch) : il suit les réglages réseau
// du système (proxy d'un établissement, par exemple). Hors Electron (tests), fetch de Node.
function pickFetch() {
  try {
    const { net } = require('electron');
    if (net && typeof net.fetch === 'function') return net.fetch.bind(net);
  } catch (error) {
    // pas dans Electron
  }
  return fetch;
}

// step : 'list' (liste des modèles) ou 'generate' (la vraie demande), pour des messages précis
async function call(url, key, options = {}, step = 'list') {
  const controller = new AbortController();
  const timer = setTimeout(() => controller.abort(), TIMEOUT_MS[step]);
  const where = step === 'list' ? 'while connecting to Google' : 'while waiting for the answer';
  let response;
  try {
    response = await pickFetch()(url, {
      ...options,
      headers: { 'Content-Type': 'application/json', 'x-goog-api-key': key },
      signal: controller.signal,
    });
  } catch (error) {
    if (error.name === 'AbortError') throw new AiError(`No answer from Google after ${TIMEOUT_MS[step] / 1000} s ${where}`, step === 'generate');
    throw new AiError(`Cannot reach Google ${where} (${error.cause ? error.cause.code || error.cause.message : error.message})`);
  } finally {
    clearTimeout(timer);
  }
  const body = await response.json().catch(() => ({}));
  if (!response.ok) {
    const message = (body.error && body.error.message) || `HTTP ${response.status}`;
    console.error(`Gemini HTTP ${response.status}: ${message}`);
    if (response.status === 429) throw new AiError(`AI usage limit reached, try again later (${message})`, true);
    if (response.status === 503 || response.status === 500) throw new AiError(`The AI model is overloaded (${message})`, true);
    if (response.status === 404) throw new AiError(`AI model not available (${message})`, true);
    if (response.status === 400 && /API key/i.test(message)) throw new AiError('The AI key is not valid');
    if (response.status === 403) throw new AiError(`The AI key is not allowed to do this (${message})`);
    throw new AiError(`AI error ${response.status}: ${message}`);
  }
  return body;
}

// Les modèles "Flash" et "Flash-Lite" disponibles pour cette clé, dans l'ordre où les essayer :
// du plus récent au plus ancien, et à version égale le Flash avant le Lite.
async function listModels(key) {
  const body = await call(`${API}/models?pageSize=200`, key);
  const usable = (body.models || [])
    .filter((m) => (m.supportedGenerationMethods || []).includes('generateContent'))
    .map((m) => m.name.replace(/^models\//, ''))
    .filter((name) => /^gemini-[\d.]+-flash(-lite)?(-preview)?(-[\d-]+)?$/.test(name))
    .filter((name) => !/image|tts|live|audio|thinking|exp/.test(name));
  const version = (name) => parseFloat((/gemini-([\d.]+)/.exec(name) || [])[1] || '0');
  const rank = (name) => (name.includes('lite') ? 1 : 0) + (name.includes('preview') ? 2 : 0);
  usable.sort((a, b) => version(b) - version(a) || rank(a) - rank(b));
  if (!usable.length) throw new AiError('No suitable Gemini model found for this key');
  return usable;
}

// Réflexion réduite au minimum : réponses bien plus rapides, suffisant pour lire des journaux.
// Le réglage dépend de la génération du modèle ; si Google le refuse, on réessaie sans.
function thinkingConfig(model) {
  const version = parseFloat((/gemini-([\d.]+)/.exec(model) || [])[1] || '0');
  if (version >= 3) return { thinkingLevel: 'low' };
  if (version >= 2.5) return { thinkingBudget: 0 };
  return null;
}

// Demande une réponse au format JSON qui suit "schema"
async function generateJson(key, model, systemText, userText, schema) {
  const request = (thinking) => call(`${API}/models/${encodeURIComponent(model)}:generateContent`, key, {
    method: 'POST',
    body: JSON.stringify({
      systemInstruction: { parts: [{ text: systemText }] },
      contents: [{ role: 'user', parts: [{ text: userText }] }],
      generationConfig: {
        temperature: 0.2, responseMimeType: 'application/json', responseSchema: schema,
        ...(thinking ? { thinkingConfig: thinking } : {}),
      },
    }),
  }, 'generate');
  let body;
  try {
    body = await request(thinkingConfig(model));
  } catch (error) {
    if (!(error instanceof AiError) || !/thinking/i.test(error.message)) throw error;
    body = await request(null);
  }
  const candidate = (body.candidates || [])[0] || {};
  // Les parties "pensée" éventuelles ne font pas partie de la réponse
  const text = ((candidate.content || {}).parts || []).filter((p) => !p.thought).map((p) => p.text || '').join('');
  if (!text) {
    const reason = candidate.finishReason || (body.promptFeedback && body.promptFeedback.blockReason) || 'empty answer';
    throw new AiError(`The AI gave no answer (${reason})`);
  }
  try {
    // Certains modèles entourent quand même le JSON de ```json ... ```
    return JSON.parse(text.replace(/^\s*```(?:json)?\s*/, '').replace(/\s*```\s*$/, ''));
  } catch (error) {
    console.error('Unreadable AI answer:', text.slice(0, 500));
    throw new AiError(`The AI answer could not be read: ${text.slice(0, 120)}`);
  }
}

module.exports = { listModels, generateJson, AiError };
