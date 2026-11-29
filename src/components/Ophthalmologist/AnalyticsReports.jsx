import React, { useState, useEffect } from 'react';
import { useAuth } from '../../contexts/AuthProvider';
import { supabase } from '../../supabase/client';
import { useNavigate } from 'react-router-dom';
import { FaArrowLeft, FaChartBar, FaCalendarAlt, FaCheckCircle, FaHourglassHalf, FaTimesCircle, FaMicroscope, FaHospital, FaBan, FaClock, FaBrain, FaExclamationTriangle } from 'react-icons/fa';
import { asAiObject, getConditionLabel, hasAiResult } from '../../utils/aiAnalysis';
import { isDiscardedScan, needsDoctorDiagnosis } from '../../utils/scanVisibility';
import { isAppointmentInPast } from '../../utils/appointmentTime';
import { cancelledBy, isCancelledStatus } from '../../utils/statusLabels';
import { getFriendlyErrorMessage } from '../../utils/friendlyMessages';
import { ACTIVE_VISIT_STATUSES, selectWithFallback } from './doctorData';

const deepSightBlue = '#2c7da0';
const deepSightGreen = '#27ae60';
const deepSightRed = '#e74c3c';
const deepSightOrange = '#f39c12';
const deepSightPurple = '#8e44ad';

const EMPTY_STATS = {
  totalAppointments: 0,
  pendingAppointments: 0,
  upcomingAppointments: 0,
  overdueAppointments: 0,
  awaitingPatient: 0,
  completedAppointments: 0,
  rejectedByYou: 0,
  cancelledByPatient: 0,
  totalScans: 0,
  diagnosedScans: 0,
  awaitingDiagnosis: 0,
  aiNotRun: 0,
  conditions: [],
};

function StatCard({ title, value, icon, color, hint }) {
  return (
    <div style={{
      backgroundColor: 'white',
      borderRadius: '16px',
      padding: '1.5rem',
      textAlign: 'center',
      boxShadow: '0 2px 10px rgba(0,0,0,0.08)'
    }}>
      <div style={{ fontSize: '2rem', color: color, marginBottom: '0.5rem' }}>{icon}</div>
      <h3 style={{ fontSize: '1.5rem', margin: 0, color: '#2d3436' }}>{value}</h3>
      <p style={{ color: '#666', margin: '0.5rem 0 0 0' }}>{title}</p>
      {hint && <p style={{ color: '#999', margin: '0.3rem 0 0 0', fontSize: '0.8rem' }}>{hint}</p>}
    </div>
  );
}

