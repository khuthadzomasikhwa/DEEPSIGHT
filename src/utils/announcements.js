/** Columns every announcement view needs (no personal data). */
export const ANNOUNCEMENT_COLUMNS =
  'id, title, content, important, created_at, expiry_date, expiry_time, expiry_timestamp';

export function getAnnouncementExpiry(item) {
  if (!item) return null;
  if (item.expiry_timestamp) {
    const expiry = new Date(item.expiry_timestamp);
    if (!Number.isNaN(expiry.getTime())) return expiry;
  }
  const expiryDate = String(item.expiry_date || '').slice(0, 10);
  if (expiryDate) {
    const expiryTime = String(item.expiry_time || '23:59:59').trim() || '23:59:59';
    const expiry = new Date(`${expiryDate}T${expiryTime.length === 5 ? `${expiryTime}:00` : expiryTime}+02:00`);
    if (!Number.isNaN(expiry.getTime())) return expiry;
  }
  if (item.created_at && item.duration) {
    const created = new Date(item.created_at);
    const expiry = new Date(created.getTime() + Number(item.duration) * 24 * 60 * 60 * 1000);
    if (!Number.isNaN(expiry.getTime())) return expiry;
  }
  return null;
}

export function isCurrentAnnouncement(item, now = new Date()) {
  if (!item) return false;
  const expiry = getAnnouncementExpiry(item);
  return expiry ? expiry >= now : true;
}

export function isExpiredAnnouncement(item, now = new Date()) {
  return !!item && !isCurrentAnnouncement(item, now);
}

export function currentAnnouncements(rows) {
  return (rows || []).filter((item) => isCurrentAnnouncement(item));
}
