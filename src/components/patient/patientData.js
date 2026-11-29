import { supabase } from '../../supabase/client';
import {
  dateFromDayAndSlot,
  getAppointmentDateKey,
  isSlotTaken,
  localDateKey,
  normalizeSlot,
} from '../../utils/appointmentTime';

const DOCTOR_COLUMNS = 'id, first_name, last_name, full_name, specialization';
const DOCTOR_COLUMNS_BASIC = 'id, first_name, last_name, specialization';
const MAX_BOOKING_DAYS_AHEAD = 365;

const missingColumn = (error, column) =>
  !!error && new RegExp(column, 'i').test(`${error.message || ''} ${error.details || ''} ${error.hint || ''}`);

const errorText = (error) =>
  `${error?.message || ''} ${error?.details || ''} ${error?.hint || ''} ${error?.code || ''}`;

const isMissingColumnError = (error) => {
  if (!error) return false;
  const text = errorText(error).toLowerCase();
  return (
    error.code === '42703' ||
    error.code === 'PGRST204' ||
    (text.includes('column') && (text.includes('does not exist') || text.includes('could not find')))
  );
};

const missingColumnName = (error) => {
  const text = errorText(error);
  const match =
    text.match(/'([^']+)' column/) ||
    text.match(/column "([^"]+)" of relation/) ||
    text.match(/Could not find the '([^']+)' column/i) ||
    text.match(/column [a-z_]+\.([a-z_]+) does not exist/i) ||
    text.match(/column "?([a-z_]+)"? does not exist/i);
  return match ? match[1] : '';
};

/** Insert an appointment. Drops optional columns the live table does not have. */
export async function insertAppointment(payload) {
  let body = { ...payload };
  for (let attempt = 0; attempt < 12; attempt += 1) {
    const { error } = await supabase.from('appointments').insert(body);
    if (!error) return { error: null };
    const column = missingColumnName(error);
    if (isMissingColumnError(error) && column && Object.prototype.hasOwnProperty.call(body, column)) {
      const next = { ...body };
      delete next[column];
      body = next;
      continue;
    }
    return { error };
  }
  return { error: { message: 'Could not save appointment' } };
}

export const isSlotTakenError = (error) => {
  if (!error) return false;
  const text = errorText(error);
  return error.code === '23505' || /appointments_unique_active_slot/i.test(text);
};

/** Display columns only; tolerates databases without ophthalmologists.full_name. */
export async function fetchOphthalmologists(ids) {
  if (Array.isArray(ids) && ids.length === 0) return { data: [], error: null };
  const run = (columns) => {
    let query = supabase.from('ophthalmologists').select(columns).order('first_name', { ascending: true });
    if (Array.isArray(ids)) query = query.in('id', ids);
    return query;
  };
  let result = await run(DOCTOR_COLUMNS);
  if (missingColumn(result.error, 'full_name')) result = await run(DOCTOR_COLUMNS_BASIC);
  return { data: result.data || [], error: result.error || null };
}

/** Doctors a patient may book: approved and active accounts only. */
export async function fetchBookableOphthalmologists() {
  const [doctors, bookable] = await Promise.all([
    fetchOphthalmologists(),
    supabase.rpc('get_bookable_ophthalmologist_ids'),
  ]);
  if (doctors.error || bookable.error) return { data: [], error: doctors.error || bookable.error };
  const allowed = new Set((bookable.data || []).map((row) => String(row?.id ?? row)));
  return { data: doctors.data.filter((doc) => allowed.has(String(doc.id))), error: null };
}

export function mapById(rows) {
  const map = {};
  (rows || []).forEach((row) => {
    if (row?.id != null) map[String(row.id)] = row;
  });
  return map;
}

/** Taken slots ("HH:MM") for a doctor on a clinic day, across all patients. */
export async function fetchBookedSlots(ophthalmologistId, dayKey) {
  const { data, error } = await supabase.rpc('get_booked_appointment_times', {
    p_ophthalmologist_id: ophthalmologistId,
    p_day: dayKey,
  });
  if (error) return { times: [], error };
  const times = (data || [])
    .map((row) => normalizeSlot(typeof row === 'string' ? row : row?.slot_time))
    .filter(Boolean);
  return { times: [...new Set(times)], error: null };
}

