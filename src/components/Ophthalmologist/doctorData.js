import { supabase } from '../../supabase/client';
import { buildPatientDisplayName, formatDisplayName } from '../../utils/formatDisplayName';
import { personName } from '../../utils/personNames';
import { getAppointmentDateKey } from '../../utils/appointmentTime';
import { EYE_SCAN_BUCKET, getScanStoragePath } from '../../utils/scanImages';
import {
  hasScanDiagnosis,
  isDiscardedScan,
  withClinicianConfirmedEye,
  withDiscardedFlag,
} from '../../utils/scanVisibility';

export const PATIENT_COLUMNS = 'id, title, initials, first_name, last_name, email, phone';
export const PATIENT_DETAIL_COLUMNS =
  `${PATIENT_COLUMNS}, date_of_birth, gender, address, medical_history, allergies, current_medications`;
export const BENEFICIARY_COLUMNS = 'id, uid, full_name, surname, relation';
export const BENEFICIARY_DETAIL_COLUMNS =
  `${BENEFICIARY_COLUMNS}, contact_number, date_of_birth, medical_history, allergies, current_medications`;
export const SCAN_COLUMNS =
  'id, patient_id, beneficiary_id, appointment_id, patient_name, ophthalmologist_id, scan_type, scan_date, notes, image_path, image_url, status, ai_analysis, diagnosis, created_at, updated_at';
export const RECOVERY_COLUMNS =
  'id, appointment_id, patient_id, pain_level, swelling, medication_taken, notes, date, created_at';

export const ACTIVE_VISIT_STATUSES = ['confirmed', 'scheduled'];

function isMissingColumnError(error) {
  if (!error) return false;
  const text = `${error.message || ''} ${error.details || ''}`.toLowerCase();
  return (
    error.code === '42703' ||
    error.code === 'PGRST204' ||
    (text.includes('column') && (text.includes('does not exist') || text.includes('could not find')))
  );
}

function missingColumnName(error) {
  const text = String(error?.message || '');
  const match =
    text.match(/'([^']+)' column/) ||
    text.match(/column "([^"]+)" of relation/) ||
    text.match(/column [a-z_]+\.([a-z_]+) does not exist/i) ||
    text.match(/column "?([a-z_]+)"? does not exist/i);
  return match ? match[1] : '';
}

/** Select explicit columns; if the database is missing one, fall back to all columns. */
export async function selectWithFallback(buildQuery, columns) {
  const first = await buildQuery(columns);
  if (!first.error || !isMissingColumnError(first.error)) return first;
  return buildQuery('*');
}

function withoutMissingColumn(payload, error) {
  if (!isMissingColumnError(error)) return null;
  const column = missingColumnName(error);
  if (!column || !(column in payload)) return null;
  const next = { ...payload };
  delete next[column];
  return next;
}

/** Update one row by id. Skips optional columns the database lacks and fails when nothing changed. */
export async function updateRow(table, id, payload) {
  let body = { ...payload };
  for (let attempt = 0; attempt < 10; attempt += 1) {
    const { data, error } = await supabase.from(table).update(body).eq('id', id).select('id');
    if (!error) {
      if (!data || data.length === 0) {
        const err = new Error('This record could not be updated. Refresh the page and try again.');
        err.code = 'NO_ROWS_UPDATED';
        throw err;
      }
      return data[0];
    }
    const next = withoutMissingColumn(body, error);
    if (!next) throw error;
    body = next;
  }
  throw new Error('This record could not be updated. Please try again.');
}

/** Insert one row. Skips optional columns the database lacks. */
export async function insertRow(table, payload) {
  let body = { ...payload };
  for (let attempt = 0; attempt < 10; attempt += 1) {
    const { data, error } = await supabase.from(table).insert(body).select('id').single();
    if (!error) return data;
    const next = withoutMissingColumn(body, error);
    if (!next) throw error;
    body = next;
  }
  throw new Error('This record could not be saved. Please try again.');
}

