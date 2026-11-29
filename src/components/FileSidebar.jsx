import React, { useState, useEffect, useRef } from 'react';
import { Link, useLocation, useNavigate } from 'react-router-dom';
import { useAuth } from '../contexts/AuthProvider';
import { supabase } from '../supabase/client';
import { FaBars, FaTimes, FaEye, FaUser, FaCalendar, FaComments, FaSignOutAlt, FaUsers, FaChartBar, FaMicroscope, FaBrain, FaFileAlt, FaStethoscope, FaBell, FaStar, FaBullhorn, FaRobot } from 'react-icons/fa';
import { fetchTotalUnreadCount } from '../utils/chatMessages';
import UnreadBadge from './common/UnreadBadge';
import { countNewEnquiries } from '../utils/enquiryStatus';
import { buildPatientDisplayName, buildWelcomeName, formatDisplayName } from '../utils/formatDisplayName';
import { useDoctorAppointmentAlerts, useDoctorScanAlerts } from './Ophthalmologist/useDoctorAlerts';
import { useIncomingMessageAlerts, useAnnouncementAlerts } from './common/useInboxAlerts';
import { useAdminAlerts } from './Admin/useAdminAlerts';

const formatEachWord = (name) => {
  if (!name) return '';
  return String(name).trim().split(/\s+/).map(word => {
    if (word.length === 0) return word;
    return word.charAt(0).toUpperCase() + word.slice(1).toLowerCase();
  }).join(' ');
};

const isNewFeedbackRow = (f) => !f.status || String(f.status).toLowerCase() === 'new';

