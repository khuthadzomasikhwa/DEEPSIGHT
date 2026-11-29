/**
 * Appointment date/time helpers.
 *
 * appointments.scheduled_date is a timestamptz (e.g. "2026-09-28T06:30:00+00:00"),
 * appointments.time is the local clinic slot ("08:00"). Never build
 * `${scheduled_date}T${time}` — use these helpers instead.
 */

export const CLINIC_TIME_ZONE = 'Africa/Johannesburg';

/** 1-hour slots from 08:00; last start 16:00 so a visit ends by 17:00. Same list Mon–Sat. */
export const FIXED_SLOTS = [
  '08:00', '09:00', '10:00', '11:00', '12:00',
  '13:00', '14:00', '15:00', '16:00',
];

export const SLOT_MINUTES = 60;

export const CLINIC_HOURS_TEXT = 'Monday to Saturday, 08:00–17:00 (closed Sundays)';

const pad2 = (n) => String(n).padStart(2, '0');

const slotStartMinutes = (time) => {
  const hhmm = normalizeSlot(time);
  if (!hhmm) return null;
  const [h, m] = hhmm.split(':').map(Number);
  return h * 60 + m;
};

/** Two 1-hour visits overlap when their start times are less than an hour apart. */
export function slotsOverlap(a, b) {
  const x = slotStartMinutes(a);
  const y = slotStartMinutes(b);
  return x !== null && y !== null && Math.abs(x - y) < SLOT_MINUTES;
}

export function isSlotTaken(slot, takenTimes = []) {
  return takenTimes.some((taken) => slotsOverlap(taken, slot));
}

/** Calendar day "YYYY-MM-DD" in the clinic time zone. */
export function clinicDateKey(date = new Date()) {
  const d = date instanceof Date ? date : new Date(date);
  if (Number.isNaN(d.getTime())) return '';
  const parts = new Intl.DateTimeFormat('en-CA', {
    timeZone: CLINIC_TIME_ZONE,
    year: 'numeric',
    month: '2-digit',
    day: '2-digit',
  }).formatToParts(d);
  const get = (type) => parts.find((p) => p.type === type)?.value || '';
  return `${get('year')}-${get('month')}-${get('day')}`;
}

/** Local calendar day "YYYY-MM-DD" for a Date (browser time zone). */
export function localDateKey(date = new Date()) {
  return clinicDateKey(date);
}

/** Clinic calendar day "YYYY-MM-DD" of a scheduled_date value (timestamp or plain date). */
export function getAppointmentDateKey(scheduledDate) {
  if (!scheduledDate) return '';
  const raw = String(scheduledDate);
  if (/^\d{4}-\d{2}-\d{2}$/.test(raw)) return raw;
  const d = new Date(raw);
  if (Number.isNaN(d.getTime())) return raw.slice(0, 10);
  const parts = new Intl.DateTimeFormat('en-CA', {
    timeZone: CLINIC_TIME_ZONE,
    year: 'numeric',
    month: '2-digit',
    day: '2-digit',
  }).formatToParts(d);
  const get = (type) => parts.find((p) => p.type === type)?.value || '';
  return `${get('year')}-${get('month')}-${get('day')}`;
}

/** "HH:MM" from a slot ("08:00"), a time ("08:00:00"), or a timestamptz. */
export function normalizeSlot(time) {
  const raw = String(time || '').trim();
  if (!raw) return '';
  const hhmm = raw.match(/^(\d{1,2}):(\d{2})/);
  if (hhmm) return `${pad2(hhmm[1])}:${hhmm[2]}`;
  const d = new Date(raw);
  if (Number.isNaN(d.getTime())) return '';
  const parts = new Intl.DateTimeFormat('en-GB', {
    timeZone: CLINIC_TIME_ZONE,
    hour: '2-digit',
    minute: '2-digit',
    hourCycle: 'h23',
  }).formatToParts(d);
  const hour = parts.find((p) => p.type === 'hour')?.value;
  const minute = parts.find((p) => p.type === 'minute')?.value;
  return hour && minute ? `${hour}:${minute}` : '';
}

/** Build a Date from a clinic day key and slot ("YYYY-MM-DD", "HH:MM"). */
export function dateFromDayAndSlot(dayKey, slot) {
  const hhmm = normalizeSlot(slot) || '00:00';
  if (!dayKey) return null;
  // Johannesburg is UTC+2 with no DST. Parse as clinic local, not the browser zone.
  const d = new Date(`${dayKey}T${hhmm}:00+02:00`);
  return Number.isNaN(d.getTime()) ? null : d;
}

/** Start of the appointment as a Date (uses the slot time when present). */
export function getAppointmentStart(appt) {
  if (!appt) return null;
  const dayKey = getAppointmentDateKey(appt.scheduled_date);
  if (appt.time) return dateFromDayAndSlot(dayKey, appt.time);
  const d = new Date(appt.scheduled_date);
  return Number.isNaN(d.getTime()) ? null : d;
}

/** ISO value to store in scheduled_date for a clinic day + slot. */
export function toScheduledDateIso(dayKey, slot) {
  const d = dateFromDayAndSlot(dayKey, slot);
  return d ? d.toISOString() : null;
}

/** Whole calendar days from today to the appointment day (0 = today, negative = past). */
export function daysFromToday(appt) {
  const key = getAppointmentDateKey(appt?.scheduled_date);
  if (!key) return null;
  const today = new Date(`${clinicDateKey()}T00:00:00+02:00`);
  const day = new Date(`${key}T00:00:00+02:00`);
  return Math.round((day - today) / 86400000);
}

export function isAppointmentInPast(appt, now = new Date()) {
  const start = getAppointmentStart(appt);
  return !!start && start < now;
}

/** Scan / diagnosis belong to a visit that has started, or is already completed. */
export function isVisitReadyForClinicalWork(appt, now = new Date()) {
  if (String(appt?.status || '').toLowerCase() === 'completed') return true;
  return isAppointmentInPast(appt, now);
}

/** True when the doctor's proposed new slot is already in the past. */
export function isProposedTimeInPast(appt, now = new Date()) {
  const proposed = normalizeSlot(appt?.proposed_new_time);
  if (!proposed) return isAppointmentInPast(appt, now);
  return isAppointmentInPast({ ...appt, time: proposed }, now);
}

/** "08:30" → "8:30 AM" */
export function formatSlot12h(time) {
  const hhmm = normalizeSlot(time);
  if (!hhmm) return '';
  const [h, m] = hhmm.split(':').map(Number);
  const suffix = h >= 12 ? 'PM' : 'AM';
  return `${h % 12 || 12}:${pad2(m)} ${suffix}`;
}
