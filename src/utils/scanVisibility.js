import { asAiObject, isNotEyeResult } from './aiAnalysis';

export function hasScanDiagnosis(scan) {
  return Boolean(String(scan?.diagnosis || '').trim());
}

export function isDiscardedScan(scan) {
  if (String(scan?.status || '').toLowerCase() === 'discarded') return true;
  return Boolean(asAiObject(scan?.ai_analysis)?.discarded);
}

export function isClinicianConfirmedEye(ai) {
  return Boolean(asAiObject(ai)?.clinician_confirmed_eye);
}

/** AI said not an eye, and the doctor has not kept it as a real scan. */
export function isHiddenNotEyeScan(scan) {
  if (!scan || hasScanDiagnosis(scan) || isDiscardedScan(scan)) return false;
  return isNotEyeResult(scan.ai_analysis) && !isClinicianConfirmedEye(scan.ai_analysis);
}

export function isPatientVisibleScan(scan) {
  return Boolean(scan) && !isDiscardedScan(scan) && !isHiddenNotEyeScan(scan);
}

/** Still waiting for a clinical diagnosis the patient should receive. */
export function needsDoctorDiagnosis(scan) {
  if (!scan || isDiscardedScan(scan) || hasScanDiagnosis(scan) || isHiddenNotEyeScan(scan)) return false;
  return true;
}

export function canDiscardScan(scan) {
  return Boolean(scan?.id) && !hasScanDiagnosis(scan) && !isDiscardedScan(scan);
}

export function withClinicianConfirmedEye(ai) {
  const parsed = asAiObject(ai) || {};
  return { ...parsed, clinician_confirmed_eye: true };
}

export function withDiscardedFlag(ai) {
  const parsed = asAiObject(ai) || {};
  return { ...parsed, discarded: true };
}