export const isValidDateParts = (year, month, day) => {
  if (!/^\d{4}$/.test(year) || !/^\d{2}$/.test(month) || !/^\d{2}$/.test(day)) return false;
  const y = Number(year);
  const m = Number(month);
  const d = Number(day);
  if (m < 1 || m > 12 || d < 1 || d > 31) return false;
  const date = new Date(y, m - 1, d);
  return date.getFullYear() === y && date.getMonth() === m - 1 && date.getDate() === d;
};

export const getAppointmentDateError = (year, month, day, { requireComplete = true } = {}) => {
  const yRaw = String(year || '').trim();
  const mRaw = String(month || '').trim();
  const dRaw = String(day || '').trim();
  const today = new Date(`${localDateKey()}T00:00:00`);
  const currentYear = today.getFullYear();
  const y = Number(yRaw);
  const yearValid = /^\d{4}$/.test(yRaw) && !Number.isNaN(y);

  if (yearValid && y < currentYear) return 'Appointment date cannot be in the past.';
  if (yearValid && y > currentYear + 1) return 'Appointments can only be booked up to 12 months ahead.';
  if (!yRaw || !mRaw || !dRaw) {
    return requireComplete ? 'Please enter a complete appointment date.' : '';
  }
  if (!yearValid) return 'Please enter a valid year.';

  const m = Number(mRaw);
  const d = Number(dRaw);
  const issues = [];
  const monthValid = !Number.isNaN(m) && m >= 1 && m <= 12;
  const dayValid = !Number.isNaN(d) && d >= 1 && d <= 31;
  if (!monthValid) issues.push('Please enter a valid month (01–12).');
  if (!dayValid) issues.push('Please enter a valid day (01–31).');
  if (monthValid && dayValid) {
    const date = new Date(y, m - 1, d);
    if (date.getFullYear() !== y || date.getMonth() !== m - 1 || date.getDate() !== d) {
      issues.push('That date does not exist. Please enter a valid calendar date.');
    } else if (date < today) {
      issues.push('Appointment date cannot be in the past.');
    } else if ((date - today) / 86400000 > MAX_BOOKING_DAYS_AHEAD) {
      issues.push('Appointments can only be booked up to 12 months ahead.');
    }
  }
  return issues.join(' ');
};

export const isSundayKey = (dayKey) => {
  const d = dateFromDayAndSlot(dayKey, '12:00');
  return !!d && d.getDay() === 0;
};

/** Slots on dayKey that are still open (not taken, not already started today). */
export function openSlotsForDay(dayKey, slots, takenTimes, { keep = '' } = {}) {
  if (!dayKey || isSundayKey(dayKey)) return [];
  const now = new Date();
  const others = takenTimes.filter((taken) => taken !== keep);
  return slots.filter((slot) => {
    if (slot !== keep && isSlotTaken(slot, others)) return false;
    const start = dateFromDayAndSlot(dayKey, slot);
    return !!start && start > now;
  });
}

export function formatAppointmentDate(appt, options = { day: 'numeric', month: 'short', year: 'numeric' }) {
  const dayKey = getAppointmentDateKey(appt?.scheduled_date);
  const d = dateFromDayAndSlot(dayKey, '12:00');
  return d ? d.toLocaleDateString('en-ZA', options) : 'Date not set';
}

export const isScanReviewed = (scan) => !!String(scan?.diagnosis || '').trim();

export async function fetchOwnBeneficiaries(ownerId) {
  if (!ownerId) return {};
  const { data, error } = await supabase
    .from('beneficiaries')
    .select('id, full_name, surname, relation')
    .eq('uid', ownerId);
  if (error) console.error('Error fetching beneficiaries:', error);
  return mapById(data);
}

/** Who a scan belongs to: a named beneficiary, or the account holder ("You"). */
export function scanPersonLabel(scan, beneficiariesById) {
  const beneficiary = scan?.beneficiary_id && beneficiariesById?.[String(scan.beneficiary_id)];
  if (beneficiary) {
    const name = `${beneficiary.full_name || ''} ${beneficiary.surname || ''}`.trim() || 'Beneficiary';
    return beneficiary.relation ? `${name} (${beneficiary.relation})` : name;
  }
  if (/^scan for beneficiary/i.test(String(scan?.notes || '').trim()) && scan?.patient_name) {
    return scan.patient_name;
  }
  return 'You';
}

export function endOfSlot(slot) {
  const hhmm = normalizeSlot(slot);
  if (!hhmm) return '';
  const [h, m] = hhmm.split(':').map(Number);
  const end = h * 60 + m + 60;
  return `${String(Math.floor(end / 60)).padStart(2, '0')}:${String(end % 60).padStart(2, '0')}`;
}
