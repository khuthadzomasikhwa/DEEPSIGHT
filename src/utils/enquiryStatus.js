/** Statuses that mean an enquiry still needs admin attention (badge + "New"). */
const UNREAD_STATUSES = new Set(['new', 'pending', '']);

const normalize = (enquiry) => String(enquiry?.status || '').toLowerCase().trim();

export function isNewEnquiry(enquiry) {
  if (!enquiry) return false;
  return UNREAD_STATUSES.has(normalize(enquiry));
}

export function countNewEnquiries(rows = []) {
  return (rows || []).filter(isNewEnquiry).length;
}

/** 'new' | 'read' | 'resolved' | 'other' — every enquiry falls into exactly one group. */
export function getEnquiryStatusGroup(enquiry) {
  if (isNewEnquiry(enquiry)) return 'new';
  const status = normalize(enquiry);
  if (status === 'read' || status === 'seen') return 'read';
  if (status === 'resolved' || status === 'closed' || status === 'completed') return 'resolved';
  return 'other';
}

export const ENQUIRY_STATUS_LABELS = {
  new: 'New',
  read: 'Seen',
  resolved: 'Resolved',
  other: 'Other',
};
