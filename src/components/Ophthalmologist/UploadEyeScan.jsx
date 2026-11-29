import React, { useCallback, useEffect, useMemo, useState } from 'react';
import { useAuth } from '../../contexts/AuthProvider';
import { supabase } from '../../supabase/client';
import { useNavigate } from 'react-router-dom';
import {
  FaArrowLeft,
  FaMicroscope,
  FaUpload,
  FaUser,
  FaCalendarAlt,
  FaFileImage,
  FaCloudUploadAlt,
  FaCheckCircle,
  FaTimesCircle,
  FaBrain,
  FaExclamationTriangle,
  FaSearch,
} from 'react-icons/fa';
import {
  AI_OFFLINE_MESSAGE,
  checkAiService,
  formatAiAnalysis,
  formatAiConfidence,
  formatClosestGuesses,
  isAiConfigured,
  isNotEyeResult,
  isUncertainResult,
  requestAiAnalysis,
} from '../../utils/aiAnalysis';
import { useToast } from '../common/ToastContainer';
import { getFriendlyErrorMessage } from '../../utils/friendlyMessages';
import { ophthalmologistName } from '../../utils/personNames';
import { formatSlot12h, getAppointmentDateKey, isAppointmentInPast, localDateKey, normalizeSlot } from '../../utils/appointmentTime';
import { EYE_SCAN_BUCKET, getScanImageUrl } from '../../utils/scanImages';
import { formatDay, insertRow, loadPeople, selectWithFallback, visitPerson, accountIdOf } from './doctorData';
import ScanMistakeActions from './ScanMistakeActions';
import { isHiddenNotEyeScan } from '../../utils/scanVisibility';

/** Scan types DeepSight screens with AI (fundus-style colour images only). */
const SCAN_TYPES = [
  { value: 'Fundus Photography', label: 'Fundus Photography' },
  { value: 'Retinal Scan', label: 'Retinal Scan' },
  { value: 'Macular Scan', label: 'Macular Scan (colour fundus)' },
];

const SCANNABLE_STATUSES = ['confirmed', 'scheduled', 'completed'];
const VISIT_COLUMNS = 'id, patient_id, uid, beneficiary_id, patient_name, reason, scheduled_date, time, status';

