const storageKey = (userId) => `deepsight_seen_patient_notices_${userId}`;

const NOTICE_KINDS = ['scans', 'reports', 'announcements', 'appointmentUpdates'];

export function hasSeenPatientNotices(userId) {
  if (!userId) return false;
  try {
    return localStorage.getItem(storageKey(userId)) !== null;
  } catch (_) {
    return false;
  }
}

export function readSeenPatientNotices(userId) {
  const empty = Object.fromEntries(NOTICE_KINDS.map((kind) => [kind, []]));
  if (!userId) return empty;
  try {
    const raw = JSON.parse(localStorage.getItem(storageKey(userId)) || '{}');
    return Object.fromEntries(
      NOTICE_KINDS.map((kind) => [kind, Array.isArray(raw[kind]) ? raw[kind] : []])
    );
  } catch (_) {
    return empty;
  }
}

export function writeSeenPatientNotices(userId, seen) {
  if (!userId) return;
  try {
    localStorage.setItem(storageKey(userId), JSON.stringify(seen));
  } catch (_) {
    // Storage full or blocked; reminders simply show again next time.
  }
}

export function markPatientNoticesSeen(userId, kind, ids) {
  if (!userId || !ids?.length) return;
  const seen = readSeenPatientNotices(userId);
  writeSeenPatientNotices(userId, {
    ...seen,
    [kind]: [...new Set([...(seen[kind] || []), ...ids])],
  });
}

/** True when this browser has stored appointment-update notice ids before. */
export function hasAppointmentUpdateNotices(userId) {
  if (!userId) return false;
  try {
    const raw = JSON.parse(localStorage.getItem(storageKey(userId)) || '{}');
    return Array.isArray(raw.appointmentUpdates);
  } catch (_) {
    return false;
  }
}