export default function AnalyticsReports() {
  const { currentUser } = useAuth();
  const navigate = useNavigate();
  const userId = currentUser?.id;
  const [stats, setStats] = useState(EMPTY_STATS);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState('');
  const [reloadKey, setReloadKey] = useState(0);

  useEffect(() => {
    if (!userId) return undefined;
    let cancelled = false;

    const fetchAnalytics = async () => {
      setLoading(true);
      setError('');
      try {
        const [apptRes, scanRes] = await Promise.all([
          selectWithFallback(
            (cols) => supabase.from('appointments').select(cols).eq('ophthalmologist_id', userId),
            'id, status, scheduled_date, time, cancelled_by_role'
          ),
          supabase
            .from('eye_scans')
            .select('id, diagnosis, ai_analysis')
            .eq('ophthalmologist_id', userId),
        ]);
        if (apptRes.error) throw apptRes.error;
        if (scanRes.error) throw scanRes.error;
        if (cancelled) return;

        const appointments = apptRes.data || [];
        const scans = (scanRes.data || []).filter((s) => !isDiscardedScan(s));
        const active = appointments.filter((a) => ACTIVE_VISIT_STATUSES.includes(a.status));
        const ended = appointments.filter((a) => isCancelledStatus(a.status));
        const isRejected = (a) =>
          String(a.status).toLowerCase() === 'rejected' || cancelledBy(a) === 'ophthalmologist';
        const diagnosed = scans.filter((s) => String(s.diagnosis || '').trim());
        const undiagnosed = scans.filter((s) => needsDoctorDiagnosis(s));

        const conditionCounts = {};
        scans.forEach((s) => {
          const ai = asAiObject(s.ai_analysis);
          if (!ai?.condition) return;
          const label = getConditionLabel(ai.condition);
          conditionCounts[label] = (conditionCounts[label] || 0) + 1;
        });

        setStats({
          totalAppointments: appointments.length,
          pendingAppointments: appointments.filter((a) => a.status === 'pending').length,
          upcomingAppointments: active.filter((a) => !isAppointmentInPast(a)).length,
          overdueAppointments: active.filter((a) => isAppointmentInPast(a)).length,
          awaitingPatient: appointments.filter((a) => a.status === 'pending_approval').length,
          completedAppointments: appointments.filter((a) => a.status === 'completed').length,
          rejectedByYou: ended.filter(isRejected).length,
          cancelledByPatient: ended.filter((a) => !isRejected(a)).length,
          totalScans: scans.length,
          diagnosedScans: diagnosed.length,
          awaitingDiagnosis: undiagnosed.filter((s) => hasAiResult(s.ai_analysis)).length,
          aiNotRun: undiagnosed.filter((s) => !hasAiResult(s.ai_analysis)).length,
          conditions: Object.entries(conditionCounts).sort((a, b) => b[1] - a[1]),
        });
      } catch (err) {
        if (!cancelled) {
          setStats(EMPTY_STATS);
          setError(getFriendlyErrorMessage(err, 'Could not load your analytics. Please try again.'));
        }
      } finally {
        if (!cancelled) setLoading(false);
      }
    };

    fetchAnalytics();
    return () => {
      cancelled = true;
    };
  }, [userId, reloadKey]);

  return (
    <div style={{ minHeight: '100vh', backgroundColor: '#f0f4f8', padding: '2rem' }}>
      <div style={{ maxWidth: '1200px', margin: '0 auto' }}>
        <div style={{ textAlign: 'center', marginBottom: '2rem' }}>
          <div style={{
            width: '70px',
            height: '70px',
            backgroundColor: deepSightBlue,
            borderRadius: '50%',
            display: 'flex',
            alignItems: 'center',
            justifyContent: 'center',
            margin: '0 auto 1rem'
          }}>
            <FaChartBar size={35} color="white" />
          </div>
          <h1 style={{ color: '#2d3436', fontSize: '2rem', marginBottom: '0.5rem' }}>Analytics & Reports</h1>
          <p style={{ color: '#636e72' }}>View your practice analytics and performance metrics</p>
        </div>

        {loading ? (
          <div style={{ textAlign: 'center', padding: '3rem' }}>
            <p>Loading analytics...</p>
          </div>
        ) : error ? (
          <div style={{
            backgroundColor: 'white',
            borderRadius: '16px',
            padding: '2rem',
            textAlign: 'center',
            boxShadow: '0 2px 10px rgba(0,0,0,0.08)'
          }}>
            <FaExclamationTriangle size={32} color={deepSightRed} />
            <p style={{ color: '#c0392b' }}>{error}</p>
            <button
              type="button"
              onClick={() => setReloadKey((k) => k + 1)}
              style={{
                padding: '0.6rem 1.4rem',
                backgroundColor: deepSightBlue,
                color: 'white',
                border: 'none',
                borderRadius: '50px',
                cursor: 'pointer',
                fontWeight: 600,
              }}
            >
              Try again
            </button>
          </div>
        ) : (
          <>
            <div style={{ marginBottom: '2rem' }}>
              <h2 style={{ fontSize: '1.3rem', color: '#2d3436', marginBottom: '1rem' }}>
                <FaCalendarAlt style={{ marginRight: '0.5rem', color: deepSightBlue }} /> Appointment Statistics
              </h2>
              <div style={{ display: 'grid', gridTemplateColumns: 'repeat(auto-fit, minmax(200px, 1fr))', gap: '1rem' }}>
                <StatCard title="Total Appointments" value={stats.totalAppointments} icon={<FaCalendarAlt size={32} />} color={deepSightBlue} />
                <StatCard title="Pending Requests" value={stats.pendingAppointments} icon={<FaHourglassHalf size={32} />} color={deepSightOrange} hint="Waiting for you to confirm or reject" />
                <StatCard title="Confirmed — Upcoming" value={stats.upcomingAppointments} icon={<FaCalendarAlt size={32} />} color={deepSightBlue} />
                <StatCard title="Visit Passed — Not Completed" value={stats.overdueAppointments} icon={<FaClock size={32} />} color={deepSightRed} hint="Mark these complete in Appointments" />
                <StatCard title="Awaiting Patient" value={stats.awaitingPatient} icon={<FaClock size={32} />} color={deepSightPurple} hint="New time proposed" />
                <StatCard title="Completed" value={stats.completedAppointments} icon={<FaCheckCircle size={32} />} color={deepSightGreen} />
                <StatCard title="Rejected / Cancelled by You" value={stats.rejectedByYou} icon={<FaBan size={32} />} color={deepSightRed} />
                <StatCard title="Cancelled by Patient" value={stats.cancelledByPatient} icon={<FaTimesCircle size={32} />} color={deepSightRed} />
              </div>
            </div>

            <div style={{ marginBottom: '2rem' }}>
              <h2 style={{ fontSize: '1.3rem', color: '#2d3436', marginBottom: '1rem' }}>
                Eye Scan Statistics
              </h2>
              <div style={{ display: 'grid', gridTemplateColumns: 'repeat(auto-fit, minmax(200px, 1fr))', gap: '1rem' }}>
                <StatCard title="Total Scans Uploaded" value={stats.totalScans} icon={<FaMicroscope size={32} />} color={deepSightBlue} />
                <StatCard title="Diagnosed" value={stats.diagnosedScans} icon={<FaHospital size={32} />} color={deepSightGreen} />
                <StatCard title="Awaiting Your Diagnosis" value={stats.awaitingDiagnosis} icon={<FaHourglassHalf size={32} />} color={deepSightOrange} hint="AI result ready" />
                <StatCard title="AI Not Run" value={stats.aiNotRun} icon={<FaBrain size={32} />} color={deepSightPurple} hint="Run it from AI Analysis" />
              </div>
            </div>

            {stats.conditions.length > 0 && (
              <div style={{ marginBottom: '2rem' }}>
                <h2 style={{ fontSize: '1.3rem', color: '#2d3436', marginBottom: '1rem' }}>
                  AI Findings Across Your Scans
                </h2>
                <div style={{
                  backgroundColor: 'white',
                  borderRadius: '16px',
                  padding: '1.25rem 1.5rem',
                  boxShadow: '0 2px 10px rgba(0,0,0,0.08)',
                  display: 'grid',
                  gap: '0.6rem',
                }}>
                  {stats.conditions.map(([label, count]) => {
                    const withAi = stats.conditions.reduce((sum, [, c]) => sum + c, 0);
                    const pct = withAi ? Math.round((count / withAi) * 100) : 0;
                    return (
                      <div key={label}>
                        <div style={{ display: 'flex', justifyContent: 'space-between', fontSize: '0.9rem', color: '#2d3436', marginBottom: '0.25rem' }}>
                          <span>{label}</span>
                          <span>{count} ({pct}%)</span>
                        </div>
                        <div style={{ height: '8px', backgroundColor: '#eef2f5', borderRadius: '4px', overflow: 'hidden' }}>
                          <div style={{ width: `${pct}%`, height: '100%', backgroundColor: deepSightBlue }} />
                        </div>
                      </div>
                    );
                  })}
                  <p style={{ color: '#999', fontSize: '0.8rem', margin: '0.25rem 0 0 0' }}>
                    Based on the AI screening result, not your final diagnosis.
                  </p>
                </div>
              </div>
            )}

            {stats.totalAppointments === 0 && stats.totalScans === 0 && (
              <div style={{
                backgroundColor: 'white',
                borderRadius: '16px',
                padding: '3rem',
                textAlign: 'center',
                marginTop: '2rem',
                boxShadow: '0 2px 10px rgba(0,0,0,0.08)'
              }}>
                <FaChartBar size={48} color="#ccc" />
                <h3 style={{ color: '#636e72', marginTop: '1rem' }}>No Data Available</h3>
                <p style={{ color: '#999' }}>Once you have appointments and upload eye scans, analytics will appear here.</p>
              </div>
            )}
          </>
        )}

        <div style={{ marginTop: '2rem', textAlign: 'center' }}>
          <button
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
