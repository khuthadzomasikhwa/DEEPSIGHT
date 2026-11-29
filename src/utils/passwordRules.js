/** Shared password rules for signup + password reset. */
export const PASSWORD_REQUIREMENTS = [
  { label: 'At least 8 characters', check: (pwd) => pwd.length >= 8 },
  { label: 'At least one uppercase letter (A-Z)', check: (pwd) => /[A-Z]/.test(pwd) },
  { label: 'At least one number (0-9)', check: (pwd) => /[0-9]/.test(pwd) },
  { label: 'At least one special character (!@#$%^&*)', check: (pwd) => /[!@#$%^&*(),.?":{}|<>]/.test(pwd) },
];

export function getPasswordRequirementsStatus(password = '') {
  return PASSWORD_REQUIREMENTS.map((req) => ({
    ...req,
    met: req.check(password || ''),
  }));
}

export function allPasswordRequirementsMet(password = '') {
  return getPasswordRequirementsStatus(password).every((req) => req.met);
}
