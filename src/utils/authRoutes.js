/** Sign-in and related auth routes by role. */

export const SIGN_IN_PATHS = {
  patient: '/patient-signin',
  ophthalmologist: '/ophthalmologist-signin',
  admin: '/admin-signin',
};

export function isAuthRole(role) {
  return role === 'patient' || role === 'ophthalmologist' || role === 'admin';
}

export function signInPathForRole(role) {
  return isAuthRole(role) ? SIGN_IN_PATHS[role] : '';
}

export function roleFromSearch(search) {
  const role = new URLSearchParams(search || '').get('role');
  return isAuthRole(role) ? role : '';
}

export function resetPathForRole(role) {
  return isAuthRole(role) ? `/reset?role=${role}` : '/reset';
}