export default function UploadEyeScan() {
  const { currentUser, profile } = useAuth();
  const navigate = useNavigate();
  const { addToast } = useToast();

  const [visits, setVisits] = useState([]);
  const [visitsLoading, setVisitsLoading] = useState(true);
  const [visitsError, setVisitsError] = useState('');
  const [search, setSearch] = useState('');
  const [selectedVisit, setSelectedVisit] = useState(null);
  const [scanDate, setScanDate] = useState('');
  const [scanType, setScanType] = useState('');
  const [notes, setNotes] = useState('');
  const [scanFile, setScanFile] = useState(null);
  const [scanPreview, setScanPreview] = useState(null);
  const [uploading, setUploading] = useState(false);
  const [doctorName, setDoctorName] = useState('');
  const [aiServiceOnline, setAiServiceOnline] = useState(null);
  const [result, setResult] = useState(null);

  const deepSightBlue = '#2c7da0';
  const deepSightGreen = '#27ae60';
  const deepSightOrange = '#f39c12';

  const today = localDateKey();

  const readiness = useMemo(
    () => ({
      patient: Boolean(selectedVisit),
      scanDate: Boolean(scanDate),
      scanType: Boolean(scanType),
      image: Boolean(scanFile),
    }),
    [selectedVisit, scanDate, scanType, scanFile]
  );

  const allRequiredReady = readiness.patient && readiness.scanDate && readiness.scanType && readiness.image;
  const aiWillRun = aiServiceOnline !== false && isAiConfigured();

  useEffect(() => {
    const loadDoctor = async () => {
      if (!currentUser?.id) return;
      const displayName = String(profile?.display_name || '');
      const profileName = displayName.includes('@') ? '' : ophthalmologistName({ display_name: displayName }, '');
      try {
        const { data } = await supabase
          .from('ophthalmologists')
          .select('first_name, last_name')
          .eq('id', currentUser.id)
          .maybeSingle();
        setDoctorName(ophthalmologistName(data, '') || profileName || 'Ophthalmologist');
      } catch (_) {
        setDoctorName(profileName || 'Ophthalmologist');
      }
    };
    loadDoctor();
  }, [currentUser?.id, profile?.display_name]);

  useEffect(() => {
    let cancelled = false;
    checkAiService().then((online) => {
      if (!cancelled) setAiServiceOnline(online);
    });
    return () => {
      cancelled = true;
    };
  }, []);

  const loadVisits = useCallback(async () => {
    if (!currentUser?.id) return;
    setVisitsLoading(true);
    setVisitsError('');
    try {
      const { data, error } = await selectWithFallback(
        (cols) =>
          supabase
            .from('appointments')
            .select(cols)
            .eq('ophthalmologist_id', currentUser.id)
            .in('status', SCANNABLE_STATUSES),
        VISIT_COLUMNS
      );
      if (error) throw error;
      const rows = data || [];
      const { patientsById, beneficiariesById } = await loadPeople(
        rows.map(accountIdOf),
        rows.map((row) => row.beneficiary_id)
      );
      const todayKey = localDateKey();
      const rank = (visit) => (visit.dayKey === todayKey ? 0 : visit.dayKey < todayKey ? 1 : 2);
      const options = rows
        .filter((row) => accountIdOf(row))
        .map((row) => ({
          id: row.id,
          ...visitPerson(row, patientsById, beneficiariesById),
          scheduled_date: row.scheduled_date,
          dayKey: getAppointmentDateKey(row.scheduled_date),
          time: normalizeSlot(row.time),
          status: String(row.status || '').toLowerCase(),
        }))
        .filter((visit) => visit.dayKey && visit.dayKey <= todayKey)
        .filter((visit) => visit.status === 'completed' || isAppointmentInPast(visit))
        .sort((a, b) => {
          const r = rank(a) - rank(b);
          if (r) return r;
          const byDay = rank(a) === 2 ? a.dayKey.localeCompare(b.dayKey) : b.dayKey.localeCompare(a.dayKey);
          return byDay || a.time.localeCompare(b.time);
        });
      setVisits(options);
      setSelectedVisit((prev) => (prev && options.some((visit) => visit.id === prev.id) ? prev : null));
    } catch (err) {
      console.error('Error loading visits for scan upload:', err);
      setVisits([]);
      setVisitsError(getFriendlyErrorMessage(err, 'Could not load your patient visits. Please try again.'));
    } finally {
      setVisitsLoading(false);
    }
  }, [currentUser?.id]);

  useEffect(() => {
    loadVisits();
  }, [loadVisits]);

  const filteredVisits = useMemo(() => {
    const q = search.trim().toLowerCase();
    if (!q) return visits.filter((visit) => visit.dayKey === today && visit.status !== 'completed');
    return visits.filter((visit) =>
      [visit.name, visit.bookedBy, visit.email].join(' ').toLowerCase().includes(q)
    );
  }, [visits, search, today]);

  const selectVisit = (visit) => {
    setSelectedVisit(visit);
    setScanDate(visit.dayKey && visit.dayKey <= today ? visit.dayKey : today);
  };

  const handleFileChange = (e) => {
    const file = e.target.files?.[0];
    if (!file) return;

    if (!['image/jpeg', 'image/png', 'image/jpg'].includes(file.type)) {
      addToast('Please select a JPEG or PNG image.', 'error');
      e.target.value = '';
      return;
    }
    if (file.size > 10 * 1024 * 1024) {
      addToast('File size must be less than 10MB.', 'error');
      e.target.value = '';
      return;
    }

    setScanFile(file);
    const reader = new FileReader();
    reader.onloadend = () => setScanPreview(reader.result);
    reader.readAsDataURL(file);
  };

  const clearFile = () => {
    setScanFile(null);
    setScanPreview(null);
    const input = document.getElementById('scanFileInput');
    if (input) input.value = '';
  };

  const validateForm = () => {
    if (!selectedVisit) {
      addToast('Choose the patient visit this scan belongs to.', 'error');
      return false;
    }
    if (!scanDate) {
      addToast('Please select the scan date.', 'error');
      return false;
    }
    if (scanDate > today) {
      addToast('The scan date cannot be in the future.', 'error');
      return false;
    }
    if (selectedVisit.dayKey && scanDate < selectedVisit.dayKey) {
      addToast('The scan date cannot be before this visit.', 'error');
      return false;
    }
    if (selectedVisit.status !== 'completed' && !isAppointmentInPast(selectedVisit)) {
      addToast('This visit has not started yet. Upload the scan after the appointment starts.', 'error');
      return false;
    }
    if (!scanType) {
      addToast('Please select the scan type.', 'error');
      return false;
    }
    if (!scanFile) {
      addToast('Please select an eye scan image.', 'error');
      return false;
    }
    return true;
  };

  const handleUpload = async (e) => {
    e.preventDefault();
    if (uploading || !validateForm()) return;

    if (!currentUser?.id) {
      addToast('You must be signed in to upload a scan.', 'error');
      return;
    }

    setUploading(true);
    setResult(null);

    const visit = selectedVisit;
    const timestamp = Date.now();
    const rawExt = (scanFile.name.split('.').pop() || '').toLowerCase().replace(/[^a-z0-9]/g, '');
    const fileExtension = rawExt || (scanFile.type === 'image/png' ? 'png' : 'jpg');
    const safeType = scanType.replace(/[^a-z0-9]+/gi, '_');
    const storagePath = `eye_scans/${visit.accountId}/${timestamp}_${safeType}.${fileExtension}`;
    let uploaded = false;

    try {
      let aiAnalysis = null;
      let aiNote = '';
      let aiFailed = false;
      try {
        aiAnalysis = await requestAiAnalysis(scanFile);
        aiNote = aiAnalysis
          ? 'Preliminary AI screening is ready.'
          : 'The AI service is not set up, so the scan was saved without AI screening.';
        aiFailed = !aiAnalysis;
      } catch (aiErr) {
        aiFailed = true;
        aiNote = `${getFriendlyErrorMessage(aiErr, AI_OFFLINE_MESSAGE)} The scan was saved without AI screening; you can run it later from AI Analysis.`;
      }

      const { error: uploadError } = await supabase.storage
        .from(EYE_SCAN_BUCKET)
        .upload(storagePath, scanFile, {
          cacheControl: '3600',
          upsert: false,
          contentType: scanFile.type || 'image/jpeg',
        });
      if (uploadError) throw uploadError;
      uploaded = true;

      const { data: urlData } = supabase.storage.from(EYE_SCAN_BUCKET).getPublicUrl(storagePath);

      const beneficiaryNote = visit.isBeneficiary
        ? `Scan for beneficiary ${visit.name} (booked by ${visit.bookedBy}).`
        : '';
      const combinedNotes = [beneficiaryNote, notes.trim()].filter(Boolean).join(' ');
      const nowIso = new Date().toISOString();

      const saved = await insertRow('eye_scans', {
        patient_id: visit.accountId,
        patient_name: visit.name,
        patient_email: visit.email || null,
        ophthalmologist_id: currentUser.id,
        ophthalmologist_name: doctorName || 'Ophthalmologist',
        appointment_id: visit.id,
        beneficiary_id: visit.beneficiaryId || null,
        scan_date: scanDate,
        scan_type: scanType,
        notes: combinedNotes || null,
        image_path: storagePath,
        image_url: urlData?.publicUrl || null,
        status: aiAnalysis ? 'analyzed' : 'pending',
        ai_analysis: aiAnalysis,
        diagnosis: null,
        created_at: nowIso,
        updated_at: nowIso,
      });

      const imageUrl = await getScanImageUrl({ image_path: storagePath });

      setResult({
        scanId: saved?.id || null,
        patientName: visit.name,
        aiAnalysis,
        aiNote,
        aiFailed,
        imageUrl: imageUrl || scanPreview,
        imagePath: storagePath,
        status: aiAnalysis ? 'analyzed' : 'pending',
      });
      setNotes('');
      clearFile();
    } catch (err) {
      console.error('Upload eye scan failed:', err);
      if (uploaded) {
        await supabase.storage.from(EYE_SCAN_BUCKET).remove([storagePath]).catch(() => {});
      }
      addToast(getFriendlyErrorMessage(err, 'Failed to upload the scan. Please try again.'), 'error');
    } finally {
      setUploading(false);
    }
  };

  const closeResultModal = () => setResult(null);

  const aiStatusLabel = !isAiConfigured()
    ? 'AI not configured'
    : aiServiceOnline === null
      ? 'Checking AI…'
      : aiServiceOnline
        ? 'AI online'
        : 'AI offline';

  const aiStatusColor =
    aiServiceOnline === null && isAiConfigured() ? '#64748b' : aiServiceOnline ? deepSightGreen : deepSightOrange;

  const aiStatusBg =
    aiServiceOnline === null && isAiConfigured() ? '#f1f5f9' : aiServiceOnline ? '#ecfdf5' : '#fffbeb';

  return (
    <div className="upload-scan-page">
      <style>{`
        .upload-scan-page {
          min-height: 100vh;
          background: linear-gradient(180deg, #eef4f8 0%, #f0f4f8 100%);
          padding: 2rem 1.5rem;
        }
        .upload-scan-shell {
          max-width: 820px;
          margin: 0 auto;
        }
        .upload-scan-form-card {
          background: #fff;
          border: 1px solid #e2e8f0;
          border-radius: 16px;
          padding: 2rem;
          box-shadow: 0 2px 10px rgba(15, 23, 42, 0.06);
        }
        .upload-scan-step {
          margin-bottom: 1.5rem;
        }
        .upload-scan-step-label {
          display: flex;
          align-items: center;
          gap: 0.45rem;
          margin-bottom: 0.5rem;
          font-weight: 600;
          color: #1e293b;
          font-size: 0.95rem;
        }
        .upload-scan-input {
          width: 100%;
          padding: 12px 14px;
          border: 1px solid #dbe2ea;
          border-radius: 10px;
          font-size: 14px;
          box-sizing: border-box;
          outline: none;
          transition: border-color 0.15s ease, box-shadow 0.15s ease, background 0.15s ease;
          background: #fff;
        }
        .upload-scan-input:hover:not(:focus) {
          border-color: #b8c9d9;
          background: #fafbfc;
        }
        .upload-scan-input:focus {
          border-color: #2c7da0;
          box-shadow: 0 0 0 3px rgba(44, 125, 160, 0.12);
        }
        .upload-scan-btn {
          padding: 12px 20px;
          background: #2c7da0;
          color: #fff;
          border: none;
          border-radius: 10px;
          cursor: pointer;
          font-size: 14px;
          font-weight: 600;
          white-space: nowrap;
          transition: background 0.15s ease, transform 0.15s ease, box-shadow 0.15s ease, opacity 0.15s ease;
        }
        .upload-scan-btn:hover:not(:disabled) {
          background: #236680;
          box-shadow: 0 4px 12px rgba(44, 125, 160, 0.28);
          transform: translateY(-1px);
        }
        .upload-scan-btn:active:not(:disabled) {
          transform: translateY(0);
        }
        .upload-scan-btn:disabled {
          opacity: 0.65;
          cursor: not-allowed;
        }
        .upload-scan-btn-secondary {
          background: transparent;
          color: #2c7da0;
          border: 2px solid #2c7da0;
        }
        .upload-scan-btn-secondary:hover:not(:disabled) {
          background: #e8f4f8;
          box-shadow: none;
          transform: translateY(-1px);
        }
        .upload-scan-back-link {
          display: inline-flex;
          align-items: center;
          gap: 0.4rem;
          padding: 0.35rem 0;
          margin-bottom: 1rem;
          background: none;
          border: none;
          color: #2c7da0;
          cursor: pointer;
          font-weight: 600;
          font-size: 0.88rem;
          transition: color 0.15s ease, opacity 0.15s ease;
        }
        .upload-scan-back-link:hover {
          color: #1b4965;
          opacity: 0.9;
        }
        .upload-scan-match-row {
          width: 100%;
          text-align: left;
          padding: 0.75rem 0.9rem;
          border: none;
          border-top: 1px solid #eef2f6;
          background: #fff;
          cursor: pointer;
          transition: background 0.15s ease;
        }
        .upload-scan-match-row:hover {
          background: #f0f9ff;
        }
        .upload-scan-match-row.selected {
          background: #ecfdf5;
        }
        .upload-scan-link-btn {
          margin-top: 0.5rem;
          background: none;
          border: none;
          color: #e74c3c;
          cursor: pointer;
          font-size: 0.85rem;
          padding: 0;
          font-weight: 600;
          transition: opacity 0.15s ease, text-decoration 0.15s ease;
        }
        .upload-scan-link-btn:hover {
          opacity: 0.85;
          text-decoration: underline;
        }
        .upload-scan-dropzone {
          border: 1.5px dashed #cbd5e1;
          border-radius: 12px;
          padding: 1.5rem;
          text-align: center;
          cursor: pointer;
          background: #f8fafc;
          transition: border-color 0.15s ease, background 0.15s ease;
        }
        .upload-scan-dropzone:hover {
          border-color: #2c7da0;
          background: #f4f9fb;
        }
        .upload-scan-dropzone.has-file:hover {
          border-color: #219653;
          background: #f0fdf4;
        }
        .upload-scan-dropzone.has-file {
          border-color: #27ae60;
          background: #f8fdf9;
        }
        .upload-scan-preview {
          max-width: 100%;
          max-height: 220px;
          border-radius: 10px;
          object-fit: contain;
        }
        .upload-scan-checklist {
          display: grid;
          grid-template-columns: 1fr 1fr;
          gap: 0.55rem 0.75rem;
          margin-top: 0.25rem;
        }
        .upload-scan-check-item {
          display: inline-flex;
          align-items: center;
          gap: 0.4rem;
          font-size: 0.84rem;
          color: #475569;
        }
        .upload-scan-footer {
          margin-top: 1.25rem;
          padding: 1rem;
          border-radius: 12px;
          background: #f8fafc;
          border: 1px solid #e2e8f0;
        }
        .upload-scan-submit-btn {
          width: 100%;
          margin-top: 1rem;
          padding: 14px 16px;
          border-radius: 12px;
          font-size: 0.95rem;
          display: flex;
          align-items: center;
          justify-content: center;
          gap: 0.5rem;
        }
        .upload-scan-submit-btn:not(:disabled) {
          background: #2c7da0;
        }
        .upload-scan-submit-btn:disabled {
          background: #b0bec5 !important;
          color: #f8fafc !important;
          cursor: not-allowed;
          box-shadow: none !important;
          transform: none !important;
          opacity: 1;
        }
        @media (max-width: 520px) {
          .upload-scan-checklist {
            grid-template-columns: 1fr;
          }
        }
      `}</style>

      <div className="upload-scan-shell">
        <button
          type="button"
          className="upload-scan-back-link"
          onClick={() => navigate('/ophthalmologist-dashboard')}
        >
          <FaArrowLeft /> Back to dashboard
        </button>

        <div style={{ textAlign: 'center', marginBottom: '1.5rem' }}>
          <div
            style={{
              width: 70,
              height: 70,
              backgroundColor: deepSightBlue,
              borderRadius: '50%',
              display: 'flex',
              alignItems: 'center',
              justifyContent: 'center',
              margin: '0 auto 1rem',
              boxShadow: '0 4px 14px rgba(44, 125, 160, 0.25)',
            }}
          >
            <FaMicroscope size={34} color="#fff" />
          </div>
          <h1 style={{ color: '#1e293b', fontSize: '1.85rem', marginBottom: '0.75rem', fontWeight: 700 }}>
            Upload Eye Scan
          </h1>
          <p style={{ maxWidth: 520, margin: '0 auto 0.85rem', color: '#64748b', fontSize: '0.9rem', lineHeight: 1.45 }}>
            The scan is saved to the patient&apos;s record and screened by the AI. The patient sees it on My Eye Scans,
            and gets a report once you save your diagnosis.
          </p>
          <div
            style={{
              display: 'inline-flex',
              alignItems: 'center',
              gap: '0.4rem',
              padding: '0.4rem 0.75rem',
              borderRadius: 999,
              backgroundColor: aiStatusBg,
              border: `1px solid ${aiStatusColor}33`,
              color: '#334155',
              fontSize: '0.78rem',
              fontWeight: 600,
            }}
          >
            <span
              style={{
                width: 7,
                height: 7,
                borderRadius: '50%',
                backgroundColor: aiStatusColor,
                display: 'inline-block',
              }}
            />
            <FaBrain color={aiStatusColor} size={12} />
            {aiStatusLabel}
          </div>
        </div>

        <form onSubmit={handleUpload} className="upload-scan-form-card">
          <div className="upload-scan-step">
            <label className="upload-scan-step-label" htmlFor="visitSearch">
              <FaUser color={deepSightBlue} />
              1. Choose the patient visit *
            </label>
            <div style={{ position: 'relative' }}>
              <FaSearch style={{ position: 'absolute', left: 14, top: 15, color: '#94a3b8' }} size={13} />
              <input
                id="visitSearch"
                type="text"
                className="upload-scan-input"
                value={search}
                onChange={(e) => setSearch(e.target.value)}
                placeholder="Search by patient, beneficiary or email"
                autoComplete="off"
                style={{ paddingLeft: 36 }}
              />
            </div>
            <small style={{ display: 'block', marginTop: '0.4rem', color: '#64748b', fontSize: '0.82rem' }}>
              Today&apos;s visits that have started are listed. To scan a completed or earlier visit, search for the patient by name or email.
            </small>

            <div
              style={{
                marginTop: '0.75rem',
                border: '1px solid #e2e8f0',
                borderRadius: 10,
                overflow: 'hidden',
                maxHeight: 280,
                overflowY: 'auto',
              }}
            >
              {visitsLoading ? (
                <p style={{ margin: 0, padding: '0.9rem', color: '#64748b', fontSize: '0.88rem' }}>Loading your visits…</p>
              ) : visitsError ? (
                <div style={{ padding: '0.9rem', color: '#b45309', fontSize: '0.88rem' }}>
                  {visitsError}{' '}
                  <button type="button" className="upload-scan-link-btn" style={{ color: deepSightBlue }} onClick={loadVisits}>
                    Try again
                  </button>
                </div>
              ) : visits.length === 0 ? (
                <div style={{ padding: '0.9rem', color: '#64748b', fontSize: '0.88rem' }}>
                  No visit is ready for a scan yet. Confirm a booking, then upload when that visit day has arrived.{' '}
                  <button
                    type="button"
                    className="upload-scan-link-btn"
                    style={{ color: deepSightBlue }}
                    onClick={() => navigate('/ophthalmologist/appointments')}
                  >
                    Open appointments
                  </button>
                </div>
              ) : filteredVisits.length === 0 ? (
                <p style={{ margin: 0, padding: '0.9rem', color: '#64748b', fontSize: '0.88rem' }}>
                  {search.trim()
                    ? `No visit matches “${search.trim()}”.`
                    : 'No visit is in progress today. To scan a completed or earlier visit, search for the patient above.'}
                </p>
              ) : (
                filteredVisits.map((visit) => (
                  <button
                    key={visit.id}
                    type="button"
                    className={`upload-scan-match-row${selectedVisit?.id === visit.id ? ' selected' : ''}`}
                    onClick={() => selectVisit(visit)}
                  >
                    <div style={{ display: 'flex', justifyContent: 'space-between', gap: '0.75rem', flexWrap: 'wrap' }}>
                      <span style={{ fontWeight: 600, color: '#1e293b' }}>
                        {selectedVisit?.id === visit.id ? <FaCheckCircle color={deepSightGreen} style={{ marginRight: 6 }} /> : null}
                        {visit.name}
                      </span>
                      <span style={{ fontSize: '0.82rem', color: '#475569' }}>
                        {visit.dayKey === today ? 'Today' : formatDay(visit.dayKey)}
                        {visit.time ? ` · ${formatSlot12h(visit.time)}` : ''}
                        {visit.status === 'completed' ? ' · completed' : ''}
                      </span>
                    </div>
                    <div style={{ fontSize: '0.82rem', color: '#64748b', marginTop: '0.15rem' }}>
                      {visit.isBeneficiary
                        ? `Beneficiary${visit.relation ? ` · ${visit.relation}` : ''} · booked by ${visit.bookedBy}`
                        : visit.email || 'Registered patient'}
                    </div>
                  </button>
                ))
              )}
            </div>
          </div>

          {selectedVisit && (
            <div
              style={{
                backgroundColor: '#ecfdf5',
                padding: '1rem',
                borderRadius: 10,
                marginBottom: '1.5rem',
                borderLeft: `4px solid ${deepSightGreen}`,
              }}
            >
              <div style={{ color: '#1e293b', fontWeight: 600 }}>{selectedVisit.name}</div>
              <small style={{ color: '#64748b' }}>
                {selectedVisit.isBeneficiary
                  ? `Beneficiary. The scan is saved on ${selectedVisit.bookedBy}'s account so they can open it.`
                  : selectedVisit.email || 'Registered patient'}
                {' · '}Visit {formatDay(selectedVisit.dayKey)}
              </small>
            </div>
          )}

          <div className="upload-scan-step">
            <label className="upload-scan-step-label" htmlFor="scanDate">
              <FaCalendarAlt color={deepSightBlue} />
              2. Scan date *
            </label>
            <input
              id="scanDate"
              type="date"
              className="upload-scan-input"
              value={scanDate}
              min={selectedVisit?.dayKey || undefined}
              max={today}
              onChange={(e) => setScanDate(e.target.value)}
            />
          </div>

          <div className="upload-scan-step">
            <label className="upload-scan-step-label" htmlFor="scanType">
              <FaMicroscope color={deepSightBlue} />
              3. Scan type *
            </label>
            <select
              id="scanType"
              className="upload-scan-input"
              value={scanType}
              onChange={(e) => setScanType(e.target.value)}
            >
              <option value="">Select scan type</option>
              {SCAN_TYPES.map((type) => (
                <option key={type.value} value={type.value}>
                  {type.label}
                </option>
              ))}
            </select>
          </div>

          <div className="upload-scan-step">
            <label className="upload-scan-step-label">
              <FaFileImage color={deepSightBlue} />
              4. Eye scan image *
            </label>
            <div
              className={`upload-scan-dropzone${scanFile ? ' has-file' : ''}`}
              onClick={() => document.getElementById('scanFileInput')?.click()}
              role="button"
              tabIndex={0}
              onKeyDown={(e) => {
                if (e.key === 'Enter' || e.key === ' ') {
                  e.preventDefault();
                  document.getElementById('scanFileInput')?.click();
                }
              }}
            >
              <input
                id="scanFileInput"
                type="file"
                accept="image/jpeg,image/png,image/jpg"
                onChange={handleFileChange}
                style={{ display: 'none' }}
              />
              {scanPreview ? (
                <div>
                  <img src={scanPreview} alt="Scan preview" className="upload-scan-preview" />
                  <p style={{ marginTop: '0.6rem', color: '#475569', marginBottom: 0, fontSize: '0.88rem' }}>
                    <FaCheckCircle color={deepSightGreen} style={{ marginRight: 6 }} />
                    {scanFile?.name}
                  </p>
                </div>
              ) : (
                <div>
                  <FaCloudUploadAlt size={44} color={deepSightBlue} style={{ marginBottom: '0.5rem' }} />
                  <p style={{ color: '#475569', margin: '0 0 0.25rem', fontWeight: 600 }}>Upload image</p>
                  <small style={{ color: '#94a3b8' }}>JPEG or PNG · max 10MB</small>
                </div>
              )}
            </div>
            {scanFile && (
              <button type="button" className="upload-scan-link-btn" onClick={clearFile}>
                Remove image
              </button>
            )}
          </div>

          <div className="upload-scan-step">
            <label className="upload-scan-step-label" htmlFor="clinicalNotes">
              5. Clinical notes (optional)
            </label>
            <textarea
              id="clinicalNotes"
              className="upload-scan-input"
              value={notes}
              onChange={(e) => setNotes(e.target.value)}
              rows={3}
              placeholder="Eye, findings, anything the diagnosis should consider…"
              style={{ resize: 'vertical' }}
            />
          </div>

          <div className="upload-scan-footer">
            <div style={{ fontWeight: 700, color: '#1e293b', fontSize: '0.88rem', marginBottom: '0.65rem' }}>
              Ready to upload
            </div>
            <div className="upload-scan-checklist">
              {[
                ['Patient visit', readiness.patient],
                ['Scan date', readiness.scanDate],
                ['Scan type', readiness.scanType],
                ['Image', readiness.image],
              ].map(([label, ok]) => (
                <span key={label} className="upload-scan-check-item">
                  {ok ? <FaCheckCircle color={deepSightGreen} /> : <FaTimesCircle color="#cbd5e1" />}
                  {label}
                </span>
              ))}
            </div>
            <div
              style={{
                marginTop: '0.75rem',
                paddingTop: '0.75rem',
                borderTop: '1px solid #e2e8f0',
                display: 'inline-flex',
                alignItems: 'center',
                gap: '0.4rem',
                fontSize: '0.84rem',
                color: aiWillRun ? deepSightBlue : deepSightOrange,
                fontWeight: 600,
              }}
            >
              <FaBrain />
              {aiWillRun
                ? 'AI screening will run on upload'
                : 'AI is offline. The scan will be saved and you can run the AI later.'}
            </div>

            <button
              type="submit"
              disabled={uploading || !allRequiredReady}
              className="upload-scan-btn upload-scan-submit-btn"
            >
              <FaUpload />
              {uploading
                ? aiWillRun
                  ? 'Analysing and uploading…'
                  : 'Uploading…'
                : aiWillRun
                  ? 'Upload and run AI screening'
                  : 'Upload eye scan'}
            </button>
          </div>
        </form>

        <div style={{ marginTop: '1.75rem', textAlign: 'center' }}>
          <button
            type="button"
            onClick={() => navigate('/ophthalmologist-dashboard')}
            className="upload-scan-btn upload-scan-btn-secondary"
            style={{
              padding: '0.7rem 1.4rem',
              borderRadius: 50,
              display: 'inline-flex',
              alignItems: 'center',
              gap: '0.45rem',
            }}
          >
            <FaArrowLeft /> Back to dashboard
          </button>
        </div>
      </div>

      {result && (
        <div
          role="dialog"
          aria-modal="true"
          aria-labelledby="upload-result-title"
          onClick={closeResultModal}
          style={{
            position: 'fixed',
            inset: 0,
            backgroundColor: 'rgba(15, 23, 42, 0.45)',
            display: 'flex',
            alignItems: 'center',
            justifyContent: 'center',
            padding: '1.25rem',
            zIndex: 1000,
          }}
        >
          <div
            onClick={(e) => e.stopPropagation()}
            style={{
              width: '100%',
              maxWidth: '480px',
              maxHeight: '92vh',
              overflowY: 'auto',
              backgroundColor: '#fff',
              borderRadius: '16px',
              boxShadow: '0 18px 50px rgba(0,0,0,0.18)',
              padding: '1.5rem',
            }}
          >
            <div
              style={{
                width: 52,
                height: 52,
                borderRadius: '50%',
                backgroundColor:
                  isHiddenNotEyeScan({ ai_analysis: result.aiAnalysis, status: result.status }) || result.aiFailed
                    ? '#fff7ed'
                    : '#e8f8f0',
                color:
                  isHiddenNotEyeScan({ ai_analysis: result.aiAnalysis, status: result.status }) || result.aiFailed
                    ? deepSightOrange
                    : deepSightGreen,
                display: 'flex',
                alignItems: 'center',
                justifyContent: 'center',
                margin: '0 auto 1rem',
                fontSize: '1.35rem',
              }}
            >
              {isHiddenNotEyeScan({ ai_analysis: result.aiAnalysis, status: result.status }) || result.aiFailed
                ? <FaExclamationTriangle />
                : <FaCheckCircle />}
            </div>
            <h2
              id="upload-result-title"
              style={{ margin: '0 0 0.5rem', textAlign: 'center', color: '#2d3436', fontSize: '1.2rem' }}
            >
              {isHiddenNotEyeScan({ ai_analysis: result.aiAnalysis, status: result.status })
                ? `Picture saved for you — ${result.patientName} cannot see it yet`
                : `Scan saved for ${result.patientName}`}
            </h2>
            <p style={{ margin: '0 0 1rem', textAlign: 'center', color: '#555', fontSize: '0.92rem', lineHeight: 1.45 }}>
              {isHiddenNotEyeScan({ ai_analysis: result.aiAnalysis, status: result.status })
                ? 'The AI marked this as not an eye. Discard it, or keep it if you can see that it is a real eye photograph.'
                : result.aiNote}
            </p>

            {result.imageUrl ? (
              <div style={{ textAlign: 'center', marginBottom: '1rem' }}>
                <img
                  src={result.imageUrl}
                  alt="Saved eye scan"
                  style={{ maxWidth: '100%', maxHeight: 180, borderRadius: 10, objectFit: 'contain' }}
                />
              </div>
            ) : null}

            {result.aiAnalysis ? (
              <div
                style={{
                  backgroundColor: '#f0f7fb',
                  border: `1px solid ${deepSightBlue}33`,
                  borderRadius: '12px',
                  padding: '1.25rem 1rem',
                  marginBottom: '1.1rem',
                  textAlign: 'center',
                  color: '#2d3436',
                }}
              >
                <div
                  style={{
                    fontSize: '0.8rem',
                    fontWeight: 600,
                    color: deepSightBlue,
                    marginBottom: '0.35rem',
                    letterSpacing: '0.02em',
                    textTransform: 'uppercase',
                  }}
                >
                  {isNotEyeResult(result.aiAnalysis)
                    ? 'Cannot screen this picture'
                    : isUncertainResult(result.aiAnalysis)
                      ? 'Not a firm result'
                      : 'AI suggestion'}
                </div>
                <div style={{ fontSize: '1.45rem', fontWeight: 700, color: '#1e293b' }}>
                  {formatAiAnalysis(result.aiAnalysis)}
                </div>
                {isNotEyeResult(result.aiAnalysis) ? (
                  <div style={{ marginTop: '0.55rem', color: '#475569', fontSize: '0.92rem', lineHeight: 1.45 }}>
                    This does not look like a photo of the inside of the eye. Upload a colour fundus photograph.
                  </div>
                ) : isUncertainResult(result.aiAnalysis) ? (
                  <div style={{ marginTop: '0.55rem', color: '#475569', fontSize: '0.92rem', lineHeight: 1.45 }}>
                    No single disease was clear enough to suggest. Check these first:
                    {formatClosestGuesses(result.aiAnalysis).map((guess) => (
                      <div key={guess.label} style={{ fontWeight: 600, color: '#1e293b', marginTop: '0.2rem' }}>
                        {guess.label} · {guess.percent}%
                      </div>
                    ))}
                  </div>
                ) : formatAiConfidence(result.aiAnalysis) ? (
                  <div style={{ marginTop: '0.35rem', color: '#475569', fontWeight: 600 }}>
                    Confidence: {formatAiConfidence(result.aiAnalysis)}
                  </div>
                ) : null}
              </div>
            ) : null}

            <div style={{ display: 'flex', flexDirection: 'column', gap: '0.55rem' }}>
              {result.scanId && (
                <ScanMistakeActions
                  scan={{
                    id: result.scanId,
                    ai_analysis: result.aiAnalysis,
                    diagnosis: null,
                    status: result.status,
                    image_path: result.imagePath,
                  }}
                  onDiscarded={() => closeResultModal()}
                  onKept={(kept) => setResult((prev) => ({
                    ...prev,
                    aiAnalysis: kept.ai_analysis,
                    status: kept.status,
                  }))}
                />
              )}
              {!isHiddenNotEyeScan({ ai_analysis: result.aiAnalysis, status: result.status }) && (
                <button
                  type="button"
                  onClick={() =>
                    navigate(result.scanId ? `/ophthalmologist/diagnose?scan=${result.scanId}` : '/ophthalmologist/diagnose')
                  }
                  className="upload-scan-btn"
                  style={{ width: '100%', backgroundColor: deepSightGreen }}
                >
                  Provide Diagnosis
                </button>
              )}
              <button
                type="button"
                onClick={() =>
                  navigate(result.scanId ? `/ophthalmologist/ai-analysis?scan=${result.scanId}` : '/ophthalmologist/ai-analysis')
                }
                className="upload-scan-btn"
                style={{ width: '100%' }}
              >
                Open AI Analysis
              </button>
              <button
                type="button"
                onClick={closeResultModal}
                className="upload-scan-btn upload-scan-btn-secondary"
                style={{ width: '100%' }}
              >
                Upload another scan for {result.patientName}
              </button>
            </div>
          </div>
        </div>
      )}
    </div>
  );
}
