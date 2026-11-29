const STORAGE_KEY = 'deepsight_a11y';

export const A11Y_DEFAULTS = {
  largeText: false,
  easierToSee: false,
};

function readStored() {
  try {
    const raw = localStorage.getItem(STORAGE_KEY);
    if (!raw) return { ...A11Y_DEFAULTS };
    const parsed = JSON.parse(raw);
    return {
      largeText: Boolean(parsed.largeText),
      easierToSee: Boolean(parsed.easierToSee),
    };
  } catch (_) {
    return { ...A11Y_DEFAULTS };
  }
}

export function applyAccessibilityPrefs(prefs = readStored()) {
  if (typeof document === 'undefined') return prefs;
  const root = document.documentElement;
  root.classList.toggle('ds-a11y-large', Boolean(prefs.largeText));
  root.classList.toggle('ds-a11y-contrast', Boolean(prefs.easierToSee));
  return prefs;
}

export function loadAccessibilityPrefs() {
  return applyAccessibilityPrefs(readStored());
}

export function saveAccessibilityPrefs(next) {
  const prefs = {
    largeText: Boolean(next.largeText),
    easierToSee: Boolean(next.easierToSee),
  };
  try {
    localStorage.setItem(STORAGE_KEY, JSON.stringify(prefs));
  } catch (_) {
    // private mode — still apply for this visit
  }
  return applyAccessibilityPrefs(prefs);
}
