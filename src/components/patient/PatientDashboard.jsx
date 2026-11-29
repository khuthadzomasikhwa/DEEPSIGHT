import { useAuth } from '../../contexts/AuthProvider';
import { useNavigate } from "react-router-dom";
import { useState, useEffect, useCallback } from "react";
import { supabase } from "../../supabase/client";
import { 
  FaEye, FaUser, FaCalendarAlt, FaComments, 
  FaRobot, FaStar, FaSignOutAlt, FaExclamationTriangle, 
  FaHistory, FaFileAlt, FaMicroscope, FaBell, FaHourglassHalf,
  FaCheckCircle, FaTimesCircle
} from "react-icons/fa";
import { fetchTotalUnreadCount } from "../../utils/chatMessages";
import UnreadBadge from "../common/UnreadBadge";
import { buildWelcomeName } from "../../utils/formatDisplayName";
import {
  hasAppointmentUpdateNotices,
  hasSeenPatientNotices,
  markPatientNoticesSeen,
  readSeenPatientNotices,
  writeSeenPatientNotices,
} from "../../utils/patientNotices";
import { ANNOUNCEMENT_COLUMNS, currentAnnouncements } from "../../utils/announcements";
import { getFriendlyErrorMessage } from "../../utils/friendlyMessages";
import { useToast } from "../common/ToastContainer";
import { isScanReviewed } from "./patientData";
import { isPatientVisibleScan } from "../../utils/scanVisibility";
import { usePatientAppointmentAlerts, usePatientScanAlerts } from "./usePatientAlerts";
import { useAnnouncementAlerts } from "../common/useInboxAlerts";
import { cancelledBy, getAppointmentStatusLabel } from "../../utils/statusLabels";
import { isProposedTimeInPast } from "../../utils/appointmentTime";

const appointmentUpdateKind = (appt) => {
  const label = getAppointmentStatusLabel(appt);
  if (label === 'Confirmed') return 'confirmed';
  if (label === 'Rejected') return 'rejected';
  if (label === 'Cancelled' && cancelledBy(appt) !== 'patient') return 'cancelled';
  return null;
};

const appointmentUpdateKey = (appt) => `${appt.id}:${appointmentUpdateKind(appt)}`;

