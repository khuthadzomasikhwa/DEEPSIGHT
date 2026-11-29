import React, { useState, useEffect, useCallback } from 'react';
import { useAuth } from '../../contexts/AuthProvider';
import { useNavigate } from 'react-router-dom';
import { supabase } from '../../supabase/client';
import {
  FaUsers, FaCalendarAlt, FaChartBar, FaBell, FaSignOutAlt,
  FaEnvelope, FaStar, FaUserShield, FaHourglassHalf
} from 'react-icons/fa';
import { canAdminWrite, getAdminSubRole } from '../../utils/adminPermissions';
import UnreadBadge from '../common/UnreadBadge';
import { countNewEnquiries } from '../../utils/enquiryStatus';
import {
  adminSurnameFromMeta,
  buildOfficialDisplayName,
  buildWelcomeName,
  PERSON_TITLE_OPTIONS,
} from '../../utils/formatDisplayName';
import { getFriendlyErrorMessage } from '../../utils/friendlyMessages';
import { useToast } from '../common/ToastContainer';

const isNewFeedbackRow = (f) => !f.status || String(f.status).toLowerCase() === 'new';

export function AdminDashboard() {
  const { currentUser, profile, user, logout, refreshUserData } = useAuth();
  const navigate = useNavigate();
  const { addToast } = useToast();
  const canWrite = canAdminWrite(profile, user || currentUser);
  const adminSubRole = getAdminSubRole(profile, user || currentUser);
  const userId = currentUser?.id;

  const [stats, setStats] = useState({
    totalUsers: 0,
    totalAppointments: 0,
    newEnquiries: 0,
    newFeedback: 0,
    pendingApprovals: 0,
  });
  const [loading, setLoading] = useState(true);
  const [statsError, setStatsError] = useState('');
  const [chosenTitle, setChosenTitle] = useState('');
  const [savingTitle, setSavingTitle] = useState(false);

  const authUser = currentUser || user;
  const meta = authUser?.user_metadata || {};
  const needsTitle = !String(meta.title || '').trim();
  const titlePreview = buildOfficialDisplayName({
    title: chosenTitle,
    initials: meta.initials || '',
    lastName: adminSurnameFromMeta(meta) || meta.lastName || meta.last_name || '',
  });

  const fetchStats = useCallback(async () => {
    if (!userId) return;
    try {
      const [
        { count: totalUsers, error: usersError },
        { count: totalAppointments, error: appointmentsError },
        { data: enquiryRows, error: enquiriesError },
        { data: feedbackRows, error: feedbackError },
        { count: pendingApprovals, error: pendingError },
      ] = await Promise.all([
        supabase.from('profiles').select('id', { count: 'exact', head: true }),
        supabase.from('appointments').select('id', { count: 'exact', head: true }),
        supabase.from('enquiries').select('id, status'),
        supabase.from('feedback').select('id, status'),
        supabase.from('profiles').select('id', { count: 'exact', head: true }).eq('approval_status', 'pending'),
      ]);

      if (usersError) throw usersError;
      if (appointmentsError) throw appointmentsError;
      if (enquiriesError) throw enquiriesError;
      if (feedbackError) throw feedbackError;

      setStats({
        totalUsers: totalUsers || 0,
        totalAppointments: totalAppointments || 0,
        newEnquiries: countNewEnquiries(enquiryRows),
        newFeedback: (feedbackRows || []).filter(isNewFeedbackRow).length,
        pendingApprovals: pendingError ? 0 : pendingApprovals || 0,
      });
      setStatsError('');
    } catch (error) {
      setStatsError(getFriendlyErrorMessage(error, 'Some dashboard numbers could not be loaded. Please refresh the page.'));
    } finally {
      setLoading(false);
    }
  }, [userId]);

  useEffect(() => {
    if (!userId) return undefined;
    fetchStats();
    const channel = supabase
      .channel(`admin_dashboard_${userId}`)
      .on('postgres_changes', { event: '*', schema: 'public', table: 'enquiries' }, () => fetchStats())
      .on('postgres_changes', { event: '*', schema: 'public', table: 'feedback' }, () => fetchStats())
      .on('postgres_changes', { event: '*', schema: 'public', table: 'profiles' }, () => fetchStats())
      .subscribe();
    return () => {
      supabase.removeChannel(channel);
    };
  }, [userId, fetchStats]);

  const handleSignOut = async () => {
    await Promise.resolve(logout()).catch(() => {});
    window.location.href = '/admin-signin';
  };

  const getDisplayName = () => {
    const name = buildWelcomeName({
      role: 'admin',
      user: currentUser || user,
      profile,
    });
    if (name) return name;
    if (currentUser?.email) return currentUser.email.split('@')[0];
    return 'Administrator';
  };

  const saveAdminTitle = async () => {
    if (!chosenTitle) {
      addToast('Please select a title', 'error');
      return;
    }
    const initials = String(meta.initials || '').trim();
    const surname = adminSurnameFromMeta(meta) || meta.lastName || meta.last_name || '';
    const displayName = buildOfficialDisplayName({
      title: chosenTitle,
      initials,
      lastName: surname,
    });
    setSavingTitle(true);
    try {
      const { error: authError } = await supabase.auth.updateUser({
        data: {
          title: chosenTitle,
          lastName: surname,
          displayName,
        },
      });
      if (authError) throw authError;
      if (authUser?.id) {
        await supabase.from('profiles').update({ display_name: displayName }).eq('id', authUser.id);
      }
      await refreshUserData?.();
      addToast(`Saved. You will now be greeted as ${displayName}.`, 'success');
    } catch (err) {
      addToast(getFriendlyErrorMessage(err, 'Could not save your title. Please try again.'), 'error');
    } finally {
      setSavingTitle(false);
    }
  };

  const getAdminRoleName = () => {
    switch (adminSubRole) {
      case 'super_admin':
        return 'Super Administrator';
      case 'viewer':
        return 'Viewer';
      default:
        return 'Administrator';
    }
  };

  const quickActions = [
    {
      icon: FaUsers,
      label: 'Manage Users',
      path: '/admin/manage-users',
      color: '#2c7da0',
      description: canWrite ? 'Approve, deactivate, or reactivate users' : 'View users (read-only)',
      badge: stats.pendingApprovals,
    },
    {
      icon: FaCalendarAlt,
      label: 'All Appointments',
      path: '/admin/appointments',
      color: '#2c7da0',
      description: 'View all clinic bookings',
    },
    {
      icon: FaEnvelope,
      label: 'Enquiries',
      path: '/admin/enquiries',
      color: '#2c7da0',
      description: canWrite ? 'Handle patient enquiries' : 'View enquiries (read-only)',
      badge: stats.newEnquiries,
    },
    {
      icon: FaStar,
      label: 'Feedback',
      path: '/admin/feedback',
      color: '#2c7da0',
      description: canWrite ? 'Manage patient feedback' : 'View feedback (read-only)',
      badge: stats.newFeedback,
    },
    {
      icon: FaChartBar,
      label: 'Analytics',
      path: '/admin/reports',
      color: '#2c7da0',
      description: 'View system analytics and reports',
    },
    {
      icon: FaBell,
      label: 'Announcements',
      path: '/admin/announcements',
      color: '#2c7da0',
      description: canWrite ? 'Post announcements' : 'View announcements (read-only)',
    },
  ];

  const deepSightBlue = '#2c7da0';
  const deepSightRed = '#e74c3c';

  if (loading) {
    return (
      <div style={{ minHeight: '100vh', backgroundColor: '#f0f4f8', display: 'flex', alignItems: 'center', justifyContent: 'center' }}>
        <div style={{ textAlign: 'center' }}>
          <div style={{ width: '50px', height: '50px', border: `4px solid ${deepSightBlue}`, borderTopColor: 'transparent', borderRadius: '50%', animation: 'spin 1s linear infinite', margin: '0 auto' }} />
          <p style={{ marginTop: '1rem', color: '#636e72' }}>Loading dashboard...</p>
        </div>
        <style>{`@keyframes spin { 0% { transform: rotate(0deg); } 100% { transform: rotate(360deg); } }`}</style>
      </div>
    );
  }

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
            <FaUserShield size={35} color="white" />
          </div>
          <h1 style={{ color: '#2d3436', fontSize: '2rem', marginBottom: '0.5rem' }}>Admin Dashboard</h1>
          <p style={{ color: '#636e72' }}>Welcome back, {getDisplayName()}!</p>
          <p style={{ color: '#8aaab8', fontSize: '0.85rem', marginTop: '0.25rem' }}>
            Role: {getAdminRoleName()}
          </p>
          {!canWrite && (
            <p style={{
              marginTop: '0.75rem',
              display: 'inline-block',
              backgroundColor: '#fff3cd',
              color: '#856404',
              padding: '8px 14px',
              borderRadius: '8px',
              fontSize: '0.85rem',
              fontWeight: 600,
            }}>
              Viewer access — view only, no changes allowed
            </p>
          )}
        </div>

        {needsTitle && (
          <div style={{
            backgroundColor: 'white',
            border: '1px solid #c5e4f1',
            borderRadius: '12px',
            padding: '1.1rem 1.25rem',
            marginBottom: '1.5rem',
            boxShadow: '0 2px 8px rgba(0,0,0,0.04)',
          }}>
            <p style={{ margin: '0 0 0.35rem', fontWeight: 700, color: '#2d3436' }}>
              Choose your title
            </p>
            <p style={{ margin: '0 0 0.85rem', color: '#636e72', fontSize: '0.92rem' }}>
              Admin accounts created before title was required can set it here once. This is how we greet you.
            </p>
            <div style={{ display: 'flex', flexWrap: 'wrap', gap: '0.75rem', alignItems: 'center' }}>
              <select
                value={chosenTitle}
                onChange={(e) => setChosenTitle(e.target.value)}
                style={{
                  padding: '0.7rem 0.85rem',
                  borderRadius: '8px',
                  border: '1px solid #ddd',
                  fontSize: '1rem',
                  minWidth: '180px',
                }}
              >
                <option value="">Select title</option>
                {PERSON_TITLE_OPTIONS.map((option) => (
                  <option key={option} value={option}>{option}</option>
                ))}
              </select>
              <button
                type="button"
                onClick={saveAdminTitle}
                disabled={savingTitle || !chosenTitle}
                style={{
                  backgroundColor: deepSightBlue,
                  color: 'white',
                  border: 'none',
                  borderRadius: '8px',
                  padding: '0.7rem 1.1rem',
                  fontWeight: 600,
                  cursor: savingTitle || !chosenTitle ? 'not-allowed' : 'pointer',
                  opacity: savingTitle || !chosenTitle ? 0.7 : 1,
                }}
              >
                {savingTitle ? 'Saving…' : 'Save title'}
              </button>
              {chosenTitle && titlePreview && (
                <span style={{ color: '#1d5d7e', fontWeight: 600 }}>
                  Preview: Welcome back, {titlePreview}!
                </span>
              )}
            </div>
          </div>
        )}

        {statsError && (
          <div style={{ backgroundColor: '#f8d7da', color: '#721c24', padding: '12px 16px', borderRadius: '10px', marginBottom: '1.5rem', textAlign: 'center' }}>
            {statsError}
          </div>
        )}

        {(stats.pendingApprovals > 0 || stats.newEnquiries > 0 || stats.newFeedback > 0) && (
          <div style={{ display: 'grid', gap: '0.75rem', marginBottom: '1.5rem' }}>
            {stats.pendingApprovals > 0 && (
              <button
                type="button"
                onClick={() => navigate('/admin/manage-users')}
                style={adminBannerStyle('#fff3e0', '#ffcc80')}
              >
                <FaHourglassHalf color="#e65100" />
                <span style={{ color: '#8a3b00', fontWeight: 600 }}>
                  {stats.pendingApprovals} account{stats.pendingApprovals === 1 ? '' : 's'} waiting for approval.
                </span>
              </button>
            )}
            {stats.newEnquiries > 0 && (
              <button
                type="button"
                onClick={() => navigate('/admin/enquiries')}
                style={adminBannerStyle('#eff6ff', '#93c5fd')}
              >
                <FaEnvelope color="#1d4ed8" />
                <span style={{ color: '#1e3a8a', fontWeight: 600 }}>
                  {stats.newEnquiries} new enquir{stats.newEnquiries === 1 ? 'y' : 'ies'} need a response.
                </span>
              </button>
            )}
            {stats.newFeedback > 0 && (
              <button
                type="button"
                onClick={() => navigate('/admin/feedback')}
                style={adminBannerStyle('#fff8e7', '#f6d98a')}
              >
                <FaStar color="#b7791f" />
                <span style={{ color: '#7c4a03', fontWeight: 600 }}>
                  {stats.newFeedback} new feedback item{stats.newFeedback === 1 ? '' : 's'} to review.
                </span>
              </button>
            )}
          </div>
        )}

        <div style={{ marginBottom: '2rem' }}>
          <h2 style={{ fontSize: '1.5rem', color: '#2d3436', marginBottom: '1rem', paddingLeft: '0.5rem' }}>
            System Overview
          </h2>
          <div style={{
            display: 'grid',
            gridTemplateColumns: 'repeat(auto-fit, minmax(200px, 1fr))',
            gap: '1rem'
          }}>
            <div style={statCardStyle}>
              <FaUsers size={32} color={deepSightBlue} style={{ marginBottom: '0.5rem' }} />
              <h3 style={{ fontSize: '1.8rem', margin: 0, color: '#2d3436' }}>{stats.totalUsers}</h3>
              <p style={{ color: '#666', margin: 0 }}>Total Users</p>
            </div>
            <div style={statCardStyle}>
              <FaCalendarAlt size={32} color={deepSightBlue} style={{ marginBottom: '0.5rem' }} />
              <h3 style={{ fontSize: '1.8rem', margin: 0, color: '#2d3436' }}>{stats.totalAppointments}</h3>
              <p style={{ color: '#666', margin: 0 }}>Appointments</p>
            </div>
            <div style={{ ...statCardStyle, position: 'relative' }}>
              <FaEnvelope size={32} color={deepSightBlue} style={{ marginBottom: '0.5rem' }} />
              <h3 style={{ fontSize: '1.8rem', margin: 0, color: '#2d3436' }}>{stats.newEnquiries}</h3>
              <p style={{ color: '#666', margin: 0 }}>New Enquiries</p>
              <UnreadBadge count={stats.newEnquiries} style={{ position: 'absolute', top: 10, right: 10 }} />
            </div>
            <div style={{ ...statCardStyle, position: 'relative' }}>
              <FaStar size={32} color={deepSightBlue} style={{ marginBottom: '0.5rem' }} />
              <h3 style={{ fontSize: '1.8rem', margin: 0, color: '#2d3436' }}>{stats.newFeedback}</h3>
              <p style={{ color: '#666', margin: 0 }}>New Feedback</p>
              <UnreadBadge count={stats.newFeedback} style={{ position: 'absolute', top: 10, right: 10 }} />
            </div>
            <div style={{ ...statCardStyle, position: 'relative', cursor: 'pointer' }} onClick={() => navigate('/admin/manage-users')}>
              <FaHourglassHalf size={32} color={deepSightBlue} style={{ marginBottom: '0.5rem' }} />
              <h3 style={{ fontSize: '1.8rem', margin: 0, color: '#2d3436' }}>{stats.pendingApprovals}</h3>
              <p style={{ color: '#666', margin: 0 }}>Pending Approvals</p>
              <UnreadBadge count={stats.pendingApprovals} style={{ position: 'absolute', top: 10, right: 10 }} />
            </div>
          </div>
        </div>

        <div style={{ marginBottom: '2rem' }}>
          <h2 style={{ fontSize: '1.5rem', color: '#2d3436', marginBottom: '1rem', paddingLeft: '0.5rem' }}>
            Quick Actions
          </h2>
          <div style={{
            display: 'grid',
            gridTemplateColumns: 'repeat(auto-fit, minmax(220px, 1fr))',
            gap: '1rem'
          }}>
            {quickActions.map((action) => (
              <button
                key={action.path + action.label}
                type="button"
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
                  textAlign: 'center',
                  position: 'relative'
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
                  {action.badge > 0 && (
                    <UnreadBadge
                      count={action.badge}
                      style={{ position: 'absolute', top: -8, right: -14 }}
                    />
                  )}
                </div>
                <span style={{ color: '#2d3436', fontWeight: '600', marginBottom: '0.25rem' }}>{action.label}</span>
                <small style={{ color: '#999', fontSize: '0.7rem' }}>{action.description}</small>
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
              type="button"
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

const statCardStyle = {
  backgroundColor: 'white',
  borderRadius: '16px',
  padding: '1.5rem',
  textAlign: 'center',
  boxShadow: '0 2px 10px rgba(0,0,0,0.05)',
};

const adminBannerStyle = (background, border) => ({
  width: '100%',
  textAlign: 'left',
  background,
  border: `1px solid ${border}`,
  borderRadius: '12px',
  padding: '1rem 1.1rem',
  cursor: 'pointer',
  display: 'flex',
  alignItems: 'center',
  gap: '0.75rem',
});
