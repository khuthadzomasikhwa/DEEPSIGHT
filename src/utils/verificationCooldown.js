/** Wait between verification emails, kept in localStorage so a page refresh does not reset it. */
export const RESEND_COOLDOWN_SECONDS = 60;

const CODE_SENT_KEY = 'deepsight_code_sent';

const normaliseEmail = (value) => String(value || '').toLowerCase().trim();

export function markCodeSent(email) {
  const target = normaliseEmail(email);
  if (!target) return;
  try {
    localStorage.setItem(CODE_SENT_KEY, JSON.stringify({ email: target, at: Date.now() }));
  } catch (_) {
    // ignore
  }
}

const EMAIL_CHANGE_KEY = 'deepsight_email_change';
const EMAIL_CHANGE_TTL_MS = 60 * 60 * 1000;

export function startEmailChangeVerification(email, returnTo = '/patient/profile', currentEmail = '') {
  const target = normaliseEmail(email);
  if (!target) return;
  try {
    sessionStorage.setItem(
      EMAIL_CHANGE_KEY,
      JSON.stringify({
        email: target,
        currentEmail: normaliseEmail(currentEmail),
        returnTo,
        at: Date.now(),
      })
    );
  } catch (_) {
    // ignore
  }
}

export function peekEmailChangeVerification() {
  try {
    const saved = JSON.parse(sessionStorage.getItem(EMAIL_CHANGE_KEY) || 'null');
    if (!saved?.email) return null;
    if (Date.now() - Number(saved.at || 0) > EMAIL_CHANGE_TTL_MS) {
      sessionStorage.removeItem(EMAIL_CHANGE_KEY);
      return null;
    }
    return {
      email: normaliseEmail(saved.email),
      currentEmail: normaliseEmail(saved.currentEmail),
      returnTo: saved.returnTo || '/patient/profile',
    };
  } catch (_) {
    return null;
  }
}

export function clearEmailChangeVerification() {
  try {
    sessionStorage.removeItem(EMAIL_CHANGE_KEY);
  } catch (_) {
    // ignore
  }
}

const PASSWORD_RECOVERY_KEY = 'deepsight_password_recovery';

export function startPasswordRecovery(email, role = '') {
  const target = normaliseEmail(email);
  if (!target) return;
  try {
    sessionStorage.setItem(
      PASSWORD_RECOVERY_KEY,
      JSON.stringify({ email: target, role: role || '', at: Date.now() })
    );
  } catch (_) {
    // ignore
  }
}

export function peekPasswordRecovery() {
  try {
    const saved = JSON.parse(sessionStorage.getItem(PASSWORD_RECOVERY_KEY) || 'null');
    if (!saved?.email) return null;
    if (Date.now() - Number(saved.at || 0) > EMAIL_CHANGE_TTL_MS) {
      sessionStorage.removeItem(PASSWORD_RECOVERY_KEY);
      return null;
    }
    return {
      email: normaliseEmail(saved.email),
      role: saved.role || '',
    };
  } catch (_) {
    return null;
  }
}

export function clearPasswordRecovery() {
  try {
    sessionStorage.removeItem(PASSWORD_RECOVERY_KEY);
  } catch (_) {
    // ignore
  }
}

/** Seconds left before another code can be sent to this email (0 when allowed). */
export function getResendSecondsLeft(email) {
  const target = normaliseEmail(email);
  if (!target) return 0;
  try {
    const saved = JSON.parse(localStorage.getItem(CODE_SENT_KEY) || 'null');
    if (!saved || saved.email !== target) return 0;
    const elapsed = Math.floor((Date.now() - Number(saved.at || 0)) / 1000);
    return Math.max(0, RESEND_COOLDOWN_SECONDS - elapsed);
  } catch (_) {
    return 0;
  }
}
