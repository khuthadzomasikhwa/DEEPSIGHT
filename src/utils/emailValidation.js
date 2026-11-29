/**
 * Shared email + domain validation for DeepSight auth pages.
 * Accepts trusted providers and properly formed domains with real TLDs.
 */

const TRUSTED_EMAIL_PROVIDERS = new Set([
  'gmail.com',
  'googlemail.com',
  'yahoo.com',
  'yahoo.co.uk',
  'yahoo.co.za',
  'outlook.com',
  'hotmail.com',
  'hotmail.co.uk',
  'hotmail.co.za',
  'live.com',
  'msn.com',
  'icloud.com',
  'me.com',
  'mac.com',
  'protonmail.com',
  'proton.me',
  'aol.com',
  'zoho.com',
  'gmx.com',
  'mail.com',
  'yandex.com',
  'yandex.ru',
  'webmail.co.za',
  'mweb.co.za',
  'telkomsa.net',
  'vodamail.co.za',
  'absamail.co.za',
  'iafrica.com',
]);

const VALID_MULTI_PART_TLDS = new Set([
  'co.za',
  'ac.za',
  'org.za',
  'gov.za',
  'edu.za',
  'net.za',
  'web.za',
  'co.uk',
  'ac.uk',
  'org.uk',
  'gov.uk',
  'com.au',
  'co.nz',
  'com.br',
]);

const VALID_SINGLE_TLDS = new Set([
  'com', 'net', 'org', 'edu', 'gov', 'mil', 'int', 'info', 'biz', 'name',
  'za', 'uk', 'us', 'ca', 'au', 'nz', 'ie', 'de', 'fr', 'nl', 'be', 'ch',
  'se', 'no', 'dk', 'fi', 'it', 'es', 'pt', 'in', 'sg', 'my', 'ph', 'jp',
  'kr', 'cn', 'hk', 'tw', 'ae', 'sa', 'ng', 'ke', 'gh', 'tz', 'ug', 'zw',
  'bw', 'na', 'mz', 'ls', 'sz', 'app', 'dev', 'io', 'ai', 'tech', 'online',
  'store', 'shop', 'health', 'clinic', 'hospital', 'medical',
]);

const BLOCKED_DISPOSABLE_DOMAINS = new Set([
  'mailinator.com',
  'guerrillamail.com',
  'guerrillamail.net',
  '10minutemail.com',
  'tempmail.com',
  'temp-mail.org',
  'throwawaymail.com',
  'yopmail.com',
  'sharklasers.com',
  'trashmail.com',
  'fakeinbox.com',
  'getnada.com',
  'maildrop.cc',
  'discard.email',
]);

const BLOCKED_TLDS = new Set([
  'xyz', 'top', 'club', 'work', 'date', 'download', 'review', 'tk', 'ml', 'ga', 'cf', 'gq',
]);

const EMAIL_BASIC_REGEX = /^[A-Za-z0-9.!#$%&'*+/=?^_`{|}~-]+@[A-Za-z0-9.-]+\.[A-Za-z]{2,}$/;

const getDomainParts = (domain) => domain.toLowerCase().split('.').filter(Boolean);

const hasValidTld = (domain) => {
  const parts = getDomainParts(domain);
  if (parts.length < 2) return false;

  const lastTwo = parts.slice(-2).join('.');
  if (VALID_MULTI_PART_TLDS.has(lastTwo)) return true;

  const tld = parts[parts.length - 1];
  return VALID_SINGLE_TLDS.has(tld);
};

const isWellFormedDomain = (domain) => {
  if (!domain || domain.length > 253) return false;
  if (domain.startsWith('.') || domain.endsWith('.') || domain.includes('..')) return false;
  if (/\d/.test(domain.replace(/\./g, '')) && !/^[a-z0-9.-]+$/i.test(domain)) return false;
  // Domain labels: letters/numbers/hyphen, no leading/trailing hyphen, no digits-only TLD
  const labels = getDomainParts(domain);
  if (labels.length < 2) return false;

  for (const label of labels) {
    if (!label || label.length > 63) return false;
    if (!/^[a-z0-9-]+$/i.test(label)) return false;
    if (label.startsWith('-') || label.endsWith('-')) return false;
  }

  // No digits in the TLD portion
  const tld = labels[labels.length - 1];
  if (/\d/.test(tld)) return false;

  return true;
};

/**
 * Returns an error message if invalid, or null if valid.
 */
export const getEmailValidationError = (email) => {
  if (!email || !String(email).trim()) {
    return 'Email address is required.';
  }

  const trimmed = String(email).trim().toLowerCase();

  if (/\s/.test(trimmed)) {
    return 'Email address cannot contain spaces.';
  }

  if (!EMAIL_BASIC_REGEX.test(trimmed)) {
    return 'Please enter a valid email address (e.g., name@gmail.com).';
  }

  const atIndex = trimmed.lastIndexOf('@');
  const localPart = trimmed.slice(0, atIndex);
  const domain = trimmed.slice(atIndex + 1);

  if (!localPart || localPart.length > 64) {
    return 'Please enter a valid email address (e.g., name@gmail.com).';
  }

  if (!isWellFormedDomain(domain)) {
    return 'Please use a valid email domain (e.g., gmail.com, outlook.com, clinic.co.za).';
  }

  // Keep DeepSight rule: no digits in the domain part
  if (/\d/.test(domain)) {
    return 'Email domain cannot contain numbers. Use a valid domain like gmail.com or clinic.co.za.';
  }

  if (BLOCKED_DISPOSABLE_DOMAINS.has(domain)) {
    return 'Disposable email addresses are not allowed. Please use a valid email domain.';
  }

  const parts = getDomainParts(domain);
  const tld = parts[parts.length - 1];
  const lastTwo = parts.slice(-2).join('.');

  if (BLOCKED_TLDS.has(tld)) {
    return 'This email domain is not allowed. Please use a valid email provider.';
  }

  if (TRUSTED_EMAIL_PROVIDERS.has(domain)) {
    return null;
  }

  if (!hasValidTld(domain)) {
    return 'Email domain is not valid. Please use a recognised provider or domain (e.g., gmail.com, yahoo.com, hospital.co.za).';
  }

  // Custom domains must look like a real organisation domain (at least name.tld)
  // Reject single-label nonsense already handled; reject blocked multi-part misuse
  if (VALID_MULTI_PART_TLDS.has(lastTwo) && parts.length < 3) {
    return 'Please enter a complete email domain (e.g., name@clinic.co.za).';
  }

  return null;
};

export const isValidEmailFormat = (email) => getEmailValidationError(email) === null;

const emailValidation = {
  isValidEmailFormat,
  getEmailValidationError,
};

export default emailValidation;
