import React, { useEffect, useRef, useState } from 'react';
import { useAuth } from '../../contexts/AuthProvider';
import { useNavigate } from 'react-router-dom';
import { FaEye, FaCalendarAlt, FaUsers, FaChartBar, FaMicroscope, FaBrain, FaSignOutAlt, FaComments, FaStethoscope, FaExclamationCircle, FaClock, FaInbox, FaCheckCircle, FaTimesCircle, FaHourglassHalf } from 'react-icons/fa';
import { supabase } from '../../supabase/client';
import { fetchTotalUnreadCount } from '../../utils/chatMessages';
import { hasAiResult } from '../../utils/aiAnalysis';
import { isDiscardedScan, isHiddenNotEyeScan, needsDoctorDiagnosis } from '../../utils/scanVisibility';
import { daysFromToday, isAppointmentInPast } from '../../utils/appointmentTime';
import { buildWelcomeName } from '../../utils/formatDisplayName';
import UnreadBadge from '../common/UnreadBadge';
import { ACTIVE_VISIT_STATUSES } from './doctorData';

const reminderStyle = {
  textAlign: 'left',
  borderRadius: '12px',
  padding: '1rem 1.1rem',
  cursor: 'pointer',
  display: 'flex',
  alignItems: 'center',
  gap: '0.75rem',
};

const getDismissedAppointmentReminders = (doctorId) => {
  try {
    const saved = window.localStorage.getItem(`deepsight_dismissed_appointment_reminders_${doctorId}`);
    const parsed = saved ? JSON.parse(saved) : [];
    return Array.isArray(parsed) ? parsed.filter((key) => typeof key === 'string') : [];
  } catch (error) {
    console.warn('Could not load dismissed appointment reminders:', error);
    return [];
  }
};

