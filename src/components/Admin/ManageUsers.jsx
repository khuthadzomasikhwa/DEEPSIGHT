import React, { useState, useEffect, useCallback } from "react";
import { useAuth } from '../../contexts/AuthProvider';
import { supabase } from "../../supabase/client";
import { useNavigate } from "react-router-dom";
import { FaArrowLeft, FaUsers, FaSearch, FaSync, FaUserCheck, FaUserTimes, FaShieldAlt, FaUserMd, FaUser, FaCheck, FaTimes, FaHourglassHalf } from "react-icons/fa";
import { canAdminWrite } from '../../utils/adminPermissions';
import AdminReadOnlyBanner from './AdminReadOnlyBanner';
import ConfirmDialog from '../common/ConfirmDialog';
import { useToast } from '../common/ToastContainer';
import { getFriendlyErrorMessage } from '../../utils/friendlyMessages';
import { personName } from '../../utils/personNames';
import { isDeactivatedStatus } from '../../utils/statusLabels';

const PROFILE_COLUMN_SETS = [
  'id, email, role, display_name, status, approval_status, admin_role, staff_number, created_at, deactivated_at',
  'id, email, role, display_name, status, approval_status, admin_role, created_at, deactivated_at',
  'id, email, role, display_name, status, created_at',
];
const DOCTOR_COLUMN_SETS = [
  'id, first_name, last_name, specialization, phone, registration_number',
  'id, first_name, last_name, specialization, phone',
];

const ACCESS_ERROR = 'Could not update this account. Please try again.';
const RPC_MISSING = 'This action needs the latest database update. Please ask the system owner to run it, then try again.';

const selectWithFallback = async (table, columnSets, orderBy) => {
  const build = (cols) => {
    const query = supabase.from(table).select(cols);
    return orderBy ? query.order(orderBy, { ascending: false }) : query;
  };
  let result;
  for (const cols of columnSets) {
    result = await build(cols);
    if (!result.error) return result;
  }
  return result;
};

const friendlyAccessError = (error) => {
  const msg = String(error?.message || '').toLowerCase();
  if (error?.code === 'PGRST202' || msg.includes('could not find the function')) return RPC_MISSING;
  return getFriendlyErrorMessage(error, ACCESS_ERROR);
};

const adminLevelLabel = (level) => {
  if (level === 'super_admin') return 'Super Admin';
  if (level === 'viewer') return 'Viewer (read-only)';
  return 'Level not set';
};

const formatDate = (value) => {
  if (!value) return '';
  const d = new Date(value);
  return Number.isNaN(d.getTime()) ? '' : d.toLocaleDateString('en-ZA', { year: 'numeric', month: 'short', day: 'numeric' });
};