export default function PatientDashboard() {
  const { currentUser, profile, logout } = useAuth();
  const navigate = useNavigate();
  const { addToast } = useToast();
  const [showDeactivateModal, setShowDeactivateModal] = useState(false);
  const [isDeactivating, setIsDeactivating] = useState(false);
  const [unreadMessages, setUnreadMessages] = useState(0);
  const [patientRow, setPatientRow] = useState(null);
  const [newScans, setNewScans] = useState([]);
  const [readyReports, setReadyReports] = useState([]);
  const [clinicNews, setClinicNews] = useState([]);
  const [proposedTimes, setProposedTimes] = useState(0);
  const [confirmedNotices, setConfirmedNotices] = useState([]);
  const [rejectedNotices, setRejectedNotices] = useState([]);
  const [cancelledNotices, setCancelledNotices] = useState([]);

  const deepSightBlue = '#2c7da0';
  const deepSightRed = '#e74c3c';

  useEffect(() => {
    if (!currentUser?.id) return undefined;
    let cancelled = false;

    const loadUnread = async () => {
      const total = await fetchTotalUnreadCount(supabase, currentUser.id);
      if (!cancelled) setUnreadMessages(total);
    };

    const loadPatientName = async () => {
      // Same fields the sidebar/profile use for Title + Initials + Last name
      const { data, error } = await supabase
        .from('patients')
        .select('title, initials, last_name')
        .eq('id', currentUser.id)
        .maybeSingle();

      if (error) {
        console.warn('Could not load patient name for dashboard:', error);
        if (!cancelled) setPatientRow(null);
        return;
      }
      if (!cancelled) setPatientRow(data || null);
    };

    loadUnread();
    loadPatientName();
    const onFocus = () => {
      loadUnread();
      loadPatientName();
    };
    window.addEventListener('focus', onFocus);

    const channel = supabase
      .channel(`patient_dashboard_unread_${currentUser.id}`)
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

  const loadNotices = useCallback(async () => {
    if (!currentUser?.id) return;
    const [scanResult, newsResult, appointmentResult] = await Promise.all([
      supabase
        .from('eye_scans')
        .select('id, diagnosis, status, ai_analysis, created_at, updated_at')
        .eq('patient_id', currentUser.id)
        .order('created_at', { ascending: false }),
      supabase
        .from('announcements')
        .select(ANNOUNCEMENT_COLUMNS)
        .order('created_at', { ascending: false }),
      supabase
        .from('appointments')
        .select('id, status, cancelled_by_role, cancelled_at, confirmed_at, updated_at, scheduled_date, time, proposed_new_time')
        .or(`patient_id.eq.${currentUser.id},uid.eq.${currentUser.id}`),
    ]);

    const rows = (scanResult.data || []).filter(isPatientVisibleScan);
    const news = currentAnnouncements(newsResult.data);
    const appointments = appointmentResult.data || [];
    const recentEnough = (row, field) => {
      const raw = row[field] || row.created_at;
      if (!raw) return false;
      return Date.now() - new Date(raw).getTime() <= 30 * 24 * 60 * 60 * 1000;
    };

    const updates = appointments
      .map((appt) => {
        const kind = appointmentUpdateKind(appt);
        if (!kind) return null;
        return {
          kind,
          key: appointmentUpdateKey(appt),
          recent: recentEnough(appt, appt.confirmed_at ? 'confirmed_at' : 'updated_at'),
        };
      })
      .filter(Boolean);

    let seen = readSeenPatientNotices(currentUser.id);
    if (!hasSeenPatientNotices(currentUser.id)) {
      seen = {
        scans: rows.filter((scan) => !recentEnough(scan, 'created_at')).map((scan) => scan.id),
        reports: rows.filter((scan) => !recentEnough(scan, 'updated_at')).map((scan) => scan.id),
        announcements: news.filter((item) => !recentEnough(item, 'created_at')).map((item) => item.id),
        appointmentUpdates: updates.filter((item) => !item.recent).map((item) => item.key),
      };
      writeSeenPatientNotices(currentUser.id, seen);
    } else if (!hasAppointmentUpdateNotices(currentUser.id)) {
      seen = {
        ...seen,
        appointmentUpdates: updates.map((item) => item.key),
      };
      writeSeenPatientNotices(currentUser.id, seen);
    }

    const unseenUpdates = updates.filter((item) => !seen.appointmentUpdates.includes(item.key));
    setNewScans(rows.filter((scan) => !isScanReviewed(scan) && !seen.scans.includes(scan.id)));
    setReadyReports(rows.filter((scan) => isScanReviewed(scan) && !seen.reports.includes(scan.id)));
    setClinicNews(news.filter((item) => !seen.announcements.includes(item.id)));
    setProposedTimes(appointments.filter((appt) =>
      String(appt.status || '').toLowerCase() === 'pending_approval' && !isProposedTimeInPast(appt)
    ).length);
    setConfirmedNotices(unseenUpdates.filter((item) => item.kind === 'confirmed').map((item) => item.key));
    setRejectedNotices(unseenUpdates.filter((item) => item.kind === 'rejected').map((item) => item.key));
    setCancelledNotices(unseenUpdates.filter((item) => item.kind === 'cancelled').map((item) => item.key));
  }, [currentUser?.id]);

  useEffect(() => {
    if (!currentUser?.id) return undefined;
    loadNotices();
    window.addEventListener('focus', loadNotices);
    return () => {
      window.removeEventListener('focus', loadNotices);
    };
  }, [currentUser?.id, loadNotices]);

  usePatientAppointmentAlerts(currentUser?.id, loadNotices);
  usePatientScanAlerts(currentUser?.id, loadNotices);
  useAnnouncementAlerts({ listen: Boolean(currentUser?.id), toast: false, onChange: loadNotices });

  const openAnnouncements = () => {
    markPatientNoticesSeen(currentUser.id, 'announcements', clinicNews.map((item) => item.id));
    setClinicNews([]);
    navigate('/patient/announcements');
  };

  const openAppointmentUpdates = (keys = []) => {
    const allKeys = keys.length
      ? keys
      : [...confirmedNotices, ...rejectedNotices, ...cancelledNotices];
    markPatientNoticesSeen(currentUser.id, 'appointmentUpdates', allKeys);
    setConfirmedNotices([]);
    setRejectedNotices([]);
    setCancelledNotices([]);
    navigate('/patient/appointments');
  };

  const handleSignOut = async () => {
    try {
      await logout();
      window.location.href = '/patient-signin';
    } catch (error) {
      console.error('Sign out error:', error);
      window.location.href = '/patient-signin';
    }
  };

  const handleDeactivateAccount = async () => {
    if (isDeactivating) return;
    setIsDeactivating(true);
    try {
      const nowIso = new Date().toISOString();
      const { data, error } = await supabase
        .from('profiles')
        .update({ 
          status: 'deactivated',
          deactivated_at: nowIso,
          updated_at: nowIso
        })
        .eq('id', currentUser.id)
        .select('id')
        .maybeSingle();

      if (error) throw error;
      if (!data) throw new Error('Account could not be deactivated.');
    } catch (error) {
      console.error('Deactivate account error:', error);
      addToast(
        getFriendlyErrorMessage(error, 'We could not deactivate your account. Please try again or contact the clinic.'),
        'error'
      );
      setIsDeactivating(false);
      return;
    }

    try {
      await logout();
    } catch (error) {
      console.error('Sign out after deactivation failed:', error);
    }
    window.location.href = '/patient-signin';
  };

  const openDeactivateModal = () => setShowDeactivateModal(true);
  const closeDeactivateModal = () => {
    if (!isDeactivating) setShowDeactivateModal(false);
  };

  const quickActions = [
    { icon: FaUser, label: 'My Profile', path: '/patient/profile', color: deepSightBlue },
    { icon: FaCalendarAlt, label: 'Book Appointment', path: '/book-appointment', color: deepSightBlue },
    { icon: FaHistory, label: 'My Appointments', path: '/patient/appointments', color: deepSightBlue, reminder: proposedTimes + confirmedNotices.length + rejectedNotices.length + cancelledNotices.length },
    { icon: FaMicroscope, label: 'My Eye Scans', path: '/patient/scans', color: deepSightBlue, reminder: newScans.length },
    { icon: FaFileAlt, label: 'My Reports', path: '/patient/reports', color: deepSightBlue, reminder: readyReports.length },
  ];

  const supportItems = [
    { icon: FaComments, label: 'Chat with Ophthalmologists', path: '/patient/chat', color: deepSightBlue },
    { icon: FaRobot, label: 'AI Eye Care Assistant', path: '/patient/chatbot', color: deepSightBlue },
    { icon: FaStar, label: 'Give Feedback', path: '/patient/feedback', color: deepSightBlue },
    { icon: FaBell, label: 'Announcements', path: '/patient/announcements', color: deepSightBlue, reminder: clinicNews.length },
  ];

  const getDisplayName = () => {
    const fromPatient = buildWelcomeName({
      role: 'patient',
      user: currentUser,
      profile,
      person: patientRow,
    });
    if (fromPatient) return fromPatient;
    if (currentUser?.email) return currentUser.email.split('@')[0];
    return 'Patient';
  };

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
          <h1 style={{ color: '#2d3436', fontSize: '2rem', marginBottom: '0.5rem' }}>Patient Dashboard</h1>
          <p style={{ color: '#636e72' }}>Welcome back, {getDisplayName()}!</p>
        </div>

        {(unreadMessages > 0 || proposedTimes > 0 || confirmedNotices.length > 0 || rejectedNotices.length > 0 || cancelledNotices.length > 0) && (
          <div style={{ display: 'grid', gap: '0.75rem', marginBottom: '0.75rem' }}>
            {unreadMessages > 0 && (
              <button
                type="button"
                onClick={() => navigate('/patient/chat')}
                style={{
                  width: '100%',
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
                <FaComments color="#1d4ed8" />
                <span style={{ color: '#1e3a8a', fontWeight: 600 }}>
                  You have {unreadMessages} unread message{unreadMessages === 1 ? '' : 's'}.
                </span>
              </button>
            )}
            {proposedTimes > 0 && (
              <button
                type="button"
                onClick={() => navigate('/patient/appointments')}
                style={{
                  width: '100%',
                  textAlign: 'left',
                  background: '#fff3e0',
                  border: '1px solid #ffcc80',
                  borderRadius: '12px',
                  padding: '1rem 1.1rem',
                  cursor: 'pointer',
                  display: 'flex',
                  alignItems: 'center',
                  gap: '0.75rem',
                }}
              >
                <FaHourglassHalf color="#e65100" />
                <span style={{ color: '#8a3b00', fontWeight: 600 }}>
                  {proposedTimes} new time{proposedTimes === 1 ? '' : 's'} proposed for your appointment{proposedTimes === 1 ? '' : 's'}.
                </span>
              </button>
            )}
            {confirmedNotices.length > 0 && (
              <button
                type="button"
                onClick={() => openAppointmentUpdates(confirmedNotices)}
                style={{
                  width: '100%',
                  textAlign: 'left',
                  background: '#f0fdf4',
                  border: '1px solid #86efac',
                  borderRadius: '12px',
                  padding: '1rem 1.1rem',
                  cursor: 'pointer',
                  display: 'flex',
                  alignItems: 'center',
                  gap: '0.75rem',
                }}
              >
                <FaCheckCircle color="#15803d" />
                <span style={{ color: '#166534', fontWeight: 600 }}>
                  {confirmedNotices.length} appointment{confirmedNotices.length === 1 ? '' : 's'} confirmed.
                </span>
              </button>
            )}
            {rejectedNotices.length > 0 && (
              <button
                type="button"
                onClick={() => openAppointmentUpdates(rejectedNotices)}
                style={{
                  width: '100%',
                  textAlign: 'left',
                  background: '#fef2f2',
                  border: '1px solid #fca5a5',
                  borderRadius: '12px',
                  padding: '1rem 1.1rem',
                  cursor: 'pointer',
                  display: 'flex',
                  alignItems: 'center',
                  gap: '0.75rem',
                }}
              >
                <FaTimesCircle color="#b91c1c" />
                <span style={{ color: '#991b1b', fontWeight: 600 }}>
                  {rejectedNotices.length} appointment request{rejectedNotices.length === 1 ? ' was' : 's were'} not accepted.
                </span>
              </button>
            )}
            {cancelledNotices.length > 0 && (
              <button
                type="button"
                onClick={() => openAppointmentUpdates(cancelledNotices)}
                style={{
                  width: '100%',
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
                <FaExclamationTriangle color="#c2410c" />
                <span style={{ color: '#9a3412', fontWeight: 600 }}>
                  {cancelledNotices.length} appointment{cancelledNotices.length === 1 ? '' : 's'} cancelled.
                </span>
              </button>
            )}
          </div>
        )}

        {clinicNews.length > 0 && (
          <button
            type="button"
            onClick={openAnnouncements}
            style={{
              width: '100%',
              textAlign: 'left',
              background: '#fff8e7',
              border: '1px solid #f6d98a',
              borderRadius: '12px',
              padding: '1rem 1.1rem',
              cursor: 'pointer',
              display: 'flex',
              alignItems: 'flex-start',
              gap: '0.75rem',
              marginBottom: '0.75rem',
            }}
          >
            <FaBell color="#b7791f" style={{ marginTop: '0.15rem' }} />
            <span style={{ color: '#7c4a03' }}>
              <strong>Clinic announcement{clinicNews.length === 1 ? '' : 's'}</strong>
              <span style={{ display: 'block', fontWeight: 500, marginTop: '0.25rem' }}>
                {clinicNews[0].title}{clinicNews.length > 1 ? ` and ${clinicNews.length - 1} more` : ''}
              </span>
            </span>
          </button>
        )}

        {(newScans.length > 0 || readyReports.length > 0) && (
          <div style={{ display: 'grid', gap: '0.75rem', marginBottom: '2rem' }}>
            {newScans.length > 0 && (
              <button
                type="button"
                onClick={() => {
                  markPatientNoticesSeen(currentUser.id, 'scans', newScans.map((scan) => scan.id));
                  setNewScans([]);
                  navigate('/patient/scans');
                }}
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
                <FaMicroscope color="#1d4ed8" />
                <span style={{ color: '#1e3a8a', fontWeight: 600 }}>
                  {newScans.length} new eye scan{newScans.length === 1 ? '' : 's'} from your ophthalmologist, awaiting your ophthalmologist's review.
                </span>
              </button>
            )}
            {readyReports.length > 0 && (
              <button
                type="button"
                onClick={() => {
                  markPatientNoticesSeen(currentUser.id, 'reports', readyReports.map((scan) => scan.id));
                  setReadyReports([]);
                  navigate('/patient/reports');
                }}
                style={{
                  textAlign: 'left',
                  background: '#ecfdf5',
                  border: '1px solid #86efac',
                  borderRadius: '12px',
                  padding: '1rem 1.1rem',
                  cursor: 'pointer',
                  display: 'flex',
                  alignItems: 'center',
                  gap: '0.75rem',
                }}
              >
                <FaFileAlt color="#15803d" />
                <span style={{ color: '#14532d', fontWeight: 600 }}>
                  Your report is back. Your ophthalmologist confirmed {readyReports.length} diagnosis{readyReports.length === 1 ? '' : 'es'}.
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
                onClick={() => {
                  if (action.path === '/patient/appointments') {
                    openAppointmentUpdates();
                    return;
                  }
                  if (action.path === '/patient/scans') {
                    markPatientNoticesSeen(currentUser.id, 'scans', newScans.map((scan) => scan.id));
                    setNewScans([]);
                  }
                  if (action.path === '/patient/reports') {
                    markPatientNoticesSeen(currentUser.id, 'reports', readyReports.map((scan) => scan.id));
                    setReadyReports([]);
                  }
                  navigate(action.path);
                }}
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
            Support
          </h2>
          <div style={{ 
            display: 'grid', 
            gridTemplateColumns: 'repeat(auto-fit, minmax(200px, 1fr))', 
            gap: '1rem' 
          }}>
            {supportItems.map((item, index) => (
              <button
                key={index}
                onClick={() => (item.path === '/patient/announcements' ? openAnnouncements() : navigate(item.path))}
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
                  <item.icon size={32} color={item.color} />
                  {item.path === '/patient/chat' && (
                    <UnreadBadge
                      count={unreadMessages}
                      style={{ position: 'absolute', top: -8, right: -14 }}
                    />
                  )}
                  {item.reminder > 0 && (
                    <UnreadBadge
                      count={item.reminder}
                      style={{ position: 'absolute', top: -8, right: -14 }}
                    />
                  )}
                </div>
                <span style={{ color: '#2d3436', fontWeight: '500' }}>{item.label}</span>
              </button>
            ))}
            
            <button
              onClick={openDeactivateModal}
              style={{
                display: 'flex',
                flexDirection: 'column',
                alignItems: 'center',
                justifyContent: 'center',
                padding: '1.5rem',
                backgroundColor: 'white',
                border: '1px solid #ffebee',
                borderRadius: '16px',
                cursor: 'pointer',
                transition: 'all 0.3s ease',
                boxShadow: '0 2px 8px rgba(0,0,0,0.05)',
              }}
              onMouseOver={(e) => {
                e.currentTarget.style.backgroundColor = '#fff5f5';
                e.currentTarget.style.transform = 'translateY(-4px)';
              }}
              onMouseOut={(e) => {
                e.currentTarget.style.backgroundColor = 'white';
                e.currentTarget.style.transform = 'translateY(0)';
              }}
            >
              <FaExclamationTriangle size={32} color={deepSightRed} style={{ marginBottom: '0.75rem' }} />
              <span style={{ color: deepSightRed, fontWeight: '500' }}>Deactivate Account</span>
            </button>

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

      {showDeactivateModal && (
        <div style={{ 
          position: 'fixed', top: 0, left: 0, right: 0, bottom: 0, 
          backgroundColor: 'rgba(0,0,0,0.5)', display: 'flex', 
          alignItems: 'center', justifyContent: 'center', zIndex: 1000 
        }}>
          <div style={{ 
            backgroundColor: 'white', borderRadius: '20px', 
            maxWidth: '450px', width: '90%', padding: '2rem',
            textAlign: 'center'
          }}>
            <FaExclamationTriangle size={48} color={deepSightRed} style={{ marginBottom: '1rem' }} />
            <h3 style={{ color: '#2d3436', marginBottom: '0.5rem' }}>Deactivate Account?</h3>
            <p style={{ color: '#636e72', marginBottom: '1.5rem' }}>
              Your account will be deactivated. You will be signed out and will not be able to sign in again unless an administrator restores it.
            </p>
            <div style={{ display: 'flex', gap: '1rem', justifyContent: 'center' }}>
              <button 
                onClick={closeDeactivateModal}
                disabled={isDeactivating}
                style={{ 
                  padding: '0.75rem 1.5rem', 
                  backgroundColor: '#95a5a6', 
                  color: 'white', 
                  border: 'none', 
                  borderRadius: '50px', 
                  cursor: 'pointer',
                  fontWeight: '600'
                }}
              >
                Cancel
              </button>
              <button 
                onClick={handleDeactivateAccount}
                disabled={isDeactivating}
                style={{ 
                  padding: '0.75rem 1.5rem', 
                  backgroundColor: deepSightRed, 
                  color: 'white', 
                  border: 'none', 
                  borderRadius: '50px', 
                  cursor: 'pointer',
                  fontWeight: '600'
                }}
              >
                {isDeactivating ? 'Deactivating...' : 'Yes, Deactivate'}
              </button>
            </div>
          </div>
        </div>
      )}
    </div>
  );
}
