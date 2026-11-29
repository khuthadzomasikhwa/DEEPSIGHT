import { supabase } from '../supabase/client';

export const AI_CONDITION_LABELS = {
  normal: 'Normal',
  diabetic_retinopathy: 'Diabetic retinopathy',
  glaucoma: 'Glaucoma',
  cataract: 'Cataract',
  amd: 'Age-related macular degeneration (AMD)',
  uncertain: 'Uncertain',
  not_eye: 'Not an eye',
};

export function getConditionLabel(condition) {
  if (!condition) return 'Analysis available';
  return AI_CONDITION_LABELS[condition] || String(condition).replace(/_/g, ' ');
}

export function asAiObject(ai) {
  if (!ai) return null;
  if (typeof ai === 'string') {
    try {
      const parsed = JSON.parse(ai);
      return parsed && typeof parsed === 'object' ? parsed : null;
    } catch (_) {
      return null;
    }
  }
  return typeof ai === 'object' ? ai : null;
}

export function formatAiConfidence(ai) {
  const parsed = asAiObject(ai);
  if (!parsed || typeof parsed.confidence !== 'number') return '';
  return `${Math.round(parsed.confidence * 100)}%`;
}

export function isNotEyeResult(ai) {
  const parsed = asAiObject(ai);
  return String(parsed?.condition || '').toLowerCase() === 'not_eye';
}

export function isUncertainResult(ai) {
  const parsed = asAiObject(ai);
  return String(parsed?.condition || '').toLowerCase() === 'uncertain';
}

/** Closest labelled guesses when the model will not pick one disease. */
export function formatClosestGuesses(ai, limit = 2) {
  const parsed = asAiObject(ai);
  const scores = parsed?.scores;
  if (!scores || typeof scores !== 'object') return [];
  return Object.entries(scores)
    .filter(([, value]) => typeof value === 'number')
    .sort((a, b) => b[1] - a[1])
    .slice(0, limit)
    .map(([key, value]) => ({
      label: getConditionLabel(key),
      percent: Math.round(value * 100),
    }));
}

export function formatUncertainHelp(ai) {
  const guesses = formatClosestGuesses(ai);
  if (!guesses.length) {
    return 'The experimental model could not select a clear class. Review the scan independently.';
  }
  const listed = guesses.map((guess) => `${guess.label} ${guess.percent}%`).join(', ');
  return `The experimental model was uncertain. Highest model scores (not clinical probabilities): ${listed}.`;
}

/** Patient/doctor-facing result name. Confidence is shown on its own line. */
export function formatAiAnalysis(ai) {
  if (!ai) return '';
  if (typeof ai === 'string') {
    const parsed = asAiObject(ai);
    if (!parsed) return ai;
    ai = parsed;
  }
  if (String(ai.condition || '').toLowerCase() === 'not_eye') {
    return 'Not an eye';
  }
  if (String(ai.condition || '').toLowerCase() === 'uncertain') {
    return 'Uncertain — needs clinician review';
  }
  return getConditionLabel(ai.condition);
}

export function formatAiAnalysisDebug(ai) {
  if (!ai || typeof ai === 'string') return '';
  const parts = [
    getConditionLabel(ai.condition),
    typeof ai.confidence === 'number' ? `${Math.round(ai.confidence * 100)}%` : '',
    ai.debug && typeof ai.debug.bin_glaucoma === 'number'
      ? `disc ${(ai.debug.bin_glaucoma * 100).toFixed(0)}%`
      : '',
    ai.debug?.serve_build ? `build ${ai.debug.serve_build}` : '',
  ];
  return parts.filter(Boolean).join(' · ');
}

const AI_TIMEOUT_MS = 60 * 1000;

export const AI_OFFLINE_MESSAGE =
  'The AI service is not reachable. Start the local AI service (ml/serve.py) and try again.';

export function getAiBaseUrl() {
  return (process.env.REACT_APP_AI_API_URL || '').trim().replace(/\/$/, '');
}

export function isAiConfigured() {
  return Boolean(getAiBaseUrl());
}

export function hasAiResult(ai) {
  return Boolean(asAiObject(ai) || (typeof ai === 'string' && ai.trim()));
}

async function fetchWithTimeout(url, options = {}, timeoutMs = AI_TIMEOUT_MS) {
  const controller = new AbortController();
  const timer = setTimeout(() => controller.abort(), timeoutMs);
  try {
    return await fetch(url, { ...options, signal: controller.signal });
  } finally {
    clearTimeout(timer);
  }
}

/** true when /health answers, false otherwise (never throws). */
export async function checkAiService() {
  const base = getAiBaseUrl();
  if (!base) return false;
  try {
    const res = await fetchWithTimeout(`${base}/health`, { method: 'GET' }, 5000);
    return res.ok;
  } catch (_) {
    return false;
  }
}

function friendlyAiError(status, detail) {
  const text = String(detail || '').trim();
  if (status === 401) return 'Your session has expired. Please sign in again.';
  if (status === 403) return 'You are not authorised to use AI analysis.';
  if (status === 413) return 'The image is too large.';
  if (status === 429) return 'Too many requests. Please try again shortly.';
  if (status === 400 && text && text.length < 160) return text;
  if (status === 400 || status === 415 || status === 422) {
    return 'The AI service could not read this image. Upload a clear JPEG or PNG fundus photograph.';
  }
  return 'The AI service could not analyse this image right now. Please try again.';
}

export async function requestAiAnalysis(imageFile) {
  const base = getAiBaseUrl();
  if (!base || !imageFile) return null;

  const { data, error: sessionError } = await supabase.auth.getSession();
  const token = data?.session?.access_token;

  if (sessionError || !token) {
    throw new Error('Please sign in again before using AI analysis.');
  }

  const body = new FormData();
  body.append('file', imageFile, imageFile.name || 'scan.jpg');

  let response;
  try {
    response = await fetchWithTimeout(`${base}/predict`, {
      method: 'POST',
      headers: { Authorization: `Bearer ${token}` },
      body,
    });
  } catch (err) {
    const error = new Error(
      err?.name === 'AbortError'
        ? 'The AI service took too long to answer. Please try again.'
        : AI_OFFLINE_MESSAGE
    );
    error.code = 'AI_UNREACHABLE';
    throw error;
  }

  if (!response.ok) {
    let detail = '';
    try {
      const payload = await response.json();
      detail = typeof payload?.detail === 'string' ? payload.detail : '';
    } catch (_) {
      detail = '';
    }
    const error = new Error(friendlyAiError(response.status, detail));
    error.code = 'AI_FAILED';
    throw error;
  }

  return response.json();
}

/** Run the AI on an image that is already stored (e.g. a signed scan URL). */
export async function requestAiAnalysisFromUrl(imageUrl) {
  if (!imageUrl) return null;
  let blob;
  try {
    const res = await fetch(imageUrl);
    if (!res.ok) throw new Error('download failed');
    blob = await res.blob();
  } catch (_) {
    const error = new Error('The saved scan image could not be opened. Refresh the page and try again.');
    error.code = 'AI_FAILED';
    throw error;
  }
  const type = blob.type && blob.type.startsWith('image/') ? blob.type : 'image/jpeg';
  const file = new File([blob], `scan.${type.split('/')[1] || 'jpg'}`, { type });
  return requestAiAnalysis(file);
}