function FileSidebar() {
  const [isOpen, setIsOpen] = useState(false);
  const { user, profile, role, signout } = useAuth();
  const location = useLocation();
  const navigate = useNavigate();
  const [userDisplayName, setUserDisplayName] = useState('User');
  const [userFirstName, setUserFirstName] = useState('');
  const [userLastName, setUserLastName] = useState('');
  const [unreadMessages, setUnreadMessages] = useState(0);
  const [newEnquiries, setNewEnquiries] = useState(0);
  const [newFeedback, setNewFeedback] = useState(0);
  const [pendingApprovals, setPendingApprovals] = useState(0);
  const reloadBadgesRef = useRef(null);
  const userId = user?.id;
  useDoctorAppointmentAlerts(role === 'ophthalmologist' ? userId : null);
  useDoctorScanAlerts(role === 'ophthalmologist' ? userId : null);
  useIncomingMessageAlerts(role === 'patient' || role === 'ophthalmologist' ? userId : null);
  useAnnouncementAlerts({ listen: role === 'patient', toast: true });
  useAdminAlerts(role === 'admin');

  useEffect(() => {
    if (!userId || (role !== 'patient' && role !== 'ophthalmologist')) {
      setUnreadMessages(0);
      return undefined;
    }

    let cancelled = false;
    const loadUnread = async () => {
      try {
        const total = await fetchTotalUnreadCount(supabase, userId);
        if (!cancelled) setUnreadMessages(total);
      } catch {
        if (!cancelled) setUnreadMessages(0);
      }
    };

    reloadBadgesRef.current = loadUnread;
    loadUnread();
    const channel = supabase
      .channel(`sidebar_unread_${userId}`)
      .on(
        'postgres_changes',
        { event: '*', schema: 'public', table: 'messages', filter: `receiver_id=eq.${userId}` },
        () => loadUnread()
      )
      .subscribe();

    return () => {
      cancelled = true;
      reloadBadgesRef.current = null;
      supabase.removeChannel(channel);
    };
  }, [userId, role]);

  useEffect(() => {
    if (!userId || role !== 'admin') {
      setNewEnquiries(0);
      setNewFeedback(0);
      setPendingApprovals(0);
      return undefined;
    }

    let cancelled = false;
    const loadAdminBadges = async () => {
      const [enquiryResult, feedbackResult, pendingResult] = await Promise.all([
        supabase.from('enquiries').select('id, status'),
        supabase.from('feedback').select('id, status'),
        supabase.from('profiles').select('id', { count: 'exact', head: true }).eq('approval_status', 'pending'),
      ]);
      if (cancelled) return;
      if (!enquiryResult.error) setNewEnquiries(countNewEnquiries(enquiryResult.data));
      if (!feedbackResult.error) setNewFeedback((feedbackResult.data || []).filter(isNewFeedbackRow).length);
      if (!pendingResult.error) setPendingApprovals(pendingResult.count || 0);
    };

    reloadBadgesRef.current = loadAdminBadges;
    loadAdminBadges();
    const channel = supabase
      .channel(`sidebar_admin_badges_${userId}`)
      .on('postgres_changes', { event: '*', schema: 'public', table: 'enquiries' }, () => loadAdminBadges())
      .on('postgres_changes', { event: '*', schema: 'public', table: 'feedback' }, () => loadAdminBadges())
      .on('postgres_changes', { event: '*', schema: 'public', table: 'profiles' }, () => loadAdminBadges())
      .subscribe();

    return () => {
      cancelled = true;
      reloadBadgesRef.current = null;
      supabase.removeChannel(channel);
    };
  }, [userId, role]);

  useEffect(() => {
    if (reloadBadgesRef.current) reloadBadgesRef.current();
  }, [location.pathname]);

  useEffect(() => {
    const fetchUserData = async () => {
      if (!user || !role) return;

      const profileName = profile?.display_name
        ? (role === 'ophthalmologist' ? profile.display_name : formatDisplayName(profile.display_name))
        : '';

      try {
        if (role === 'admin') {
          const meta = user.user_metadata || {};
          setUserFirstName(formatEachWord(meta.firstNames || meta.first_name || ''));
          setUserLastName(formatEachWord(meta.lastName || meta.last_name || ''));
          setUserDisplayName(
            buildWelcomeName({ role: 'admin', user, profile }) ||
            user.email?.split('@')[0] ||
            'Admin'
          );
          return;
        }

        const tableName = role === 'patient' ? 'patients' : role === 'ophthalmologist' ? 'ophthalmologists' : null;
        if (!tableName) {
          setUserDisplayName(profileName || user.email?.split('@')[0] || 'User');
          return;
        }

        const columns = role === 'patient' ? 'title, initials, first_name, last_name' : 'first_name, last_name';
        const { data, error } = await supabase
          .from(tableName)
          .select(columns)
          .eq('id', user.id)
          .maybeSingle();

        if (error) throw error;

        if (data) {
          const firstNames = formatEachWord(data.first_name || '');
          const lastName = formatEachWord(data.last_name || '');
          setUserFirstName(firstNames);
          setUserLastName(lastName);
        } else if (profileName) {
          const parts = profileName.replace(/^dr\.?\s+/i, '').split(' ').filter(Boolean);
          setUserFirstName(parts[0] || '');
          setUserLastName(parts.length > 1 ? parts[parts.length - 1] : '');
        }

        if (role === 'patient') {
          setUserDisplayName(
            buildPatientDisplayName(data, profileName) ||
            profileName ||
            user.email?.split('@')[0] ||
            'Patient'
          );
        } else if (role === 'ophthalmologist') {
          setUserDisplayName(
            buildWelcomeName({
              role: 'ophthalmologist',
              user,
              profile,
              person: data,
            }) ||
            user.email?.split('@')[0] ||
            'Ophthalmologist'
          );
        }
      } catch {
        setUserDisplayName(
          profileName ||
          profile?.display_name ||
          user.email?.split('@')[0] ||
          'User'
        );
      }
    };

    fetchUserData();
  }, [user, role, profile]);

  const toggleSidebar = () => {
    setIsOpen(!isOpen);
  };
  
  const handleSignOut = async () => {
    const destination =
      role === 'ophthalmologist' ? '/ophthalmologist-signin'
        : role === 'patient' ? '/patient-signin'
          : role === 'admin' ? '/admin-signin'
            : '/welcome';
    setIsOpen(false);
    await Promise.resolve(signout()).catch(() => {});
    navigate(destination, { replace: true });
  };

  // Don't show sidebar on auth pages
  if (['/welcome', '/select-role', '/reset', '/reset-password',
       '/patient-signup', '/patient-signin', '/patient-auth',
       '/ophthalmologist-signup', '/ophthalmologist-signin', '/ophthalmologist-auth',
       '/admin-signup', '/admin-signin', '/admin-auth',
       '/about', '/contact', '/verify-email', '/unauthorized'].includes(location.pathname)) {
    return null;
  }

  const theme = {
    primary: '#2c7da0',
    secondary: '#1d5d7e',
    lightBlue: '#e8f4f8',
    background: '#f0f4f8',
    cardBackground: '#ffffff',
    textDark: '#2d3436',
    textLight: '#ffffff',
    border: '#dee2e6',
    hover: 'rgba(44, 125, 160, 0.1)',
  };

  const patientItems = [
    { path: '/patient-dashboard', label: 'Dashboard', icon: <FaEye style={{ color: theme.primary }} /> },
    { path: '/patient/profile', label: 'My Profile', icon: <FaUser style={{ color: theme.primary }} /> },
    { path: '/book-appointment', label: 'Book Appointment', icon: <FaCalendar style={{ color: theme.primary }} /> },
    { path: '/patient/appointments', label: 'My Appointments', icon: <FaCalendar style={{ color: theme.primary }} /> },
    { path: '/patient/scans', label: 'My Eye Scans', icon: <FaMicroscope style={{ color: theme.primary }} /> },
    { path: '/patient/reports', label: 'My Reports', icon: <FaFileAlt style={{ color: theme.primary }} /> },
    { path: '/patient/chat', label: 'Chat with Ophthalmologists', icon: <FaComments style={{ color: theme.primary }} /> },
    { path: '/patient/chatbot', label: 'AI Eye Care Assistant', icon: <FaRobot style={{ color: theme.primary }} /> },
    { path: '/patient/announcements', label: 'Announcements', icon: <FaBell style={{ color: theme.primary }} /> },
    { path: '/patient/feedback', label: 'Give Feedback', icon: <FaStar style={{ color: theme.primary }} /> },
  ];

  const ophthalmologistItems = [
    { path: '/ophthalmologist-dashboard', label: 'Dashboard', icon: <FaEye style={{ color: theme.primary }} /> },
    { path: '/ophthalmologist/appointments', label: 'Appointment Scheduling', icon: <FaCalendar style={{ color: theme.primary }} /> },
    { path: '/ophthalmologist/patients', label: 'Patient Records', icon: <FaUsers style={{ color: theme.primary }} /> },
    { path: '/ophthalmologist/chat', label: 'Patient Messages', icon: <FaComments style={{ color: theme.primary }} /> },
    { path: '/ophthalmologist/upload-scan', label: 'Upload Eye Scan', icon: <FaMicroscope style={{ color: theme.primary }} /> },
    { path: '/ophthalmologist/ai-analysis', label: 'AI Analysis Results', icon: <FaBrain style={{ color: theme.primary }} /> },
    { path: '/ophthalmologist/diagnose', label: 'Provide Diagnosis', icon: <FaStethoscope style={{ color: theme.primary }} /> },
    { path: '/ophthalmologist/analytics', label: 'Analytics & Reports', icon: <FaChartBar style={{ color: theme.primary }} /> },
  ];

  const adminItems = [
    { path: '/admin-dashboard', label: 'Dashboard', icon: <FaEye style={{ color: theme.primary }} /> },
    { path: '/admin/appointments', label: 'All Appointments', icon: <FaCalendar style={{ color: theme.primary }} /> },
    { path: '/admin/enquiries', label: 'Enquiries', icon: <FaComments style={{ color: theme.primary }} />, badgeKey: 'enquiries' },
    { path: '/admin/feedback', label: 'Feedback', icon: <FaStar style={{ color: theme.primary }} />, badgeKey: 'feedback' },
    { path: '/admin/reports', label: 'Analytics', icon: <FaChartBar style={{ color: theme.primary }} /> },
    { path: '/admin/announcements', label: 'Announcements', icon: <FaBullhorn style={{ color: theme.primary }} /> },
    { path: '/admin/manage-users', label: 'Manage Users', icon: <FaUsers style={{ color: theme.primary }} />, badgeKey: 'pending' },
  ];

  const getSidebarItems = () => {
    switch (role) {
      case 'admin':
        return adminItems;
      case 'ophthalmologist':
        return ophthalmologistItems;
      case 'patient':
        return patientItems;
      default:
        return [];
    }
  };

  const sidebarItems = getSidebarItems();

  const getRoleDisplayName = () => {
    if (role === 'ophthalmologist') return 'Ophthalmologist';
    if (role === 'patient') return 'Patient';
    if (role === 'admin') return 'Administrator';
    return role || 'User';
  };

  const getInitials = () => {
    if (userFirstName && userLastName) {
      const firstInitial = userFirstName.charAt(0).toUpperCase();
      const lastInitial = userLastName.charAt(0).toUpperCase();
      return `${firstInitial}${lastInitial}`.toUpperCase();
    }
    if (userFirstName) {
      return userFirstName.charAt(0).toUpperCase();
    }
    return <FaEye size={32} />;
  };

  return (
    <>
      <button
        type="button"
        onClick={toggleSidebar}
        className="sidebar-toggle"
        aria-label={isOpen ? 'Close menu' : 'Open menu'}
        aria-expanded={isOpen}
        style={{
          position: 'fixed',
          top: '15px',
          left: '15px',
          zIndex: 1001,
          background: `linear-gradient(135deg, ${theme.primary}, ${theme.secondary})`,
          color: 'white',
          border: 'none',
          borderRadius: '50px',
          padding: '10px 15px',
          cursor: 'pointer',
          display: 'flex',
          alignItems: 'center',
          justifyContent: 'center',
          boxShadow: '0 4px 8px rgba(0,0,0,0.2)',
          fontWeight: '600',
        }}
      >
        <FaBars size={18} style={{ marginRight: '8px' }} />
        Menu
      </button>

      {isOpen && (
        <div
          className="sidebar-overlay"
          onClick={toggleSidebar}
          aria-hidden="true"
          style={{
            position: 'fixed',
            top: 0,
            left: 0,
            right: 0,
            bottom: 0,
            backgroundColor: 'rgba(0,0,0,0.5)',
            zIndex: 999,
          }}
        />
      )}

      <aside
        className="file-sidebar"
        aria-label={`${getRoleDisplayName()} menu`}
        aria-hidden={!isOpen}
        inert={!isOpen ? true : undefined}
        style={{
          position: 'fixed',
          top: 0,
          left: isOpen ? 0 : '-280px',
          height: '100vh',
          width: '280px',
          backgroundColor: theme.cardBackground,
          color: theme.textDark,
          transition: 'left 0.3s ease',
          zIndex: 1000,
          overflow: 'hidden',
          boxShadow: '2px 0 10px rgba(0,0,0,0.1)',
          display: 'flex',
          flexDirection: 'column',
          boxSizing: 'border-box',
        }}
      >
        <button
          type="button"
          onClick={toggleSidebar}
          aria-label="Close menu"
          style={{
            position: 'absolute',
            top: '15px',
            right: '15px',
            backgroundColor: 'transparent',
            color: theme.textDark,
            border: 'none',
            cursor: 'pointer',
            padding: '5px',
          }}
        >
          <FaTimes size={20} />
        </button>

        <div
          style={{
            padding: '25px 20px',
            borderBottom: `1px solid ${theme.border}`,
            textAlign: 'center',
            background: `linear-gradient(135deg, ${theme.primary}, ${theme.secondary})`,
            color: theme.textLight,
          }}
        >
          <div
            style={{
              width: '70px',
              height: '70px',
              borderRadius: '50%',
              backgroundColor: theme.textLight,
              display: 'flex',
              alignItems: 'center',
              justifyContent: 'center',
              margin: '0 auto 15px',
              fontSize: '1.8rem',
              color: theme.primary,
              fontWeight: 'bold',
              boxShadow: '0 4px 8px rgba(0,0,0,0.1)',
            }}
          >
            {typeof getInitials() === 'string' ? (
              <span style={{ fontSize: '1.5rem', fontWeight: 'bold' }}>{getInitials()}</span>
            ) : (
              getInitials()
            )}
          </div>
          <h4 style={{ margin: '0 0 5px 0', fontSize: '1.1rem', fontWeight: '600' }}>
            {userDisplayName}
          </h4>
          <p style={{ margin: 0, opacity: 0.9, textTransform: 'capitalize', fontSize: '0.9rem' }}>
            {getRoleDisplayName()}
          </p>
        </div>

        <nav
          id="ds-sidebar-nav"
          aria-label="Pages"
          style={{
            padding: '12px 0',
            flex: 1,
            minHeight: 0,
            overflowY: 'auto',
            WebkitOverflowScrolling: 'touch',
          }}
        >
          <ul style={{ listStyle: 'none', padding: 0, margin: 0 }}>
            {sidebarItems.map((item) => {
              const isChatLink =
                item.path === '/patient/chat' || item.path === '/ophthalmologist/chat';
              const badgeCount =
                item.badgeKey === 'enquiries'
                  ? newEnquiries
                  : item.badgeKey === 'feedback'
                    ? newFeedback
                    : item.badgeKey === 'pending'
                      ? pendingApprovals
                      : isChatLink
                        ? unreadMessages
                        : 0;
              return (
              <li key={item.path}>
                <Link
                  to={item.path}
                  onClick={() => setIsOpen(false)}
                  aria-current={location.pathname === item.path ? 'page' : undefined}
                  style={{
                    display: 'flex',
                    alignItems: 'center',
                    padding: '12px 20px',
                    color: location.pathname === item.path ? theme.primary : theme.textDark,
                    textDecoration: 'none',
                    backgroundColor: location.pathname === item.path ? theme.hover : 'transparent',
                    borderLeft: location.pathname === item.path ? `4px solid ${theme.primary}` : '4px solid transparent',
                    fontWeight: location.pathname === item.path ? '600' : 'normal',
                    fontSize: '0.9rem',
                  }}
                >
                  <span aria-hidden="true" style={{ marginRight: '12px', display: 'flex', alignItems: 'center', position: 'relative' }}>
                    {item.icon}
                  </span>
                  <span style={{ flex: 1 }}>{item.label}</span>
                  <UnreadBadge count={badgeCount} />
                </Link>
              </li>
              );
            })}
          </ul>
        </nav>

        <div style={{ flexShrink: 0, borderTop: `1px solid ${theme.border}`, background: theme.cardBackground }}>
          <button
            type="button"
            onClick={handleSignOut}
            aria-label="Log out"
            style={{
              display: 'flex',
              alignItems: 'center',
              width: '100%',
              padding: '14px 20px',
              cursor: 'pointer',
              color: theme.textDark,
              background: 'none',
              border: 'none',
              borderLeft: '4px solid transparent',
              fontSize: '0.9rem',
              textAlign: 'left',
            }}
          >
            <span aria-hidden="true" style={{ marginRight: '12px', display: 'flex', alignItems: 'center' }}>
              <FaSignOutAlt style={{ color: theme.primary }} />
            </span>
            Logout
          </button>
          <div style={{
            padding: '4px 0 14px',
            textAlign: 'center',
            color: theme.textDark,
            opacity: 0.6,
            fontSize: '0.7rem',
          }}>
            DeepSight AI Eye Care
          </div>
        </div>
      </aside>

      <style>
        {`
          @media (min-width: 768px) {
            .app {
              margin-left: ${isOpen ? '280px' : '0'};
              transition: margin-left 0.3s ease;
            }
            .sidebar-overlay {
              display: none;
            }
          }
          @media (max-width: 767px) {
            .app {
              padding-top: 60px;
            }
          }
        `}
      </style>
    </>
  );
}

export default FileSidebar;
