/**
 * Base address used in links inside emails (verify email, reset password, email change).
 * Set REACT_APP_SITE_URL (e.g. http://192.168.1.20:3000) so links also open on a phone;
 * otherwise the address the app is currently opened on is used.
 */
export function getSiteUrl() {
  const configured = String(process.env.REACT_APP_SITE_URL || '').trim().replace(/\/+$/, '');
  return configured || window.location.origin;
}

export function siteLink(path) {
  return `${getSiteUrl()}${path.startsWith('/') ? path : `/${path}`}`;
}
