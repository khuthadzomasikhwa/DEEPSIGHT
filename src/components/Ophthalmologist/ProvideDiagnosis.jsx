import React, { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import { useAuth } from '../../contexts/AuthProvider';
import { supabase } from '../../supabase/client';
import { useNavigate, useSearchParams } from 'react-router-dom';
import { FaArrowLeft, FaFileAlt, FaMicroscope, FaUser, FaCalendarAlt, FaStethoscope, FaCheckCircle, FaPen } from 'react-icons/fa';
import {
  formatAiAnalysis,
  formatAiConfidence,
  formatUncertainHelp,
  hasAiResult,
  isNotEyeResult,
  isUncertainResult,
} from '../../utils/aiAnalysis';
import { getScanImageUrls } from '../../utils/scanImages';
import { getFriendlyErrorMessage } from '../../utils/friendlyMessages';
import { formatSlot12h, getAppointmentDateKey, isAppointmentInPast, isVisitReadyForClinicalWork } from '../../utils/appointmentTime';
import { useToast } from '../common/ToastContainer';
import ConfirmDialog from '../common/ConfirmDialog';
import ScanImage from './ScanImage';
import PatientBackground from './PatientBackground';
import {
  ACTIVE_VISIT_STATUSES,
  SCAN_COLUMNS,
  accountIdOf,
  formatDay,
  loadPeople,
  loadRecoveryLogs,
  medicalSummary,
  scanPerson,
  selectWithFallback,
  updateRow,
} from './doctorData';
import ScanMistakeActions from './ScanMistakeActions';
import {
  hasScanDiagnosis,
  isDiscardedScan,
  isHiddenNotEyeScan,
  needsDoctorDiagnosis,
} from '../../utils/scanVisibility';

const hasDiagnosis = (scan) => hasScanDiagnosis(scan);
const APPOINTMENT_COLUMNS = 'id, patient_id, uid, beneficiary_id, scheduled_date, time, status';

export default function ProvideDiagnosis() {
  const { currentUser } = useAuth();
  const navigate = useNavigate();
  const { addToast } = useToast();
  const [searchParams] = useSearchParams();
  const focusScanId = searchParams.get('scan');

  const [scans, setScans] = useState([]);
  const [appointments, setAppointments] = useState([]);
  const [people, setPeople] = useState({ patientsById: {}, beneficiariesById: {} });
  const [recoveryLogs, setRecoveryLogs] = useState([]);
  const [imageUrls, setImageUrls] = useState({});
  const [loading, setLoading] = useState(true);
  const [loadError, setLoadError] = useState('');
  const [selectedScanId, setSelectedScanId] = useState(null);
  const [diagnosis, setDiagnosis] = useState('');
  const [submitting, setSubmitting] = useState(false);
  const [completePrompt, setCompletePrompt] = useState(null);
  const [markingComplete, setMarkingComplete] = useState(false);
  const urlCacheRef = useRef({});
  const focusedRef = useRef(false);

  const deepSightBlue = '#2c7da0';
  const deepSightOrange = '#f39c12';
  const deepSightGreen = '#27ae60';

  const waitingCount = scans.filter(needsDoctorDiagnosis).length;
  const notEyeCount = scans.filter(isHiddenNotEyeScan).length;

  const fetchScans = useCallback(async ({ quiet = false } = {}) => {
    if (!currentUser?.id) return;
    if (!quiet) setLoading(true);
    setLoadError('');
    try {
      const [scanRes, apptRes] = await Promise.all([
        selectWithFallback(
          (cols) =>
            supabase
              .from('eye_scans')
              .select(cols)
              .eq('ophthalmologist_id', currentUser.id)
              .order('created_at', { ascending: false }),
          SCAN_COLUMNS
        ),
        selectWithFallback(
          (cols) => supabase.from('appointments').select(cols).eq('ophthalmologist_id', currentUser.id),
          APPOINTMENT_COLUMNS
        ),
      ]);
      if (scanRes.error) throw scanRes.error;
      const rows = [...(scanRes.data || [])]
        .filter((s) => !isDiscardedScan(s))
        .sort((a, b) => {
        const aDone = hasDiagnosis(a) ? 1 : 0;
        const bDone = hasDiagnosis(b) ? 1 : 0;
        if (aDone !== bDone) return aDone - bDone;
        return new Date(b.created_at || 0) - new Date(a.created_at || 0);
      });
      const appts = apptRes.error ? [] : apptRes.data || [];
      setScans(rows);
      setAppointments(appts);

      const patientIds = new Set(rows.map((s) => s.patient_id).filter(Boolean));
      const [loadedPeople, logsRes] = await Promise.all([
        loadPeople(
          rows.map((s) => s.patient_id),
          rows.map((s) => s.beneficiary_id),
          { detailed: true }
        ),
        loadRecoveryLogs(appts.filter((a) => patientIds.has(accountIdOf(a))).map((a) => a.id)),
      ]);
      setPeople(loadedPeople);
      setRecoveryLogs(logsRes.logs);

      const missing = rows.filter((s) => !(s.id in urlCacheRef.current));
      if (missing.length) {
        const urls = await getScanImageUrls(missing);
        urlCacheRef.current = { ...urlCacheRef.current, ...urls };
      }
      setImageUrls({ ...urlCacheRef.current });
    } catch (error) {
      console.error('Error fetching scans:', error);
      setLoadError(getFriendlyErrorMessage(error, 'Could not load your scans. Please try again.'));
    } finally {
      setLoading(false);
    }
  }, [currentUser?.id]);

  useEffect(() => {
    fetchScans();
  }, [fetchScans]);

  useEffect(() => {
    if (!currentUser?.id) return undefined;
    const channel = supabase
      .channel(`doctor_diagnosis_scans_${currentUser.id}`)
      .on(
        'postgres_changes',
        { event: '*', schema: 'public', table: 'eye_scans', filter: `ophthalmologist_id=eq.${currentUser.id}` },
        () => fetchScans({ quiet: true })
      )
      .subscribe();
    return () => {
      supabase.removeChannel(channel);
    };
  }, [currentUser?.id, fetchScans]);

  useEffect(() => {
    if (!focusScanId || loading || focusedRef.current) return;
    const scan = scans.find((s) => String(s.id) === String(focusScanId));
    if (!scan) return;
    focusedRef.current = true;
    setSelectedScanId(scan.id);
    setDiagnosis(scan.diagnosis || '');
    setTimeout(() => {
      document.getElementById(`diagnosis-scan-${scan.id}`)?.scrollIntoView({ behavior: 'smooth', block: 'center' });
    }, 50);
  }, [focusScanId, loading, scans]);

  const appointmentsById = useMemo(() => {
    const map = {};
    appointments.forEach((a) => {
      map[a.id] = a;
    });
    return map;
  }, [appointments]);

  const samePerson = (appt, scan) =>
    accountIdOf(appt) === scan.patient_id &&
    String(appt.beneficiary_id || '') === String(scan.beneficiary_id || '');

  const logsForScan = (scan) =>
    recoveryLogs.filter((log) => {
      const appt = appointmentsById[log.appointment_id];
      return appt && samePerson(appt, scan);
    });

  const medicalRowForScan = (scan) =>
    scan.beneficiary_id ? people.beneficiariesById[scan.beneficiary_id] : people.patientsById[scan.patient_id];

  const findOpenVisit = (scan) => {
    const open = appointments.filter(
      (appt) => ACTIVE_VISIT_STATUSES.includes(String(appt.status || '').toLowerCase()) && samePerson(appt, scan)
    );
    if (!open.length) return null;
    if (scan.appointment_id) {
      return open.find((appt) => appt.id === scan.appointment_id) || null;
    }
    const scanDay = getAppointmentDateKey(scan.scan_date);
    return open.find((appt) => getAppointmentDateKey(appt.scheduled_date) === scanDay) || null;
  };

  const openForm = (scan) => {
    setSelectedScanId(scan.id);
    setDiagnosis(scan.diagnosis || '');
  };

  const closeForm = () => {
    setSelectedScanId(null);
    setDiagnosis('');
  };

  const handleSubmitDiagnosis = async (scan) => {
    if (!scan || submitting) return;
    const note = diagnosis.trim();
    if (!note) {
      addToast('Please enter a diagnosis before saving.', 'error');
      return;
    }
    if (hasDiagnosis(scan) && note === String(scan.diagnosis || '').trim()) return;
    if (isHiddenNotEyeScan(scan)) {
      addToast('Keep this as an eye scan first if you can see that it is an eye.', 'error');
      return;
    }

    const linkedVisit = scan.appointment_id ? appointmentsById[scan.appointment_id] : findOpenVisit(scan);
    if (linkedVisit && !hasDiagnosis(scan) && !isVisitReadyForClinicalWork(linkedVisit)) {
      addToast('This visit has not started yet. Save the diagnosis after the appointment starts.', 'error');
      return;
    }

    setSubmitting(true);
    try {
      const visit = findOpenVisit(scan);
      const savedAt = new Date().toISOString();
      const payload = { diagnosis: note, status: 'reviewed', updated_at: savedAt };
      if (!scan.appointment_id && visit) payload.appointment_id = visit.id;
      await updateRow('eye_scans', scan.id, payload);

      const wasEdit = hasDiagnosis(scan);
      setScans((prev) => prev.map((s) => (s.id === scan.id ? { ...s, ...payload } : s)));
      closeForm();

      const person = scanPerson(scan, people.patientsById, people.beneficiariesById);
      if (visit && isAppointmentInPast(visit)) {
        setCompletePrompt({ patientName: person.name, appointment: visit });
      } else if (visit) {
        addToast(
          `Diagnosis saved. ${person.name}'s visit on ${formatDay(visit.scheduled_date)} has not started yet, so it stays open.`,
          'success'
        );
      } else {
        addToast(wasEdit ? 'Diagnosis updated. The patient sees the new version.' : 'Diagnosis saved. The patient can now see the report.', 'success');
      }
    } catch (error) {
      console.error('Error saving diagnosis:', error);
      addToast(getFriendlyErrorMessage(error, 'Failed to save the diagnosis. Please try again.'), 'error');
    } finally {
      setSubmitting(false);
    }
  };

  const handleMarkVisitComplete = async () => {
    const appointment = completePrompt?.appointment;
    if (!appointment || markingComplete) return;
    if (!isAppointmentInPast(appointment)) {
      addToast('This visit has not started yet, so it cannot be marked completed.', 'error');
      setCompletePrompt(null);
      return;
    }

    setMarkingComplete(true);
    try {
      const savedAt = new Date().toISOString();
      await updateRow('appointments', appointment.id, {
        status: 'completed',
        completed_at: savedAt,
        updated_at: savedAt,
      });
      setAppointments((prev) => prev.map((a) => (a.id === appointment.id ? { ...a, status: 'completed' } : a)));
      setCompletePrompt(null);
      addToast('Diagnosis saved and the visit was marked completed.', 'success');
    } catch (error) {
      console.error('Error marking appointment as completed:', error);
      addToast(getFriendlyErrorMessage(error, 'Could not mark the visit completed. Please try again.'), 'error');
    } finally {
      setMarkingComplete(false);
    }
  };

  const renderAi = (scan) => (
    <div style={{
      backgroundColor: '#f0f4f8',
      padding: '1rem',
      borderRadius: '8px',
      marginBottom: '1rem'
    }}>
      <strong>AI Analysis Result:</strong>
      <p style={{ marginTop: '0.5rem', marginBottom: 0, whiteSpace: 'pre-wrap' }}>{formatAiAnalysis(scan.ai_analysis)}</p>
      {isNotEyeResult(scan.ai_analysis) ? (
        <p style={{ marginTop: '0.35rem', marginBottom: 0, color: '#636e72', fontSize: '0.9rem' }}>
          Not an eye. Upload a colour fundus photograph of the inside of the eye.
        </p>
      ) : isUncertainResult(scan.ai_analysis) ? (
        <p style={{ marginTop: '0.35rem', marginBottom: 0, color: '#636e72', fontSize: '0.9rem' }}>
          {formatUncertainHelp(scan.ai_analysis)}
        </p>
      ) : formatAiConfidence(scan.ai_analysis) ? (
        <p style={{ marginTop: '0.35rem', marginBottom: 0, color: '#636e72', fontSize: '0.9rem' }}>
          Confidence: {formatAiConfidence(scan.ai_analysis)}
        </p>
      ) : null}
    </div>
  );

  return (
    <div style={{ minHeight: '100vh', backgroundColor: '#f0f4f8', padding: '2rem' }}>
      <div style={{ maxWidth: '1200px', margin: '0 auto' }}>
        <div style={{ textAlign: 'center', marginBottom: '2rem' }}>
          <div style={{
            width: '70px',
            height: '70px',
            backgroundColor: deepSightOrange,
            borderRadius: '50%',
            display: 'flex',
            alignItems: 'center',
            justifyContent: 'center',
            margin: '0 auto 1rem'
          }}>
            <FaFileAlt size={35} color="white" />
          </div>
          <h1 style={{ color: '#2d3436', fontSize: '2rem', marginBottom: '0.5rem' }}>Provide Diagnosis</h1>
          <p style={{ color: '#636e72' }}>
            {loading
              ? 'Loading your scans…'
              : waitingCount > 0
                ? `${waitingCount} scan${waitingCount === 1 ? '' : 's'} still need your diagnosis`
                : notEyeCount > 0
                  ? `${notEyeCount} picture${notEyeCount === 1 ? '' : 's'} marked not an eye. Discard or keep ${notEyeCount === 1 ? 'it' : 'them'} before diagnosing.`
                  : scans.length
                    ? 'All saved scans have a diagnosis'
                    : 'No scans yet'}
          </p>
        </div>

        {loading ? (
          <div style={{ textAlign: 'center', padding: '3rem' }}>
            <p>Loading scans...</p>
          </div>
        ) : loadError ? (
          <div style={{ backgroundColor: 'white', borderRadius: '16px', padding: '2rem', textAlign: 'center', boxShadow: '0 2px 10px rgba(0,0,0,0.08)' }}>
            <p style={{ color: '#b45309', marginTop: 0 }}>{loadError}</p>
            <button
              type="button"
              onClick={() => fetchScans()}
              style={{ padding: '8px 18px', backgroundColor: deepSightBlue, color: 'white', border: 'none', borderRadius: '8px', cursor: 'pointer' }}
            >
              Try again
            </button>
          </div>
        ) : scans.length === 0 ? (
          <div style={{
            backgroundColor: 'white',
            borderRadius: '16px',
            padding: '3rem',
            textAlign: 'center',
            boxShadow: '0 2px 10px rgba(0,0,0,0.08)'
          }}>
            <FaStethoscope size={48} color="#ccc" />
            <h3 style={{ color: '#636e72', marginTop: '1rem' }}>No Scans Available for Diagnosis</h3>
            <p style={{ color: '#999' }}>Upload an eye scan for a patient visit first.</p>
            <button
              type="button"
              onClick={() => navigate('/ophthalmologist/upload-scan')}
              style={{ marginTop: '0.5rem', padding: '8px 18px', backgroundColor: deepSightBlue, color: 'white', border: 'none', borderRadius: '8px', cursor: 'pointer' }}
            >
              Upload Eye Scan
            </button>
          </div>
        ) : (
          <div style={{ display: 'grid', gap: '1rem' }}>
            {scans.map((scan) => {
              const person = scanPerson(scan, people.patientsById, people.beneficiariesById);
              const editing = selectedScanId === scan.id;
              const diagnosed = hasDiagnosis(scan);
              const medicalRow = medicalRowForScan(scan);
              return (
                <div
                  key={scan.id}
                  id={`diagnosis-scan-${scan.id}`}
                  style={{
                    backgroundColor: 'white',
                    borderRadius: '16px',
                    padding: '1.5rem',
                    boxShadow: editing ? '0 0 0 2px rgba(39,174,96,0.35), 0 2px 10px rgba(0,0,0,0.08)' : '0 2px 10px rgba(0,0,0,0.08)'
                  }}
                >
                  <div style={{ display: 'flex', alignItems: 'flex-start', flexWrap: 'wrap', gap: '1.25rem' }}>
                    <ScanImage url={imageUrls[scan.id]} size={editing ? 220 : 120} alt={`Eye scan for ${person.name}`} />
                    <div style={{ flex: 1, minWidth: 260 }}>
                      <div style={{ display: 'flex', alignItems: 'center', gap: '0.5rem', marginBottom: '0.5rem', flexWrap: 'wrap' }}>
                        <FaUser color={deepSightBlue} />
                        <strong>{person.name}</strong>
                        {person.isBeneficiary && (
                          <span style={{ backgroundColor: '#e8f4f8', color: deepSightBlue, padding: '2px 8px', borderRadius: '20px', fontSize: '0.7rem', fontWeight: 600 }}>
                            Beneficiary{person.relation ? ` · ${person.relation}` : ''} · booked by {person.bookedBy}
                          </span>
                        )}
                      </div>
                      <div style={{ display: 'flex', alignItems: 'center', gap: '0.5rem', marginBottom: '0.25rem' }}>
                        <FaMicroscope color={deepSightBlue} />
                        <span>{scan.scan_type || 'Eye scan'}</span>
                      </div>
                      <div style={{ display: 'flex', alignItems: 'center', gap: '0.5rem', marginBottom: '1rem' }}>
                        <FaCalendarAlt color={deepSightBlue} />
                        <span style={{ fontSize: '0.85rem', color: '#666' }}>{formatDay(scan.scan_date || scan.created_at)}</span>
                      </div>

                      <div style={{ marginBottom: '0.75rem' }}>
                        <span style={{
                          backgroundColor: diagnosed ? deepSightGreen : hasAiResult(scan.ai_analysis) ? deepSightOrange : '#94a3b8',
                          color: 'white',
                          padding: '4px 12px',
                          borderRadius: '20px',
                          fontSize: '0.75rem',
                          fontWeight: 600,
                        }}>
                          {diagnosed
                            ? 'Doctor diagnosis saved'
                            : isHiddenNotEyeScan(scan)
                              ? 'Not an eye — patient cannot see this'
                              : hasAiResult(scan.ai_analysis)
                                ? 'AI done — awaiting your diagnosis'
                                : 'No AI result — review the image'}
                        </span>
                      </div>

                      {hasAiResult(scan.ai_analysis) && renderAi(scan)}

                      {scan.notes ? (
                        <p style={{ color: '#475569', fontSize: '0.88rem', marginTop: 0 }}><strong>Scan notes:</strong> {scan.notes}</p>
                      ) : null}

                      {diagnosed && !editing && (
                        <div style={{
                          backgroundColor: '#d4edda',
                          padding: '1rem',
                          borderRadius: '8px'
                        }}>
                          <strong style={{ color: deepSightGreen }}>Diagnosis Provided:</strong>
                          <p style={{ marginTop: '0.5rem', marginBottom: '0.5rem', whiteSpace: 'pre-wrap' }}>{scan.diagnosis}</p>
                          <button
                            type="button"
                            onClick={() => openForm(scan)}
                            style={{
                              padding: '6px 12px',
                              backgroundColor: 'white',
                              color: deepSightGreen,
                              border: `1px solid ${deepSightGreen}`,
                              borderRadius: '8px',
                              cursor: 'pointer',
                              display: 'inline-flex',
                              alignItems: 'center',
                              gap: '0.35rem',
                              fontSize: '0.85rem',
                            }}
                          >
                            <FaPen size={11} /> Edit diagnosis
                          </button>
                        </div>
                      )}

                      <ScanMistakeActions
                        scan={scan}
                        onDiscarded={(id) => {
                          setScans((prev) => prev.filter((s) => s.id !== id));
                          if (selectedScanId === id) closeForm();
                        }}
                        onKept={(kept) => setScans((prev) => prev.map((s) => (s.id === kept.id ? { ...s, ...kept } : s)))}
                      />

                      {editing ? (
                        <div style={{ marginTop: '1rem' }}>
                          <div style={{ marginBottom: '1rem' }}>
                            <PatientBackground
                              medical={medicalSummary(medicalRow)}
                              logs={logsForScan(scan)}
                              unavailable={!medicalRow}
                            />
                          </div>
                          <label htmlFor={`diagnosis-${scan.id}`} style={{ display: 'block', marginBottom: '0.5rem', fontWeight: '600' }}>
                            {diagnosed ? 'Update diagnosis:' : 'Enter Diagnosis:'}
                          </label>
                          <textarea
                            id={`diagnosis-${scan.id}`}
                            value={diagnosis}
                            onChange={(e) => setDiagnosis(e.target.value)}
                            rows="4"
                            placeholder="Enter your diagnosis based on the scan, the AI analysis and the patient's history..."
                            style={{
                              width: '100%',
                              padding: '12px 16px',
                              border: '2px solid #e9ecef',
                              borderRadius: '8px',
                              fontSize: '14px',
                              resize: 'vertical',
                              boxSizing: 'border-box',
                            }}
                          />
                          <div style={{ display: 'flex', gap: '1rem', marginTop: '1rem' }}>
                            <button
                              type="button"
                              onClick={closeForm}
                              disabled={submitting}
                              style={{
                                padding: '8px 16px',
                                backgroundColor: '#ccc',
                                color: '#333',
                                border: 'none',
                                borderRadius: '8px',
                                cursor: 'pointer'
                              }}
                            >
                              Cancel
                            </button>
                            <button
                              type="button"
                              onClick={() => handleSubmitDiagnosis(scan)}
                              disabled={
                                submitting ||
                                !diagnosis.trim() ||
                                (diagnosed && diagnosis.trim() === String(scan.diagnosis || '').trim())
                              }
                              style={{
                                padding: '8px 16px',
                                backgroundColor: deepSightGreen,
                                color: 'white',
                                border: 'none',
                                borderRadius: '8px',
                                cursor:
                                  submitting ||
                                  !diagnosis.trim() ||
                                  (diagnosed && diagnosis.trim() === String(scan.diagnosis || '').trim())
                                    ? 'not-allowed'
                                    : 'pointer',
                                opacity:
                                  submitting ||
                                  !diagnosis.trim() ||
                                  (diagnosed && diagnosis.trim() === String(scan.diagnosis || '').trim())
                                    ? 0.7
                                    : 1,
                              }}
                            >
                              {submitting ? 'Saving...' : diagnosed ? 'Save changes' : 'Save Diagnosis'}
                            </button>
                          </div>
                        </div>
                      ) : (
                        !diagnosed && !isHiddenNotEyeScan(scan) && (
                          <button
                            type="button"
                            onClick={() => openForm(scan)}
                            style={{
                              padding: '8px 16px',
                              backgroundColor: deepSightBlue,
                              color: 'white',
                              border: 'none',
                              borderRadius: '8px',
                              cursor: 'pointer'
                            }}
                          >
                            Provide Diagnosis
                          </button>
                        )
                      )}
                    </div>
                  </div>
                </div>
              );
            })}
          </div>
        )}

        <ConfirmDialog
          open={Boolean(completePrompt)}
          title="Mark this visit complete?"
          cancelLabel="Not now"
          confirmLabel="Yes, mark completed"
          confirmColor={deepSightGreen}
          busy={markingComplete}
          busyLabel="Saving..."
          onCancel={() => {
            setCompletePrompt(null);
            addToast('Diagnosis saved. The visit was left open.', 'success');
          }}
          onConfirm={handleMarkVisitComplete}
        >
          {completePrompt ? (
            <>
              <span style={{ display: 'inline-flex', alignItems: 'center', gap: '6px', color: deepSightGreen, fontWeight: 600 }}>
                <FaCheckCircle /> Diagnosis for {completePrompt.patientName} is saved.
              </span>
              <br />
              Their visit on {formatDay(completePrompt.appointment.scheduled_date)}
              {completePrompt.appointment.time ? ` at ${formatSlot12h(completePrompt.appointment.time)}` : ''} is still open.
              Mark it completed now, or leave it so you can finish it later.
            </>
          ) : null}
        </ConfirmDialog>

        <div style={{ marginTop: '2rem', textAlign: 'center' }}>
          <button
            type="button"
            onClick={() => navigate('/ophthalmologist-dashboard')}
            style={{
              padding: '0.7rem 1.5rem',
              backgroundColor: 'transparent',
              color: deepSightBlue,
              border: `2px solid ${deepSightBlue}`,
              borderRadius: '50px',
              cursor: 'pointer',
              display: 'inline-flex',
              alignItems: 'center',
              gap: '0.5rem'
            }}
          >
            <FaArrowLeft /> Back to Dashboard
          </button>
        </div>
      </div>
    </div>
  );
}
