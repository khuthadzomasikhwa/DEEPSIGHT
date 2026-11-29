import React, { useState, useEffect, useCallback } from 'react';
import { supabase } from '../../supabase/client';
import { useAuth } from '../../contexts/AuthProvider';
import { FaEye, FaFilePdf, FaCalendarAlt, FaUserMd, FaBrain, FaStethoscope, FaUser } from 'react-icons/fa';
import { asAiObject, formatAiAnalysis, formatAiConfidence, isNotEyeResult, isUncertainResult } from '../../utils/aiAnalysis';
import { markPatientNoticesSeen } from '../../utils/patientNotices';
import { doctorTitle } from '../../utils/personNames';
import { isPatientVisibleScan } from '../../utils/scanVisibility';
import { fetchOwnBeneficiaries, isScanReviewed, scanPersonLabel } from './patientData';
import { usePatientScanAlerts } from './usePatientAlerts';

export default function MyReports() {
  const { currentUser } = useAuth();
  const [reports, setReports] = useState([]);
  const [beneficiaries, setBeneficiaries] = useState({});
  const [loading, setLoading] = useState(true);
  const [loadError, setLoadError] = useState('');

  const deepSightBlue = '#2c7da0';
  const deepSightBlueLight = '#e8f4f8';
  const deepSightGreen = '#27ae60';
  const deepSightPurple = '#8e44ad';

  const fetchReports = useCallback(async () => {
    if (!currentUser) return;
    const { data, error } = await supabase
      .from('eye_scans')
      .select('*')
      .eq('patient_id', currentUser.id)
      .not('diagnosis', 'is', null)
      .order('updated_at', { ascending: false });

    if (error) {
      console.error('Error fetching reports:', error);
      setLoadError('We could not load your reports right now. Please refresh the page to try again.');
    } else {
      const confirmed = (data || []).filter((scan) => isScanReviewed(scan) && isPatientVisibleScan(scan));
      setLoadError('');
      setReports(confirmed);
      markPatientNoticesSeen(currentUser.id, 'reports', confirmed.map((scan) => scan.id));
    }
    setLoading(false);
  }, [currentUser]);

  useEffect(() => {
    if (!currentUser) {
      setLoading(false);
      return;
    }
    fetchReports();
    fetchOwnBeneficiaries(currentUser.id).then(setBeneficiaries);
  }, [currentUser, fetchReports]);

  usePatientScanAlerts(currentUser?.id, fetchReports);

  const showAiSummary = (ai) => {
    const parsed = asAiObject(ai);
    return !!parsed && !isNotEyeResult(parsed) && !isUncertainResult(parsed);
  };

  if (loading) {
    return (
      <div style={{ display: 'flex', justifyContent: 'center', alignItems: 'center', height: '60vh', flexDirection: 'column' }}>
        <div style={{ width: '40px', height: '40px', border: `4px solid ${deepSightBlueLight}`, borderTop: `4px solid ${deepSightBlue}`, borderRadius: '50%', animation: 'spin 1s linear infinite' }} />
        <p style={{ marginTop: '1rem', color: '#636e72' }}>Loading your reports...</p>
        <style>{`@keyframes spin { 0% { transform: rotate(0deg); } 100% { transform: rotate(360deg); } }`}</style>
      </div>
    );
  }

  return (
    <div style={{ maxWidth: '1000px', margin: '0 auto', padding: '2rem' }}>
      {/* Header */}
      <div style={{ textAlign: 'center', marginBottom: '2rem' }}>
        <FaEye size={48} color={deepSightBlue} />
        <h1 style={{ color: '#2d3436', marginTop: '0.5rem' }}>My Reports</h1>
        <p style={{ color: '#636e72' }}>The diagnosis your ophthalmologist confirmed after the AI screening</p>
      </div>

      {loadError && (
        <div style={{ marginBottom: '1.5rem', padding: '0.75rem 1rem', backgroundColor: '#f8d7da', color: '#721c24', borderRadius: '10px', textAlign: 'center' }}>
          {loadError}
        </div>
      )}

      {/* Reports List */}
      {reports.length === 0 ? (
        <div style={{ textAlign: 'center', padding: '3rem', backgroundColor: '#f8f9fa', borderRadius: '16px' }}>
          <FaFilePdf size={48} color="#bdc3c7" />
          <h3 style={{ color: '#636e72', marginTop: '1rem' }}>No reports yet</h3>
          <p style={{ color: '#95a5a6' }}>
            A report appears here once your ophthalmologist has reviewed your scan and saved a diagnosis.
          </p>
        </div>
      ) : (
        reports.map((report) => (
          <div
            key={report.id}
            style={{
              backgroundColor: 'white',
              borderRadius: '16px',
              boxShadow: '0 4px 12px rgba(0,0,0,0.08)',
              marginBottom: '1.5rem',
              overflow: 'hidden'
            }}
          >
            {/* Report Header (always visible) */}
            <div
              style={{
                padding: '1.25rem 1.5rem',
                display: 'flex',
                justifyContent: 'space-between',
                alignItems: 'center',
                borderBottom: `1px solid ${deepSightBlueLight}`
              }}
            >
              <div style={{ display: 'flex', alignItems: 'center', gap: '1rem', flexWrap: 'wrap' }}>
                <FaCalendarAlt color={deepSightBlue} />
                <span style={{ fontWeight: '600', color: '#2d3436' }}>
                  {report.updated_at
                    ? new Date(report.updated_at).toLocaleString('en-ZA', { day: 'numeric', month: 'short', year: 'numeric', hour: '2-digit', minute: '2-digit' })
                    : 'Date unknown'}
                </span>
                <span style={{ display: 'flex', alignItems: 'center', gap: '0.25rem', color: '#636e72' }}>
                  <FaUser size={14} /> {scanPersonLabel(report, beneficiaries)}
                </span>
                <span style={{ display: 'flex', alignItems: 'center', gap: '0.25rem', color: '#636e72' }}>
                  <FaUserMd size={14} /> {doctorTitle({ full_name: report.ophthalmologist_name }, 'Your ophthalmologist')}
                </span>
                <span
                  style={{
                    backgroundColor: deepSightGreen,
                    color: 'white',
                    padding: '0.2rem 0.6rem',
                    borderRadius: '20px',
                    fontSize: '0.7rem',
                    fontWeight: '500'
                  }}
                >
                  Confirmed
                </span>
              </div>
            </div>

            <div style={{ padding: '1.5rem' }}>
                <div style={{ backgroundColor: '#f8f9fa', borderRadius: '12px', padding: '1rem', marginBottom: '1rem' }}>
                  <h4 style={{ display: 'flex', alignItems: 'center', gap: '0.5rem', color: deepSightPurple, marginBottom: '1rem' }}>
                    <FaStethoscope /> Ophthalmologist's diagnosis
                  </h4>
                  <p style={{ color: '#2d3436', fontWeight: '600', marginBottom: '0.5rem' }}>{report.diagnosis}</p>
                  <p style={{ color: '#636e72', fontSize: '0.9rem', margin: 0 }}>
                    {report.scan_type || 'Eye scan'}
                    {report.ophthalmologist_name ? ` · ${doctorTitle({ full_name: report.ophthalmologist_name })}` : ''}
                  </p>
                </div>

                {showAiSummary(report.ai_analysis) && (
                  <div style={{ backgroundColor: deepSightBlueLight, borderRadius: '12px', padding: '1rem' }}>
                    <h4 style={{ display: 'flex', alignItems: 'center', gap: '0.5rem', color: deepSightBlue, marginBottom: '1rem' }}>
                      <FaBrain /> AI screening that led to this
                    </h4>
                    <div style={{ display: 'grid', gridTemplateColumns: '1fr 1fr', gap: '1rem' }}>
                      <div>
                        <span style={{ fontSize: '0.8rem', color: '#636e72' }}>Screening result</span>
                        <p style={{ fontWeight: '600', color: '#2d3436' }}>{formatAiAnalysis(report.ai_analysis)}</p>
                      </div>
                      <div>
                        <span style={{ fontSize: '0.8rem', color: '#636e72' }}>Confidence</span>
                        <p style={{ fontWeight: '600', color: '#2d3436' }}>{formatAiConfidence(report.ai_analysis) || '—'}</p>
                      </div>
                    </div>
                    <p style={{ margin: '0.75rem 0 0', color: '#636e72', fontSize: '0.85rem' }}>
                      This is a screening aid. The diagnosis above is the one your ophthalmologist confirmed.
                    </p>
                  </div>
                )}
              </div>
          </div>
        ))
      )}
    </div>
  );
}
