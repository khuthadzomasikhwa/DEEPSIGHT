/**
 * Base address used inside emailed links (verify email, reset password, email change).
 * "localhost" only works on the computer running the app, so REACT_APP_PUBLIC_URL can point
 * to an address other devices can open (e.g. http://<laptop-wifi-ip>:3000 or the deployed site).
 * The same address must be listed under Supabase -> Authentication -> URL Configuration -> Redirect URLs.
 */
export function getAppUrl(path = '') {
  const base = String(process.env.REACT_APP_PUBLIC_URL || window.location.origin)
    .trim()
    .replace(/\/$/, '');
  return `${base}${path}`;
}
