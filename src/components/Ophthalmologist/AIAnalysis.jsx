import React, { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import { useAuth } from '../../contexts/AuthProvider';
import { supabase } from '../../supabase/client';
import { useNavigate, useSearchParams } from 'react-router-dom';
import { FaArrowLeft, FaBrain, FaMicroscope, FaUser, FaCalendarAlt, FaSpinner, FaRedo } from 'react-icons/fa';
import {
  AI_OFFLINE_MESSAGE,
  asAiObject,
  formatAiAnalysis,
  formatAiConfidence,
  formatUncertainHelp,
  hasAiResult,
  isAiConfigured,
  isNotEyeResult,
  isUncertainResult,
  requestAiAnalysisFromUrl,
} from '../../utils/aiAnalysis';
import { getScanImageUrl, getScanImageUrls } from '../../utils/scanImages';
import { getFriendlyErrorMessage } from '../../utils/friendlyMessages';
import { isVisitReadyForClinicalWork } from '../../utils/appointmentTime';
import { useToast } from '../common/ToastContainer';
import ScanImage from './ScanImage';
import { SCAN_COLUMNS, formatDay, loadPeople, scanPerson, selectWithFallback, updateRow } from './doctorData';
import ScanMistakeActions from './ScanMistakeActions';
import {
  hasScanDiagnosis,
  isDiscardedScan,
  isHiddenNotEyeScan,
  needsDoctorDiagnosis,
} from '../../utils/scanVisibility';

const FILTERS = [
  { key: 'all', label: 'All scans' },
  { key: 'needs', label: 'Needs diagnosis' },
  { key: 'not_eye', label: 'Not an eye' },
  { key: 'no_ai', label: 'AI not run' },
  { key: 'done', label: 'Diagnosed' },
];

const hasDiagnosis = (scan) => hasScanDiagnosis(scan);

export default function AIAnalysis() {
  const { currentUser } = useAuth();
  const navigate = useNavigate();
  const { addToast } = useToast();
  const [searchParams] = useSearchParams();
  const focusScanId = searchParams.get('scan');

  const [scans, setScans] = useState([]);
  const [people, setPeople] = useState({ patientsById: {}, beneficiariesById: {} });
  const [imageUrls, setImageUrls] = useState({});
  const [loading, setLoading] = useState(true);
  const [loadError, setLoadError] = useState('');
  const [selectedScanId, setSelectedScanId] = useState(focusScanId);
  const [filter, setFilter] = useState('all');
  const [runningId, setRunningId] = useState(null);
  const urlCacheRef = useRef({});
  const scrolledRef = useRef(false);

  const deepSightBlue = '#2c7da0';
  const deepSightPurple = '#8e44ad';
  const deepSightGreen = '#27ae60';
  const deepSightOrange = '#f39c12';

  const fetchScans = useCallback(async ({ quiet = false } = {}) => {
    if (!currentUser?.id) return;
    if (!quiet) setLoading(true);
    setLoadError('');
    try {
      const { data, error } = await selectWithFallback(
        (cols) =>
          supabase
            .from('eye_scans')
            .select(cols)
            .eq('ophthalmologist_id', currentUser.id)
            .order('created_at', { ascending: false }),
        SCAN_COLUMNS
      );
      if (error) throw error;
      const rows = (data || []).filter((s) => !isDiscardedScan(s));
      setScans(rows);
      setPeople(await loadPeople(rows.map((s) => s.patient_id), rows.map((s) => s.beneficiary_id)));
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
      .channel(`doctor_ai_scans_${currentUser.id}`)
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
    if (!focusScanId || loading || scrolledRef.current) return;
    const el = document.getElementById(`ai-scan-${focusScanId}`);
    if (el) {
      scrolledRef.current = true;
      el.scrollIntoView({ behavior: 'smooth', block: 'center' });
    }
  }, [focusScanId, loading, scans]);

  const counts = useMemo(
    () => ({
      all: scans.length,
      needs: scans.filter(needsDoctorDiagnosis).length,
      not_eye: scans.filter(isHiddenNotEyeScan).length,
      no_ai: scans.filter((s) => !hasAiResult(s.ai_analysis)).length,
      done: scans.filter(hasDiagnosis).length,
    }),
    [scans]
  );

  const visibleScans = useMemo(() => {
    if (filter === 'needs') return scans.filter(needsDoctorDiagnosis);
    if (filter === 'not_eye') return scans.filter(isHiddenNotEyeScan);
    if (filter === 'no_ai') return scans.filter((s) => !hasAiResult(s.ai_analysis));
    if (filter === 'done') return scans.filter(hasDiagnosis);
    return scans;
  }, [scans, filter]);

  const runAi = async (scan) => {
    if (runningId) return;
    setRunningId(scan.id);
    try {
      if (scan.appointment_id) {
        const { data: appt } = await supabase
          .from('appointments')
          .select('scheduled_date, time, status')
          .eq('id', scan.appointment_id)
          .maybeSingle();
        if (appt && !isVisitReadyForClinicalWork(appt)) {
          addToast('This visit has not started yet. Run AI after the appointment starts.', 'error');
          return;
        }
      }
      const url = imageUrls[scan.id] || (await getScanImageUrl(scan));
      const ai = await requestAiAnalysisFromUrl(url);
      if (!ai) {
        addToast('The AI service is not set up. Add REACT_APP_AI_API_URL and restart the app.', 'error');
        return;
      }
      const nextStatus = hasDiagnosis(scan) ? scan.status || 'reviewed' : 'analyzed';
      await updateRow('eye_scans', scan.id, {
        ai_analysis: ai,
        status: nextStatus,
        updated_at: new Date().toISOString(),
      });
      setScans((prev) => prev.map((s) => (s.id === scan.id ? { ...s, ai_analysis: ai, status: nextStatus } : s)));
      addToast('AI screening finished.', 'success');
    } catch (err) {
      console.error('Error running AI on stored scan:', err);
      addToast(getFriendlyErrorMessage(err, AI_OFFLINE_MESSAGE), 'error');
    } finally {
      setRunningId(null);
    }
  };

  const statusBadge = (scan) => {
    if (hasDiagnosis(scan)) return { text: 'Diagnosed', color: deepSightGreen };
    if (isHiddenNotEyeScan(scan)) return { text: 'Not an eye', color: '#e74c3c' };
    if (hasAiResult(scan.ai_analysis)) return { text: 'Needs diagnosis', color: deepSightOrange };
    return { text: 'AI not run', color: '#94a3b8' };
  };

  return (
    <div style={{ minHeight: '100vh', backgroundColor: '#f0f4f8', padding: '2rem' }}>
      <style>{`
        @keyframes spin {
          0% { transform: rotate(0deg); }
          100% { transform: rotate(360deg); }
        }
      `}</style>
      <div style={{ maxWidth: '1200px', margin: '0 auto' }}>
        <div style={{ textAlign: 'center', marginBottom: '2rem' }}>
          <div style={{
            width: '70px',
            height: '70px',
            backgroundColor: deepSightPurple,
            borderRadius: '50%',
            display: 'flex',
            alignItems: 'center',
            justifyContent: 'center',
            margin: '0 auto 1rem'
          }}>
            <FaBrain size={35} color="white" />
          </div>
          <h1 style={{ color: '#2d3436', fontSize: '2rem', marginBottom: '0.5rem' }}>AI Analysis Results</h1>
          <p style={{ color: '#636e72' }}>AI screening of the eye scans you uploaded. The AI is a screening aid; your diagnosis is what the patient receives.</p>
        </div>

        {!loading && !loadError && scans.length > 0 && (
          <div style={{ display: 'flex', gap: '0.5rem', flexWrap: 'wrap', justifyContent: 'center', marginBottom: '1.25rem' }}>
            {FILTERS.map((f) => (
              <button
                key={f.key}
                type="button"
                onClick={() => setFilter(f.key)}
                style={{
                  padding: '0.45rem 1rem',
                  borderRadius: '50px',
                  border: `1px solid ${deepSightBlue}`,
                  backgroundColor: filter === f.key ? deepSightBlue : 'white',
                  color: filter === f.key ? 'white' : '#475569',
                  cursor: 'pointer',
                  fontSize: '0.85rem',
                }}
              >
                {f.label} ({counts[f.key]})
              </button>
            ))}
          </div>
        )}

        {loading ? (
          <div style={{ textAlign: 'center', padding: '3rem' }}>
            <FaSpinner size={40} color={deepSightBlue} style={{ animation: 'spin 1s linear infinite' }} />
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
            <FaBrain size={48} color="#ccc" />
            <h3 style={{ color: '#636e72', marginTop: '1rem' }}>No Eye Scans Yet</h3>
            <p style={{ color: '#999' }}>Upload an eye scan for a patient visit to see the AI screening here.</p>
            <button
              type="button"
              onClick={() => navigate('/ophthalmologist/upload-scan')}
              style={{ marginTop: '0.5rem', padding: '8px 18px', backgroundColor: deepSightBlue, color: 'white', border: 'none', borderRadius: '8px', cursor: 'pointer' }}
            >
              Upload Eye Scan
            </button>
          </div>
        ) : visibleScans.length === 0 ? (
          <div style={{ backgroundColor: 'white', borderRadius: '16px', padding: '2rem', textAlign: 'center', color: '#636e72', boxShadow: '0 2px 10px rgba(0,0,0,0.08)' }}>
            No scans in this list.
          </div>
        ) : (
          <div style={{ display: 'grid', gap: '1rem' }}>
            {visibleScans.map((scan) => {
              const person = scanPerson(scan, people.patientsById, people.beneficiariesById);
              const badge = statusBadge(scan);
              const expanded = selectedScanId === scan.id;
              const ai = asAiObject(scan.ai_analysis);
              return (
                <div
                  key={scan.id}
                  id={`ai-scan-${scan.id}`}
                  style={{
                    backgroundColor: 'white',
                    borderRadius: '16px',
                    padding: '1.5rem',
                    boxShadow: expanded ? '0 0 0 2px rgba(142,68,173,0.35), 0 2px 10px rgba(0,0,0,0.08)' : '0 2px 10px rgba(0,0,0,0.08)',
                    cursor: 'pointer',
                    transition: 'all 0.3s ease'
                  }}
                  onClick={() => setSelectedScanId(expanded ? null : scan.id)}
                >
                  <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center', flexWrap: 'wrap', gap: '1rem' }}>
                    <div style={{ display: 'flex', gap: '1rem', alignItems: 'center' }}>
                      <ScanImage url={imageUrls[scan.id]} size={72} alt={`Eye scan for ${person.name}`} />
                      <div>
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
                        <div style={{ display: 'flex', alignItems: 'center', gap: '0.5rem' }}>
                          <FaCalendarAlt color={deepSightBlue} />
                          <span style={{ fontSize: '0.85rem', color: '#666' }}>{formatDay(scan.scan_date || scan.created_at)}</span>
                        </div>
                      </div>
                    </div>
                    <span style={{
                      backgroundColor: badge.color,
                      color: 'white',
                      padding: '4px 12px',
                      borderRadius: '20px',
                      fontSize: '0.75rem'
                    }}>
                      {badge.text}
                    </span>
                  </div>

                  {expanded && (
                    <div
                      style={{ marginTop: '1rem', paddingTop: '1rem', borderTop: '1px solid #eee', display: 'flex', gap: '1.25rem', flexWrap: 'wrap' }}
                      onClick={(e) => e.stopPropagation()}
                    >
                      <ScanImage url={imageUrls[scan.id]} size={220} alt={`Eye scan for ${person.name}`} />
                      <div style={{ flex: 1, minWidth: 240 }}>
                        {hasAiResult(scan.ai_analysis) ? (
                          <div>
                            <h4 style={{ color: deepSightPurple, marginTop: 0 }}>AI Analysis Result:</h4>
                            <p style={{ backgroundColor: '#f8f9fa', padding: '1rem', borderRadius: '8px', whiteSpace: 'pre-wrap', fontWeight: 600 }}>
                              {formatAiAnalysis(scan.ai_analysis)}
                            </p>
                            {isNotEyeResult(scan.ai_analysis) ? (
                              <p style={{ marginTop: '0.35rem', color: '#475569', fontWeight: 600 }}>
                                Not an eye. Upload a colour fundus photograph of the inside of the eye.
                              </p>
                            ) : isUncertainResult(scan.ai_analysis) ? (
                              <p style={{ marginTop: '0.35rem', color: '#475569', fontWeight: 600 }}>
                                {formatUncertainHelp(scan.ai_analysis)}
                              </p>
                            ) : formatAiConfidence(scan.ai_analysis) ? (
                              <p style={{ marginTop: '0.35rem', color: '#475569', fontWeight: 600 }}>
                                Confidence: {formatAiConfidence(scan.ai_analysis)}
                              </p>
                            ) : null}
                            {ai?.findings ? (
                              <p style={{ color: '#64748b', fontSize: '0.88rem', lineHeight: 1.5 }}>{ai.findings}</p>
                            ) : null}
                            {scan.notes ? (
                              <p style={{ color: '#475569', fontSize: '0.88rem' }}><strong>Your notes:</strong> {scan.notes}</p>
                            ) : null}
                            <small style={{ color: '#999' }}>
                              {hasDiagnosis(scan)
                                ? 'Your diagnosis is saved and the patient can see the report.'
                                : isHiddenNotEyeScan(scan)
                                  ? 'The patient cannot see this. Discard it, or keep it if you can see that it is an eye.'
                                  : 'AI screening is done. The patient gets a report after you save a diagnosis.'}
                            </small>
                          </div>
                        ) : (
                          <div style={{ padding: '0.5rem 0' }}>
                            <p style={{ color: '#475569', marginTop: 0, fontWeight: 600 }}>The AI has not screened this scan yet.</p>
                            <small style={{ color: '#64748b', display: 'block', marginBottom: '0.75rem' }}>
                              {isAiConfigured()
                                ? 'Start the local AI service, then run the screening now.'
                                : 'The AI service is not set up for this app, so you can diagnose from the image directly.'}
                            </small>
                            {isAiConfigured() && (
                              <button
                                type="button"
                                onClick={() => runAi(scan)}
                                disabled={Boolean(runningId)}
                                style={{
                                  padding: '8px 16px',
                                  backgroundColor: deepSightPurple,
                                  color: 'white',
                                  border: 'none',
                                  borderRadius: '8px',
                                  cursor: runningId ? 'not-allowed' : 'pointer',
                                  display: 'inline-flex',
                                  alignItems: 'center',
                                  gap: '0.4rem',
                                  opacity: runningId ? 0.7 : 1,
                                }}
                              >
                                {runningId === scan.id ? <FaSpinner style={{ animation: 'spin 1s linear infinite' }} /> : <FaRedo />}
                                {runningId === scan.id ? 'Running AI…' : 'Run AI now'}
                              </button>
                            )}
                          </div>
                        )}
                        <div style={{ marginTop: '0.85rem' }}>
                          {!isHiddenNotEyeScan(scan) && (
                            <button
                              type="button"
                              onClick={() => navigate(`/ophthalmologist/diagnose?scan=${scan.id}`)}
                              style={{
                                padding: '8px 16px',
                                backgroundColor: deepSightGreen,
                                color: 'white',
                                border: 'none',
                                borderRadius: '8px',
                                cursor: 'pointer',
                              }}
                            >
                              {hasDiagnosis(scan) ? 'View or edit diagnosis' : 'Give diagnosis'}
                            </button>
                          )}
                          <ScanMistakeActions
                            scan={scan}
                            onDiscarded={(id) => {
                              setScans((prev) => prev.filter((s) => s.id !== id));
                              if (selectedScanId === id) setSelectedScanId(null);
                            }}
                            onKept={(kept) => setScans((prev) => prev.map((s) => (s.id === kept.id ? { ...s, ...kept } : s)))}
                          />
                        </div>
                      </div>
                    </div>
                  )}
                </div>
              );
            })}
          </div>
        )}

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
