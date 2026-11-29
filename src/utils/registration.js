import { supabase } from '../supabase/client';

/** HPCSA-style registration number, e.g. "MP 0123456". */
export const REGISTRATION_NUMBER_PATTERN = /^[A-Za-z]{2}\s?\d{6,7}$/;

export function formatRegistrationNumber(value) {
  const raw = String(value || '').toUpperCase().replace(/[^A-Z0-9]/g, '');
  const letters = raw.slice(0, 2).replace(/[^A-Z]/g, '');
  const digits = raw.slice(letters.length).replace(/\D/g, '').slice(0, 7);
  return digits ? `${letters} ${digits}` : letters;
}

export function isValidRegistrationNumber(value) {
  return REGISTRATION_NUMBER_PATTERN.test(String(value || '').trim());
}

/**
 * Checks a staff registration code on the server (the codes are not in the browser).
 * Returns { valid, unavailable }.
 */
export async function verifyRegistrationCode(role, code) {
  const { data, error } = await supabase.rpc('verify_registration_code', {
    p_role: role,
    p_code: String(code || '').trim(),
  });
  if (error) return { valid: false, unavailable: true };
  return { valid: data === true, unavailable: false };
}

/**
 * Checks whether an HPCSA number (ophthalmologist) or staff number (admin) already belongs
 * to another account. Returns { taken, unavailable }.
 */
export async function isStaffIdentifierTaken(role, value) {
  const { data, error } = await supabase.rpc('is_staff_identifier_taken', {
    p_role: role,
    p_value: String(value || '').trim(),
  });
  if (error) return { taken: false, unavailable: true };
  return { taken: data === true, unavailable: false };
}

export const REGISTRATION_NUMBER_TAKEN_MESSAGE =
  'This HPCSA registration number is already registered to another account.';
export const STAFF_NUMBER_TAKEN_MESSAGE =
  'This staff number is already registered to another account.';


export const REGISTRATION_UNAVAILABLE_MESSAGE =
  'Staff registration is not available right now. Please contact the DeepSight administrator.';
