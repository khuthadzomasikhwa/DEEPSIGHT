/** Map technical/API errors to short, friendly user-facing messages. */

export const TOAST_DURATION = {
  error: 9000,
  success: 7000,
  warning: 8000,
  info: 7000,
};

const DEACTIVATED_MESSAGE =
  'This account has been deactivated and can no longer sign in. Please contact DeepSight support if you need help restoring it.';

const PENDING_APPROVAL_MESSAGE =
  'Your account is waiting for approval by a DeepSight administrator. You will be able to sign in once it has been approved.';

const REJECTED_MESSAGE =
  'Your registration was not approved. Please contact DeepSight support if you think this is a mistake.';

function rawText(err) {
  if (!err) return '';
  if (typeof err === 'string') return err;
  return String(err.message || err.error_description || err.msg || '');
}

function looksTechnical(message) {
  const m = String(message || '').toLowerCase();
  return (
    m.includes('row-level security') ||
    m.includes('rls') ||
    m.includes('violates') ||
    m.includes('pgrst') ||
    m.includes('jwt') ||
    m.includes('permission denied') ||
    m.includes('duplicate key') ||
    m.includes('foreign key') ||
    m.includes('null value') ||
    m.includes('column') ||
    m.includes('relation') ||
    m.includes('schema cache') ||
    m.includes('networkerror') ||
    m.includes('failed to fetch') ||
    m.includes('supabase') ||
    m.includes('postgres') ||
    m.includes('42501') ||
    m.includes('23505') ||
    m.includes('operator does not exist') ||
    m.includes('uuid') ||
    /code:\s*['"]?\d+/.test(m)
  );
}

/**
 * Convert any thrown/auth/database error into a polite message for toasts.
 */
export function getFriendlyErrorMessage(err, fallback = 'Something went wrong. Please try again.') {
  if (err?.code === 'ACCOUNT_DEACTIVATED') return DEACTIVATED_MESSAGE;
  if (err?.code === 'ACCOUNT_PENDING') return PENDING_APPROVAL_MESSAGE;
  if (err?.code === 'ACCOUNT_REJECTED') return REJECTED_MESSAGE;

  const message = rawText(err);
  const lower = message.toLowerCase();

  if (!message) return fallback;

  if (lower.includes('waiting for approval')) return PENDING_APPROVAL_MESSAGE;
  if (lower.includes('was not approved')) return REJECTED_MESSAGE;

  if (lower.includes('database error saving new user') || lower.includes('signup cancelled')) {
    return 'We could not create your account. Please check your details (and registration code, if required) and try again.';
  }

  if (
    lower.includes('user is banned') ||
    lower.includes('deactivated') ||
    lower.includes('can no longer sign in') ||
    lower.includes('account has been deactivated')
  ) {
    return DEACTIVATED_MESSAGE;
  }

  if (lower.includes('invalid login') || lower.includes('invalid credentials') || lower.includes('email not confirmed')) {
    if (lower.includes('email not confirmed') || lower.includes('not confirmed')) {
      return 'Please verify your email before signing in. Enter the code we sent to your inbox.';
    }
    return 'Incorrect email or password. If you do not have an account yet, please sign up.';
  }

  if (lower.includes('user already registered') || lower.includes('already been registered') || lower.includes('already registered')) {
    return 'This email is already registered. Please sign in instead.';
  }

  if (lower.includes('ophthalmologists_registration_number_unique') || lower.includes('hpcsa registration number is already registered')) {
    return 'This HPCSA registration number is already registered to another account.';
  }

  if (lower.includes('profiles_staff_number_unique') || lower.includes('staff number is already registered')) {
    return 'This staff number is already registered to another account.';
  }

  if (lower.includes('appointments_unique_active_slot')) {
    return 'That time slot was just taken by someone else. Please choose another time.';
  }

  if (lower.includes('duplicate key') || lower.includes('23505') || err?.code === '23505') {
    if (lower.includes('email') || lower.includes('users')) {
      return 'This email is already registered. Please sign in instead.';
    }
    return fallback;
  }

  if (lower.includes('password') && (lower.includes('weak') || lower.includes('least') || lower.includes('characters'))) {
    return 'Please choose a stronger password and try again.';
  }

  if (lower.includes('rate limit') || lower.includes('too many')) {
    return 'Too many attempts. Please wait a moment and try again.';
  }

  if (lower.includes('network') || lower.includes('failed to fetch') || lower.includes('offline')) {
    return 'Network error. Please check your internet connection and try again.';
  }

  // Do NOT map all RLS/permission errors to "deactivated" — that also happens
  // during signup when a profile insert is blocked, and confuses new users.
  if (
    lower.includes('row-level security') ||
    lower.includes('violates') ||
    lower.includes('permission denied') ||
    lower.includes('42501')
  ) {
    return fallback;
  }

  if (
    lower.includes('invalid role') ||
    lower.includes('expected') ||
    lower.includes('cannot sign in here') ||
    lower.includes('correct sign-in page') ||
    lower.includes('for your role')
  ) {
    return 'Incorrect email or password. If you do not have an account yet, please sign up.';
  }

  if (lower.includes('no user returned')) {
    return 'Sign-in failed. Please try again.';
  }

  // Already a human-friendly message we authored
  if (!looksTechnical(message) && message.length < 220) {
    return message;
  }

  return fallback;
}

export function getFriendlySuccessMessage(message, fallback = 'Done successfully.') {
  const text = String(message || '').trim();
  if (!text || looksTechnical(text)) return fallback;
  return text;
}

export { DEACTIVATED_MESSAGE, PENDING_APPROVAL_MESSAGE, REJECTED_MESSAGE };