export function ManageUsers() {
  const { currentUser, profile, user } = useAuth();
  const navigate = useNavigate();
  const { addToast } = useToast();
  const canWrite = canAdminWrite(profile, user || currentUser);
  const [users, setUsers] = useState([]);
  const [loading, setLoading] = useState(true);
  const [loadError, setLoadError] = useState("");
  const [searchTerm, setSearchTerm] = useState("");
  const [view, setView] = useState("all");
  const [busyId, setBusyId] = useState(null);
  const [confirm, setConfirm] = useState(null);

  const deepSightBlue = "#2c7da0";
  const deepSightBlueDark = "#1d5d7e";
  const deepSightGreen = "#27ae60";
  const deepSightRed = "#e74c3c";
  const deepSightOrange = "#f39c12";
  const deepSightTeal = "#1abc9c";
  const deepSightLight = "#f0f4f8";

  const fetchUsers = useCallback(async () => {
    setLoading(true);
    setLoadError("");
    try {
      const [profilesRes, patientsRes, doctorsRes] = await Promise.all([
        selectWithFallback('profiles', PROFILE_COLUMN_SETS, 'created_at'),
        supabase.from('patients').select('id, first_name, last_name, phone'),
        selectWithFallback('ophthalmologists', DOCTOR_COLUMN_SETS),
      ]);

      if (profilesRes.error) throw profilesRes.error;
      if (patientsRes.error) throw patientsRes.error;
      if (doctorsRes.error) throw doctorsRes.error;

      const patientsById = new Map((patientsRes.data || []).map((p) => [p.id, p]));
      const doctorsById = new Map((doctorsRes.data || []).map((d) => [d.id, d]));

      const usersList = (profilesRes.data || []).map((p) => {
        const extra =
          p.role === 'patient' ? patientsById.get(p.id)
            : p.role === 'ophthalmologist' ? doctorsById.get(p.id)
              : null;
        return {
          id: p.id,
          email: p.email,
          role: p.role,
          display_name: p.display_name,
          deactivated: isDeactivatedStatus(p.status),
          approval_status: String(p.approval_status || 'approved').toLowerCase(),
          admin_role: p.role === 'admin' ? p.admin_role || null : null,
          staff_number: p.role === 'admin' ? String(p.staff_number || '').trim() : '',
          created_at: p.created_at,
          deactivated_at: p.deactivated_at,
          first_name: extra?.first_name || '',
          last_name: extra?.last_name || '',
          phone: extra?.phone || '',
          specialization: extra?.specialization || '',
          registration_number: extra?.registration_number || '',
          name: personName(
            { first_name: extra?.first_name, last_name: extra?.last_name, display_name: p.display_name },
            p.email || '—'
          ),
        };
      });

      setUsers(usersList);
    } catch (error) {
      setLoadError(getFriendlyErrorMessage(error, 'Could not load users. Please refresh and try again.'));
    } finally {
      setLoading(false);
    }
  }, []);

  useEffect(() => {
    fetchUsers();
  }, [fetchUsers]);

  const isSelf = (u) => u.id === currentUser?.id;
  const isPending = (u) => u.approval_status === 'pending';
  const isRejected = (u) => u.approval_status === 'rejected';
  const isActive = (u) => !u.deactivated && u.approval_status === 'approved';

  const openAction = (u, action) => {
    if (!canWrite) {
      addToast('Viewer accounts can only view users. Changes are not allowed.', 'warning');
      return;
    }
    const who = u.name || u.email;
    const roleWord = u.role === 'ophthalmologist' ? 'ophthalmologist' : u.role === 'admin' ? 'admin' : 'user';

    if (action === 'approve') {
      setConfirm({
        user: u,
        title: `Approve ${roleWord}?`,
        body: u.role === 'admin'
          ? `${who} will be able to sign in as a read-only admin. They can view records but cannot make changes.`
          : `${who} will be able to sign in and see patients.`,
        confirmLabel: 'Yes, approve',
        color: deepSightGreen,
        params: { p_approval_status: 'approved', p_admin_role: u.role === 'admin' ? 'viewer' : null },
        success: `${who} has been approved.`,
      });
    } else if (action === 'reject') {
      setConfirm({
        user: u,
        title: `Reject ${roleWord}?`,
        body: `${who} will not be able to sign in. You can approve them later if this was a mistake.`,
        confirmLabel: 'Yes, reject',
        color: deepSightRed,
        params: { p_approval_status: 'rejected' },
        success: `${who} has been rejected.`,
      });
    } else if (action === 'deactivate') {
      setConfirm({
        user: u,
        title: 'Deactivate account?',
        body: `${who} will be signed out and blocked from signing in. Their records stay in the system and upcoming appointments are not cancelled automatically — check All Appointments.`,
        confirmLabel: 'Yes, deactivate',
        color: deepSightRed,
        params: { p_status: 'deactivated' },
        success: `${who} has been deactivated.`,
      });
    } else if (action === 'reactivate') {
      setConfirm({
        user: u,
        title: 'Reactivate account?',
        body: `${who} will be able to sign in again.`,
        confirmLabel: 'Yes, reactivate',
        color: deepSightGreen,
        params: { p_status: 'active' },
        success: `${who} has been reactivated.`,
      });
    }
  };

  const runAction = async () => {
    if (!confirm || !canWrite) return;
    const { user: target, params, success } = confirm;
    setBusyId(target.id);
    try {
      const { error } = await supabase.rpc('admin_update_user_access', {
        p_user_id: target.id,
        p_status: null,
        p_approval_status: null,
        p_admin_role: null,
        ...params,
      });
      if (error) throw error;
      addToast(success, 'success');
      setConfirm(null);
      await fetchUsers();
    } catch (error) {
      addToast(friendlyAccessError(error), 'error');
    } finally {
      setBusyId(null);
    }
  };

  const handleBackClick = () => {
    navigate("/admin-dashboard");
  };

  const pendingUsers = users.filter(isPending);
  const term = searchTerm.trim().toLowerCase();

  const matchesView = (u) => {
    switch (view) {
      case 'pending': return isPending(u);
      case 'rejected': return isRejected(u);
      case 'deactivated': return u.deactivated;
      case 'patient':
      case 'ophthalmologist':
      case 'admin':
        return u.role === view;
      default: return true;
    }
  };

  const filteredUsers = users.filter((u) => {
    if (!matchesView(u)) return false;
    if (!term) return true;
    return [u.email, u.role, u.name, u.display_name, u.registration_number, u.staff_number, u.specialization]
      .some((value) => String(value || '').toLowerCase().includes(term));
  });

  const getRoleIcon = (role) => {
    if (role === 'admin') return <FaShieldAlt />;
    if (role === 'ophthalmologist') return <FaUserMd />;
    return <FaUser />;
  };

  const getRoleColor = (role) => {
    if (role === 'admin') return deepSightRed;
    if (role === 'ophthalmologist') return deepSightTeal;
    return deepSightBlue;
  };

  const containerStyle = {
    fontFamily: "'Inter', sans-serif",
    background: deepSightLight,
    minHeight: "100vh",
    padding: "20px",
  };

  const contentStyle = {
    maxWidth: "1400px",
    margin: "0 auto",
  };

  const backButtonStyle = {
    background: "transparent",
    border: "none",
    cursor: "pointer",
    color: deepSightBlue,
    display: "inline-flex",
    alignItems: "center",
    gap: "8px",
    fontSize: "14px",
    fontWeight: "500",
    padding: "8px 16px",
    borderRadius: "8px",
    transition: "all 0.3s ease",
  };

  const headerIconStyle = {
    width: "60px",
    height: "60px",
    backgroundColor: deepSightBlue,
    borderRadius: "50%",
    display: "flex",
    alignItems: "center",
    justifyContent: "center",
    margin: "0 auto 1rem",
  };

  const statCardStyle = (color) => ({
    backgroundColor: "white",
    color: "#2d3436",
    padding: "20px",
    borderRadius: "12px",
    textAlign: "center",
    boxShadow: "0 2px 8px rgba(0,0,0,0.05)",
    borderTop: `4px solid ${color}`,
  });

  const statValueStyle = { fontSize: "2rem", fontWeight: "bold", color: "#2d3436" };
  const statLabelStyle = { fontSize: "0.85rem", color: "#636e72", marginTop: "5px" };

  const panelStyle = {
    backgroundColor: "white",
    borderRadius: "12px",
    padding: "20px",
    marginBottom: "20px",
    boxShadow: "0 2px 8px rgba(0,0,0,0.05)",
  };

  const inputStyle = {
    flex: 1,
    padding: "12px 16px",
    border: "2px solid #e1e5e9",
    borderRadius: "8px",
    fontSize: "14px",
    outline: "none",
    transition: "all 0.3s ease",
    boxSizing: "border-box",
  };

  const buttonStyle = {
    padding: "10px 20px",
    borderRadius: "8px",
    border: "none",
    fontSize: "14px",
    cursor: "pointer",
    transition: "all 0.3s ease",
    fontWeight: "600",
    display: "inline-flex",
    alignItems: "center",
    gap: "8px",
  };

  const actionButtonStyle = (color, disabled) => ({
    padding: "8px 14px",
    borderRadius: "8px",
    border: "none",
    fontSize: "0.8rem",
    fontWeight: "600",
    cursor: disabled ? "not-allowed" : "pointer",
    display: "inline-flex",
    alignItems: "center",
    gap: "6px",
    transition: "all 0.3s ease",
    backgroundColor: color,
    color: "white",
    opacity: disabled ? 0.5 : 1,
  });

  const thStyle = {
    background: `linear-gradient(135deg, ${deepSightBlue}, ${deepSightBlueDark})`,
    color: "white",
    padding: "15px 12px",
    textAlign: "center",
    fontSize: "0.9rem",
    fontWeight: "600",
  };

  const tdStyle = {
    padding: "12px",
    borderBottom: "1px solid #e9ecef",
    textAlign: "center",
    fontSize: "0.85rem",
  };

  const badgeStyle = (color) => ({
    display: "inline-flex",
    alignItems: "center",
    gap: "6px",
    padding: "6px 12px",
    borderRadius: "20px",
    fontSize: "0.75rem",
    fontWeight: "600",
    backgroundColor: color + "20",
    color,
  });

  const renderAccountBadge = (u) => {
    if (isPending(u)) return <span style={badgeStyle(deepSightOrange)}><FaHourglassHalf /> Pending approval</span>;
    if (isRejected(u)) return <span style={badgeStyle(deepSightRed)}><FaTimes /> Rejected</span>;
    if (u.deactivated) return <span style={badgeStyle(deepSightRed)}><FaUserTimes /> Deactivated</span>;
    return <span style={badgeStyle(deepSightGreen)}><FaUserCheck /> Active</span>;
  };

  const renderRoleDetails = (u) => {
    if (u.role === 'ophthalmologist') {
      return (
        <div style={{ fontSize: "0.75rem", color: "#636e72", marginTop: "4px" }}>
          Reg. no: {u.registration_number || 'not provided'}
          {u.specialization ? <div>{u.specialization}</div> : null}
        </div>
      );
    }
    if (u.role === 'admin') {
      return (
        <div style={{ fontSize: "0.75rem", color: "#636e72", marginTop: "4px" }}>
          Staff no.: {u.staff_number || 'not provided'}
          <div>{adminLevelLabel(u.admin_role)}</div>
        </div>
      );
    }
    return null;
  };

  const renderActions = (u) => {
    if (!canWrite) return <span style={{ color: '#6c757d', fontSize: '12px' }}>View only</span>;
    if (isSelf(u)) return <span style={{ color: '#6c757d', fontSize: '12px' }}>Your account</span>;
    const busy = busyId === u.id;

    if (isPending(u) || isRejected(u)) {
      return (
        <div style={{ display: 'flex', gap: '6px', justifyContent: 'center', flexWrap: 'wrap' }}>
          <button type="button" disabled={busy} onClick={() => openAction(u, 'approve')} style={actionButtonStyle(deepSightGreen, busy)}>
            <FaCheck /> Approve
          </button>
          {isPending(u) && (
            <button type="button" disabled={busy} onClick={() => openAction(u, 'reject')} style={actionButtonStyle(deepSightRed, busy)}>
              <FaTimes /> Reject
            </button>
          )}
        </div>
      );
    }

    return (
      <div style={{ display: 'flex', gap: '6px', justifyContent: 'center', alignItems: 'center', flexWrap: 'wrap' }}>
        {u.deactivated ? (
          <button type="button" disabled={busy} onClick={() => openAction(u, 'reactivate')} style={actionButtonStyle(deepSightGreen, busy)}>
            <FaUserCheck /> Reactivate
          </button>
        ) : (
          <button type="button" disabled={busy} onClick={() => openAction(u, 'deactivate')} style={actionButtonStyle(deepSightRed, busy)}>
            <FaUserTimes /> Deactivate
          </button>
        )}
      </div>
    );
  };

  const viewOptions = [
    { value: 'all', label: `All users (${users.length})` },
    { value: 'pending', label: `Pending approval (${pendingUsers.length})` },
    { value: 'patient', label: `Patients (${users.filter((u) => u.role === 'patient').length})` },
    { value: 'ophthalmologist', label: `Ophthalmologists (${users.filter((u) => u.role === 'ophthalmologist').length})` },
    { value: 'admin', label: `Admins (${users.filter((u) => u.role === 'admin').length})` },
    { value: 'deactivated', label: `Deactivated (${users.filter((u) => u.deactivated).length})` },
    { value: 'rejected', label: `Rejected (${users.filter(isRejected).length})` },
  ];

  return (
    <div style={containerStyle}>
      <div style={contentStyle}>
        <div style={{ display: 'flex', justifyContent: 'flex-end', marginBottom: '20px' }}>
          <button
            onClick={handleBackClick}
            style={backButtonStyle}
            onMouseEnter={(e) => { e.currentTarget.style.backgroundColor = "#e8f4f8"; }}
            onMouseLeave={(e) => { e.currentTarget.style.backgroundColor = "transparent"; }}
          >
            <FaArrowLeft /> Back to Dashboard
          </button>
        </div>

        <div style={{ textAlign: "center", marginBottom: "30px" }}>
          <div style={headerIconStyle}>
            <FaUsers size={30} color="white" />
          </div>
          <h1 style={{ color: '#2d3436', fontSize: '28px', margin: 0 }}>User Management</h1>
          <p style={{ color: '#636e72', marginTop: '5px' }}>
            {canWrite
              ? 'Approve new ophthalmologists and admins, and deactivate or reactivate accounts'
              : 'View user accounts (read-only)'}
          </p>
        </div>

        <AdminReadOnlyBanner visible={!canWrite} />

        {loadError && (
          <div style={{ ...panelStyle, backgroundColor: '#f8d7da', color: '#721c24', textAlign: 'center' }}>
            {loadError}
          </div>
        )}

        <div style={{ display: "grid", gridTemplateColumns: "repeat(auto-fit, minmax(min(100%, 160px), 1fr))", gap: "15px", marginBottom: "20px" }}>
          <div style={statCardStyle(deepSightBlue)}>
            <div style={statValueStyle}>{users.length}</div>
            <div style={statLabelStyle}>Total Users</div>
          </div>
          <div style={statCardStyle(deepSightGreen)}>
            <div style={statValueStyle}>{users.filter(isActive).length}</div>
            <div style={statLabelStyle}>Active Users</div>
          </div>
          <div style={statCardStyle(deepSightOrange)}>
            <div style={statValueStyle}>{pendingUsers.length}</div>
            <div style={statLabelStyle}>Pending Approval</div>
          </div>
          <div style={statCardStyle(deepSightBlue)}>
            <div style={statValueStyle}>{users.filter((u) => u.role === 'patient').length}</div>
            <div style={statLabelStyle}>Patients</div>
          </div>
          <div style={statCardStyle(deepSightTeal)}>
            <div style={statValueStyle}>{users.filter((u) => u.role === 'ophthalmologist').length}</div>
            <div style={statLabelStyle}>Ophthalmologists</div>
          </div>
          <div style={statCardStyle(deepSightRed)}>
            <div style={statValueStyle}>{users.filter((u) => u.role === 'admin').length}</div>
            <div style={statLabelStyle}>Admins</div>
          </div>
          <div style={statCardStyle(deepSightRed)}>
            <div style={statValueStyle}>{users.filter((u) => u.deactivated).length}</div>
            <div style={statLabelStyle}>Deactivated</div>
          </div>
        </div>

        {!loading && pendingUsers.length > 0 && (
          <div style={{ ...panelStyle, borderLeft: `4px solid ${deepSightOrange}` }}>
            <h3 style={{ margin: '0 0 6px 0', color: '#2d3436', display: 'flex', alignItems: 'center', gap: '8px' }}>
              <FaHourglassHalf color={deepSightOrange} /> Waiting for approval ({pendingUsers.length})
            </h3>
            <p style={{ margin: '0 0 16px 0', color: '#636e72', fontSize: '0.9rem' }}>
              These accounts cannot sign in until the Super Admin approves them. Check the ophthalmologist's registration number or the admin's staff number before approving. Approved admins are read-only.
            </p>
            <div style={{ display: 'grid', gridTemplateColumns: 'repeat(auto-fit, minmax(min(100%, 300px), 1fr))', gap: '12px' }}>
              {pendingUsers.map((u) => {
                const busy = busyId === u.id;
                return (
                  <div key={u.id} style={{ border: '1px solid #e9ecef', borderRadius: '10px', padding: '14px' }}>
                    <div style={{ display: 'flex', justifyContent: 'space-between', gap: '8px', flexWrap: 'wrap', marginBottom: '6px' }}>
                      <strong style={{ color: '#2d3436' }}>{u.role === 'ophthalmologist' ? `Dr. ${u.name.replace(/^dr\.?\s+/i, '')}` : u.name}</strong>
                      <span style={badgeStyle(getRoleColor(u.role))}>{getRoleIcon(u.role)} {u.role === 'ophthalmologist' ? 'Ophthalmologist' : 'Admin'}</span>
                    </div>
                    <div style={{ fontSize: '0.85rem', color: '#636e72', lineHeight: 1.6 }}>
                      <div>{u.email}</div>
                      {u.role === 'ophthalmologist' && (
                        <>
                          <div>Registration number: <strong style={{ color: '#2d3436' }}>{u.registration_number || 'Not provided'}</strong></div>
                          {u.specialization && <div>Specialisation: {u.specialization}</div>}
                        </>
                      )}
                      {u.role === 'admin' && (
                        <div>Staff no.: <strong style={{ color: '#2d3436' }}>{u.staff_number || 'Not provided'}</strong></div>
                      )}
                      {u.phone && <div>Phone: {u.phone}</div>}
                      {u.created_at && <div>Signed up: {formatDate(u.created_at)}</div>}
                    </div>
                    {canWrite ? (
                      <div style={{ display: 'flex', gap: '8px', alignItems: 'center', flexWrap: 'wrap', marginTop: '12px' }}>
                        <button type="button" disabled={busy} onClick={() => openAction(u, 'approve')} style={actionButtonStyle(deepSightGreen, busy)}>
                          <FaCheck /> Approve
                        </button>
                        <button type="button" disabled={busy} onClick={() => openAction(u, 'reject')} style={actionButtonStyle(deepSightRed, busy)}>
                          <FaTimes /> Reject
                        </button>
                      </div>
                    ) : (
                      <div style={{ marginTop: '10px', color: '#6c757d', fontSize: '12px' }}>View only</div>
                    )}
                  </div>
                );
              })}
            </div>
          </div>
        )}

        <div style={panelStyle}>
          <div style={{ display: "flex", gap: "15px", alignItems: "center", flexWrap: "wrap" }}>
            <div style={{ flex: '1 1 260px', position: "relative" }}>
              <FaSearch style={{ position: "absolute", left: "12px", top: "50%", transform: "translateY(-50%)", color: "#999" }} />
              <input
                type="text"
                placeholder="Search by email, name, role, registration or staff number..."
                value={searchTerm}
                onChange={(e) => setSearchTerm(e.target.value)}
                style={{ ...inputStyle, width: '100%', paddingLeft: "40px" }}
              />
            </div>
            <select
              aria-label="Show"
              value={view}
              onChange={(e) => setView(e.target.value)}
              style={{ ...inputStyle, flex: '0 1 240px' }}
            >
              {viewOptions.map((opt) => <option key={opt.value} value={opt.value}>{opt.label}</option>)}
            </select>
            <button
              onClick={fetchUsers}
              disabled={loading}
              style={{ ...buttonStyle, backgroundColor: deepSightBlue, color: "white" }}
              onMouseOver={(e) => { e.currentTarget.style.backgroundColor = deepSightBlueDark; }}
              onMouseOut={(e) => { e.currentTarget.style.backgroundColor = deepSightBlue; }}
            >
              <FaSync /> {loading ? "Refreshing..." : "Refresh"}
            </button>
          </div>
        </div>

        {loading ? (
          <div style={{ textAlign: "center", padding: "60px", backgroundColor: "white", borderRadius: "12px" }}>
            <div style={{ width: "50px", height: "50px", border: `4px solid ${deepSightBlue}`, borderTopColor: "transparent", borderRadius: "50%", animation: "spin 1s linear infinite", margin: "0 auto" }}></div>
            <p style={{ marginTop: "20px", color: "#666" }}>Loading users...</p>
          </div>
        ) : (
          <div style={{ backgroundColor: "white", borderRadius: "12px", overflow: "hidden", boxShadow: "0 4px 12px rgba(0,0,0,0.1)" }}>
            <div style={{ overflowX: "auto" }}>
              <table style={{ width: "100%", borderCollapse: "collapse" }}>
                <thead>
                  <tr>
                    <th style={thStyle}>Email</th>
                    <th style={thStyle}>Name</th>
                    <th style={thStyle}>Role</th>
                    <th style={thStyle}>Account</th>
                    <th style={thStyle}>Actions</th>
                  </tr>
                </thead>
                <tbody>
                  {filteredUsers.length === 0 ? (
                    <tr>
                      <td colSpan="5" style={{ textAlign: "center", padding: "60px", color: "#999" }}>
                        <FaUsers size={48} color="#ddd" style={{ marginBottom: "10px" }} />
                        <p>No users found</p>
                      </td>
                    </tr>
                  ) : (
                    filteredUsers.map((u) => (
                      <tr key={u.id} style={{ backgroundColor: isSelf(u) ? "#e8f4f8" : "white" }}>
                        <td style={tdStyle}>
                          <div>{u.email}</div>
                          {isSelf(u) && (
                            <span style={{ fontSize: "10px", display: "inline-block", marginTop: "4px", padding: "2px 8px", backgroundColor: deepSightBlue, color: "white", borderRadius: "12px" }}>Current User</span>
                          )}
                        </td>
                        <td style={tdStyle}>{u.name}</td>
                        <td style={tdStyle}>
                          <span style={badgeStyle(getRoleColor(u.role))}>
                            {getRoleIcon(u.role)} {u.role ? u.role.charAt(0).toUpperCase() + u.role.slice(1) : 'Unknown'}
                          </span>
                          {renderRoleDetails(u)}
                        </td>
                        <td style={tdStyle}>
                          {renderAccountBadge(u)}
                          {u.deactivated && u.deactivated_at && (
                            <div style={{ fontSize: '0.7rem', color: '#999', marginTop: '4px' }}>since {formatDate(u.deactivated_at)}</div>
                          )}
                        </td>
                        <td style={tdStyle}>{renderActions(u)}</td>
                      </tr>
                    ))
                  )}
                </tbody>
              </table>
            </div>
          </div>
        )}

        <style>
          {`
            @keyframes spin {
              0% { transform: rotate(0deg); }
              100% { transform: rotate(360deg); }
            }
          `}
        </style>
      </div>

      <ConfirmDialog
        open={!!confirm}
        title={confirm?.title}
        confirmLabel={confirm?.confirmLabel}
        confirmColor={confirm?.color}
        busy={!!busyId}
        busyLabel="Saving..."
        onCancel={() => { if (!busyId) setConfirm(null); }}
        onConfirm={runAction}
      >
        <p style={{ margin: 0 }}>{confirm?.body}</p>
      </ConfirmDialog>
    </div>
  );
}