export function accountIdOf(row) {
  return row?.patient_id || row?.uid || null;
}

export function patientDisplay(patient, fallback = 'Patient') {
  if (!patient) return fallback;
  return (
    personName({ first_name: patient.first_name, last_name: patient.last_name }, '') ||
    buildPatientDisplayName(patient) ||
    personName(patient, '') ||
    fallback
  );
}

export function beneficiaryDisplay(beneficiary, fallback = 'Beneficiary') {
  if (!beneficiary) return fallback;
  return personName({ first_name: beneficiary.full_name, last_name: beneficiary.surname }, '') || fallback;
}

export function legacyBeneficiaryName(reason) {
  const match = String(reason || '').match(/—\s*for\s+([^(]+)/);
  return match ? match[1].trim() : '';
}

/** Batch-load the patients and beneficiaries referenced by appointments or scans. */
export async function loadPeople(accountIds = [], beneficiaryIds = [], { detailed = false } = {}) {
  const ids = [...new Set(accountIds.filter(Boolean))];
  const benIds = [...new Set(beneficiaryIds.filter(Boolean))];
  const [patientsRes, bensRes] = await Promise.all([
    ids.length
      ? selectWithFallback(
          (cols) => supabase.from('patients').select(cols).in('id', ids),
          detailed ? PATIENT_DETAIL_COLUMNS : PATIENT_COLUMNS
        )
      : { data: [] },
    benIds.length
      ? selectWithFallback(
          (cols) => supabase.from('beneficiaries').select(cols).in('id', benIds),
          detailed ? BENEFICIARY_DETAIL_COLUMNS : BENEFICIARY_COLUMNS
        )
      : { data: [] },
  ]);
  const patientsById = {};
  (patientsRes.data || []).forEach((p) => {
    patientsById[p.id] = p;
  });
  const beneficiariesById = {};
  (bensRes.data || []).forEach((b) => {
    beneficiariesById[b.id] = b;
  });
  return { patientsById, beneficiariesById };
}

/** Who a visit is for, and who booked it. */
export function visitPerson(appt, patientsById = {}, beneficiariesById = {}) {
  const accountId = accountIdOf(appt);
  const account = patientsById[accountId];
  const beneficiary = appt?.beneficiary_id ? beneficiariesById[appt.beneficiary_id] : null;
  const legacyName = legacyBeneficiaryName(appt?.reason);
  const isBeneficiary = Boolean(appt?.beneficiary_id || legacyName);
  const bookedName = formatDisplayName(String(appt?.patient_name || '').trim());
  const accountName = account ? patientDisplay(account, '') : isBeneficiary ? '' : bookedName;

  if (isBeneficiary) {
    return {
      name: beneficiary ? beneficiaryDisplay(beneficiary) : legacyName || bookedName || 'Beneficiary',
      isBeneficiary: true,
      relation: beneficiary?.relation || '',
      bookedBy: accountName || 'the account holder',
      accountId,
      beneficiaryId: appt?.beneficiary_id || null,
      email: account?.email || '',
    };
  }
  return {
    name: accountName || 'Patient',
    isBeneficiary: false,
    relation: '',
    bookedBy: '',
    accountId,
    beneficiaryId: null,
    email: account?.email || '',
  };
}

/** Who a scan belongs to (beneficiary scans are stored on the booking account). */
export function scanPerson(scan, patientsById = {}, beneficiariesById = {}) {
  const account = patientsById[scan?.patient_id];
  const beneficiary = scan?.beneficiary_id ? beneficiariesById[scan.beneficiary_id] : null;
  const accountName = account ? patientDisplay(account, '') : '';
  const isBeneficiary = Boolean(scan?.beneficiary_id) || /^scan for beneficiary/i.test(String(scan?.notes || ''));
  if (isBeneficiary) {
    return {
      name: beneficiary ? beneficiaryDisplay(beneficiary) : scan?.patient_name || 'Beneficiary',
      isBeneficiary: true,
      relation: beneficiary?.relation || '',
      bookedBy: accountName || 'the account holder',
    };
  }
  return {
    name: accountName || scan?.patient_name || 'Patient',
    isBeneficiary: false,
    relation: '',
    bookedBy: '',
  };
}

/** Readable medical background from a patient or beneficiary row. */
export function medicalSummary(row) {
  if (!row) return [];
  let packed = {};
  const raw = row.medical_history;
  if (raw && String(raw).trim().startsWith('{')) {
    try {
      packed = JSON.parse(raw) || {};
    } catch (_) {
      packed = {};
    }
  } else if (raw) {
    packed = { history: String(raw) };
  }
  return [
    ['Known eye conditions', packed.knownEyeConditions],
    ['Diabetes', packed.diabetes],
    ['Medical history', packed.history],
    ['Allergies', row.allergies || packed.allergies],
    ['Current medications', row.current_medications || packed.currentMedications],
    ['Family eye history', packed.familyEyeHistory],
  ]
    .filter(([, value]) => String(value || '').trim())
    .map(([label, value]) => ({ label, value: String(value).trim() }));
}

/** Recovery logs patients wrote for the given appointments, newest first. */
export async function loadRecoveryLogs(appointmentIds = []) {
  const ids = [...new Set(appointmentIds.filter(Boolean))];
  if (!ids.length) return { logs: [], error: null };
  const { data, error } = await selectWithFallback(
    (cols) =>
      supabase
        .from('recovery_logs')
        .select(cols)
        .in('appointment_id', ids)
        .order('date', { ascending: false })
        .limit(100),
    RECOVERY_COLUMNS
  );
  return { logs: data || [], error };
}

/** Hide a mistaken / not-an-eye scan from the patient. Diagnosed scans stay on file. */
export async function discardScan(scan) {
  if (!scan?.id) {
    throw new Error('This scan could not be discarded.');
  }

  if (hasScanDiagnosis(scan)) {
    const err = new Error(
      'A diagnosed scan cannot be discarded. Edit the diagnosis instead.'
    );
    err.code = 'SCAN_LOCKED';
    throw err;
  }

  if (!isDiscardedScan(scan)) {
    await updateRow('eye_scans', scan.id, {
      ai_analysis: withDiscardedFlag(scan.ai_analysis),
      status: 'discarded',
      updated_at: new Date().toISOString(),
    });
  }

  const path = getScanStoragePath(scan);
  let storageCleanupPending = false;

  if (path) {
    try {
      const { data, error } = await supabase.storage
        .from(EYE_SCAN_BUCKET)
        .remove([path]);

      if (error || !Array.isArray(data) || data.length === 0) storageCleanupPending = true;
    } catch {
      storageCleanupPending = true;
    }
  }

  return {
    deleted: false,
    discarded: true,
    storageCleanupPending,
  };
}

export async function keepScanAsEye(scan) {
  if (!scan?.id) throw new Error('This scan could not be kept.');
  if (hasScanDiagnosis(scan)) return scan;
  const payload = {
    ai_analysis: withClinicianConfirmedEye(scan.ai_analysis),
    status: 'analyzed',
    updated_at: new Date().toISOString(),
  };
  await updateRow('eye_scans', scan.id, payload);
  return { ...scan, ...payload };
}

/** "Mon, 28 Sep 2026" for a clinic day key, date or timestamp. */
export function formatDay(value, options = { weekday: 'short', year: 'numeric', month: 'short', day: 'numeric' }) {
  const key = getAppointmentDateKey(value);
  if (!key) return 'Date not set';
  const d = new Date(`${key}T00:00:00`);
  if (Number.isNaN(d.getTime())) return key;
  return d.toLocaleDateString('en-ZA', options);
}