export function OphthalmologistDashboard() {
  const { currentUser, profile, logout } = useAuth();
  const navigate = useNavigate();
  const [unreadMessages, setUnreadMessages] = useState(0);
  const [needsDiagnosis, setNeedsDiagnosis] = useState(0);
  const [aiNotRun, setAiNotRun] = useState(0);
  const [notEyeCount, setNotEyeCount] = useState(0);
  const [needsComplete, setNeedsComplete] = useState(0);
  const [pendingRequests, setPendingRequests] = useState(0);
  const [waitingProposed, setWaitingProposed] = useState(0);
  const [acceptedProposed, setAcceptedProposed] = useState([]);
  const [declinedProposed, setDeclinedProposed] = useState([]);
  const [todayVisits, setTodayVisits] = useState(0);
  const [remindersError, setRemindersError] = useState(false);
  const [doctorRow, setDoctorRow] = useState(null);
  const dismissedAppointmentReminders = useRef(new Set());

  useEffect(() => {
    if (!currentUser?.id) return undefined;
    let cancelled = false;
    supabase
      .from('ophthalmologists')
      .select('last_name')
      .eq('id', currentUser.id)
      .maybeSingle()
      .then(({ data }) => {
        if (!cancelled && data) setDoctorRow(data);
      });
    return () => {
      cancelled = true;
    };
  }, [currentUser?.id]);

  useEffect(() => {
    if (!currentUser?.id) return undefined;
    let cancelled = false;

    const loadUnread = async () => {
      const total = await fetchTotalUnreadCount(supabase, currentUser.id);
      if (!cancelled) setUnreadMessages(total);
    };

    loadUnread();
    const onFocus = () => loadUnread();
    window.addEventListener('focus', onFocus);

    const channel = supabase
      .channel(`ophthalmologist_dashboard_unread_${currentUser.id}`)
      .on(
        'postgres_changes',
        { event: '*', schema: 'public', table: 'messages', filter: `receiver_id=eq.${currentUser.id}` },
        () => loadUnread()
      )
      .subscribe();

    return () => {
      cancelled = true;
      window.removeEventListener('focus', onFocus);
      supabase.removeChannel(channel);
    };
  }, [currentUser?.id]);

  useEffect(() => {
    if (!currentUser?.id) return undefined;
    let cancelled = false;
    dismissedAppointmentReminders.current = new Set(
      getDismissedAppointmentReminders(currentUser.id)
    );

    const loadReminders = async () => {
      const [scanRes, apptRes] = await Promise.all([
        supabase
          .from('eye_scans')
          .select('id, diagnosis, ai_analysis')
          .eq('ophthalmologist_id', currentUser.id),
        supabase
          .from('appointments')
          .select('id, status, scheduled_date, time, confirmed_at, confirmed_by, cancelled_by_role, cancellation_reason, updated_at')
          .eq('ophthalmologist_id', currentUser.id)
          .in('status', [...ACTIVE_VISIT_STATUSES, 'pending', 'pending_approval', 'cancelled', 'canceled']),
      ]);

      if (cancelled) return;
      setRemindersError(Boolean(scanRes.error || apptRes.error));

      const undiagnosed = (scanRes.data || []).filter(
        (scan) => !isDiscardedScan(scan) && needsDoctorDiagnosis(scan)
      );
      const appointments = apptRes.data || [];
      const active = appointments.filter((appt) => ACTIVE_VISIT_STATUSES.includes(appt.status));
      const recentHours = (row, field, hours = 48) => {
        const raw = row[field];
        if (!raw) return false;
        return Date.now() - new Date(raw).getTime() <= hours * 60 * 60 * 1000;
      };

      setNeedsDiagnosis(undiagnosed.filter((scan) => hasAiResult(scan.ai_analysis)).length);
      setAiNotRun(undiagnosed.filter((scan) => !hasAiResult(scan.ai_analysis)).length);
      setNotEyeCount((scanRes.data || []).filter((scan) => !isDiscardedScan(scan) && isHiddenNotEyeScan(scan)).length);
      setNeedsComplete(active.filter((appt) => isAppointmentInPast(appt)).length);
      setTodayVisits(active.filter((appt) => daysFromToday(appt) === 0).length);
      setPendingRequests(
        appointments.filter((appt) => appt.status === 'pending' && !isAppointmentInPast(appt)).length
      );
      setWaitingProposed(
        appointments.filter((appt) => {
          if (String(appt.status || '').toLowerCase() !== 'pending_approval') return false;
          const proposed = appt.proposed_new_time;
          if (proposed) {
            return !isAppointmentInPast({ ...appt, time: proposed });
          }
          return !isAppointmentInPast(appt);
        }).length
      );
      setAcceptedProposed(
        active.filter(
          (appt) =>
            appt.confirmed_by &&
            appt.confirmed_by !== currentUser.id &&
            recentHours(appt, 'confirmed_at')
        )
          .map((appt) => ({
            key: `${appt.id}:accepted:${appt.confirmed_at}`,
          }))
          .filter((event) => !dismissedAppointmentReminders.current.has(event.key))
      );
      setDeclinedProposed(
        appointments.filter(
          (appt) =>
            String(appt.status || '').toLowerCase().startsWith('cancel') &&
            /declined the proposed time/i.test(String(appt.cancellation_reason || '')) &&
            recentHours(appt, 'updated_at')
        )
          .map((appt) => ({
            key: `${appt.id}:declined:${appt.updated_at}`,
          }))
          .filter((event) => !dismissedAppointmentReminders.current.has(event.key))
      );
    };

    loadReminders();
    const onFocus = () => loadReminders();
    window.addEventListener('focus', onFocus);
    const channel = supabase
      .channel(`ophthalmologist_dashboard_reminders_${currentUser.id}`)
      .on(
        'postgres_changes',
        { event: '*', schema: 'public', table: 'eye_scans', filter: `ophthalmologist_id=eq.${currentUser.id}` },
        () => loadReminders()
      )
      .on(
        'postgres_changes',
        { event: '*', schema: 'public', table: 'appointments', filter: `ophthalmologist_id=eq.${currentUser.id}` },
        () => loadReminders()
      )
      .subscribe();
    return () => {
      cancelled = true;
      window.removeEventListener('focus', onFocus);
      supabase.removeChannel(channel);
    };
  }, [currentUser?.id]);

  const dismissAppointmentReminders = (events, setEvents) => {
    const dismissed = dismissedAppointmentReminders.current;
    events.forEach((event) => dismissed.add(event.key));
    setEvents([]);

    if (currentUser?.id) {
      try {
        window.localStorage.setItem(
          `deepsight_dismissed_appointment_reminders_${currentUser.id}`,
          JSON.stringify([...dismissed])
        );
      } catch (error) {
        console.warn('Could not save dismissed appointment reminders:', error);
      }
    }
    navigate('/ophthalmologist/appointments');
  };

  const handleSignOut = async () => {
    try {
      await logout();
    } catch {
      // sign-in page is shown regardless
    }
    window.location.href = '/ophthalmologist-signin';
  };

  const getDisplayName = () => {
    const name = buildWelcomeName({
      role: 'ophthalmologist',
      user: currentUser,
      profile,
      person: doctorRow,
    });
    if (name) return name;
    return 'Doctor';
  };

  const quickActions = [
    { icon: FaCalendarAlt, label: 'Appointment Scheduling', path: '/ophthalmologist/appointments', color: '#2c7da0', reminder: needsComplete + pendingRequests + waitingProposed },
    { icon: FaUsers, label: 'Patient Records', path: '/ophthalmologist/patients', color: '#2c7da0' },
    { icon: FaComments, label: 'Patient Messages', path: '/ophthalmologist/chat', color: '#2c7da0', showUnread: true },
    { icon: FaMicroscope, label: 'Upload Eye Scan', path: '/ophthalmologist/upload-scan', color: '#2c7da0' },
    { icon: FaBrain, label: 'AI Analysis Results', path: '/ophthalmologist/ai-analysis', color: '#2c7da0', reminder: aiNotRun + notEyeCount },
    { icon: FaStethoscope, label: 'Provide Diagnosis', path: '/ophthalmologist/diagnose', color: '#2c7da0', reminder: needsDiagnosis },
    { icon: FaChartBar, label: 'Analytics & Reports', path: '/ophthalmologist/analytics', color: '#2c7da0' },
  ];

  const deepSightBlue = '#2c7da0';
  const deepSightRed = '#e74c3c';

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
            <FaEye size={35} color="white" />
          </div>
          <h1 style={{ color: '#2d3436', fontSize: '2rem', marginBottom: '0.5rem' }}>Ophthalmologist Dashboard</h1>
          <p style={{ color: '#636e72' }}>Welcome back, {getDisplayName()}!</p>
        </div>

        {remindersError && (
          <div style={{ ...reminderStyle, background: '#fef2f2', border: '1px solid #fca5a5', cursor: 'default', marginBottom: '1rem' }}>
            <FaExclamationCircle color="#b91c1c" />
            <span style={{ color: '#991b1b', fontWeight: 600 }}>
              Some reminders could not be loaded. Check your connection — they will refresh automatically.
            </span>
          </div>
        )}

        {(needsDiagnosis > 0 || needsComplete > 0 || aiNotRun > 0 || notEyeCount > 0 || pendingRequests > 0 || waitingProposed > 0 || todayVisits > 0 || acceptedProposed.length > 0 || declinedProposed.length > 0 || unreadMessages > 0) && (
          <div style={{ display: 'grid', gap: '0.75rem', marginBottom: '2rem' }}>
            {unreadMessages > 0 && (
              <button
                type="button"
                onClick={() => navigate('/ophthalmologist/chat')}
                style={{ ...reminderStyle, background: '#eff6ff', border: '1px solid #93c5fd' }}
              >
                <FaComments color="#1d4ed8" />
                <span style={{ color: '#1e3a8a', fontWeight: 600 }}>
                  You have {unreadMessages} unread message{unreadMessages === 1 ? '' : 's'}.
                </span>
              </button>
            )}
            {todayVisits > 0 && (
              <button
                type="button"
                onClick={() => navigate('/ophthalmologist/appointments')}
                style={{ ...reminderStyle, background: '#f0fdf4', border: '1px solid #86efac' }}
              >
                <FaClock color="#15803d" />
                <span style={{ color: '#166534', fontWeight: 600 }}>
                  You have {todayVisits} confirmed visit{todayVisits === 1 ? '' : 's'} today.
                </span>
              </button>
            )}
            {pendingRequests > 0 && (
              <button
                type="button"
                onClick={() => navigate('/ophthalmologist/appointments')}
                style={{ ...reminderStyle, background: '#fefce8', border: '1px solid #fde047' }}
              >
                <FaInbox color="#a16207" />
                <span style={{ color: '#854d0e', fontWeight: 600 }}>
                  {pendingRequests} booking request{pendingRequests === 1 ? '' : 's'} waiting for you to confirm or reject.
                </span>
              </button>
            )}
            {waitingProposed > 0 && (
              <button
                type="button"
                onClick={() => navigate('/ophthalmologist/appointments')}
                style={{ ...reminderStyle, background: '#fff3e0', border: '1px solid #ffcc80' }}
              >
                <FaHourglassHalf color="#e65100" />
                <span style={{ color: '#8a3b00', fontWeight: 600 }}>
                  {waitingProposed} patient{waitingProposed === 1 ? ' still needs' : 's still need'} to accept a proposed time.
                </span>
              </button>
            )}
            {acceptedProposed.length > 0 && (
              <button
                type="button"
                onClick={() => dismissAppointmentReminders(acceptedProposed, setAcceptedProposed)}
                style={{ ...reminderStyle, background: '#f0fdf4', border: '1px solid #86efac' }}
              >
                <FaCheckCircle color="#15803d" />
                <span style={{ color: '#166534', fontWeight: 600 }}>
                  {acceptedProposed.length} patient{acceptedProposed.length === 1 ? '' : 's'} accepted a proposed time. The visit{acceptedProposed.length === 1 ? ' is' : 's are'} confirmed.
                </span>
              </button>
            )}
            {declinedProposed.length > 0 && (
              <button
                type="button"
                onClick={() => dismissAppointmentReminders(declinedProposed, setDeclinedProposed)}
                style={{ ...reminderStyle, background: '#fff7ed', border: '1px solid #fdba74' }}
              >
                <FaTimesCircle color="#c2410c" />
                <span style={{ color: '#9a3412', fontWeight: 600 }}>
                  {declinedProposed.length} patient{declinedProposed.length === 1 ? '' : 's'} declined a proposed time. {declinedProposed.length === 1 ? 'That request is' : 'Those requests are'} cancelled.
                </span>
              </button>
            )}
            {aiNotRun > 0 && (
              <button
                type="button"
                onClick={() => navigate('/ophthalmologist/ai-analysis')}
                style={{ ...reminderStyle, background: '#f5f3ff', border: '1px solid #c4b5fd' }}
              >
                <FaBrain color="#6d28d9" />
                <span style={{ color: '#5b21b6', fontWeight: 600 }}>
                  {aiNotRun} scan{aiNotRun === 1 ? ' has' : 's have'} no AI result yet. Open AI Analysis to run it, or diagnose manually.
                </span>
              </button>
            )}
            {notEyeCount > 0 && (
              <button
                type="button"
                onClick={() => navigate('/ophthalmologist/ai-analysis')}
                style={{ ...reminderStyle, background: '#fff7ed', border: '1px solid #fdba74' }}
              >
                <FaExclamationCircle color="#c2410c" />
                <span style={{ color: '#9a3412', fontWeight: 600 }}>
                  {notEyeCount} picture{notEyeCount === 1 ? ' was' : 's were'} not an eye. Discard {notEyeCount === 1 ? 'it' : 'them'}, or keep {notEyeCount === 1 ? 'it' : 'them'} if you can see that {notEyeCount === 1 ? 'it is' : 'they are'} an eye. The patient cannot see {notEyeCount === 1 ? 'it' : 'them'} yet.
                </span>
              </button>
            )}
            {needsDiagnosis > 0 && (
              <button
                type="button"
                onClick={() => navigate('/ophthalmologist/diagnose')}
                style={{
                  textAlign: 'left',
                  background: '#fff7ed',
                  border: '1px solid #fdba74',
                  borderRadius: '12px',
                  padding: '1rem 1.1rem',
                  cursor: 'pointer',
                  display: 'flex',
                  alignItems: 'center',
                  gap: '0.75rem',
                }}
              >
                <FaStethoscope color="#c2410c" />
                <span style={{ color: '#9a3412', fontWeight: 600 }}>
                  {needsDiagnosis} AI-analysed scan{needsDiagnosis === 1 ? ' needs' : 's need'} your diagnosis. The patient will not get a report until you save it.
                </span>
              </button>
            )}
            {needsComplete > 0 && (
              <button
                type="button"
                onClick={() => navigate('/ophthalmologist/appointments')}
                style={{
                  textAlign: 'left',
                  background: '#eff6ff',
                  border: '1px solid #93c5fd',
                  borderRadius: '12px',
                  padding: '1rem 1.1rem',
                  cursor: 'pointer',
                  display: 'flex',
                  alignItems: 'center',
                  gap: '0.75rem',
                }}
              >
                <FaExclamationCircle color="#1d4ed8" />
                <span style={{ color: '#1e3a8a', fontWeight: 600 }}>
                  {needsComplete} visit{needsComplete === 1 ? '' : 's'} already passed and {needsComplete === 1 ? 'is' : 'are'} still not marked complete.
                </span>
              </button>
            )}
          </div>
        )}

        <div style={{ marginBottom: '2rem' }}>
          <h2 style={{ fontSize: '1.5rem', color: '#2d3436', marginBottom: '1rem', paddingLeft: '0.5rem' }}>
            Quick Actions
          </h2>
          <div style={{ 
            display: 'grid', 
            gridTemplateColumns: 'repeat(auto-fit, minmax(200px, 1fr))', 
            gap: '1rem' 
          }}>
            {quickActions.map((action, index) => (
              <button
                key={index}
                onClick={() => navigate(action.path)}
                style={{
                  display: 'flex',
                  flexDirection: 'column',
                  alignItems: 'center',
                  justifyContent: 'center',
                  padding: '1.5rem',
                  backgroundColor: 'white',
                  border: 'none',
                  borderRadius: '16px',
                  cursor: 'pointer',
                  transition: 'all 0.3s ease',
                  boxShadow: '0 2px 8px rgba(0,0,0,0.05)',
                  position: 'relative',
                }}
                onMouseOver={(e) => {
                  e.currentTarget.style.transform = 'translateY(-4px)';
                  e.currentTarget.style.boxShadow = '0 8px 20px rgba(44,125,160,0.15)';
                }}
                onMouseOut={(e) => {
                  e.currentTarget.style.transform = 'translateY(0)';
                  e.currentTarget.style.boxShadow = '0 2px 8px rgba(0,0,0,0.05)';
                }}
              >
                <div style={{ position: 'relative', marginBottom: '0.75rem' }}>
                  <action.icon size={32} color={action.color} />
                  {action.showUnread && (
                    <UnreadBadge
                      count={unreadMessages}
                      style={{ position: 'absolute', top: -8, right: -14 }}
                    />
                  )}
                  {action.reminder > 0 && (
                    <UnreadBadge
                      count={action.reminder}
                      style={{ position: 'absolute', top: -8, right: -14 }}
                    />
                  )}
                </div>
                <span style={{ color: '#2d3436', fontWeight: '500' }}>{action.label}</span>
              </button>
            ))}
          </div>
        </div>

        <div style={{ marginBottom: '2rem' }}>
          <h2 style={{ fontSize: '1.5rem', color: '#2d3436', marginBottom: '1rem', paddingLeft: '0.5rem' }}>
            Account
          </h2>
          <div style={{ 
            display: 'grid', 
            gridTemplateColumns: 'repeat(auto-fit, minmax(200px, 1fr))', 
            gap: '1rem' 
          }}>
            <button
              onClick={handleSignOut}
              style={{
                display: 'flex',
                flexDirection: 'column',
                alignItems: 'center',
                justifyContent: 'center',
                padding: '1.5rem',
                backgroundColor: deepSightRed,
                border: 'none',
                borderRadius: '16px',
                cursor: 'pointer',
                transition: 'all 0.3s ease',
              }}
              onMouseOver={(e) => {
                e.currentTarget.style.backgroundColor = '#c0392b';
                e.currentTarget.style.transform = 'translateY(-4px)';
              }}
              onMouseOut={(e) => {
                e.currentTarget.style.backgroundColor = deepSightRed;
                e.currentTarget.style.transform = 'translateY(0)';
              }}
            >
              <FaSignOutAlt size={32} color="white" style={{ marginBottom: '0.75rem' }} />
              <span style={{ color: 'white', fontWeight: '500' }}>Logout</span>
            </button>
          </div>
        </div>
      </div>
    </div>
  );
}
