import React, { useState, useEffect, useCallback } from "react";
import { useAuth } from '../../contexts/AuthProvider';
import { supabase } from "../../supabase/client";
import { useNavigate } from "react-router-dom";
import { FaArrowLeft, FaEnvelope, FaEye, FaCheck, FaReply, FaFilter, FaChartBar, FaCheckCircle, FaCalendarAlt, FaSort, FaSortUp, FaSortDown, FaBell } from "react-icons/fa";
import { canAdminWrite } from '../../utils/adminPermissions';
import AdminReadOnlyBanner from './AdminReadOnlyBanner';
import { countNewEnquiries, getEnquiryStatusGroup } from '../../utils/enquiryStatus';
import { localDateKey } from '../../utils/appointmentTime';
import { useToast } from '../common/ToastContainer';
import { getFriendlyErrorMessage } from '../../utils/friendlyMessages';

const ENQUIRY_COLUMNS = 'id, name, email, subject, message, status, created_at';

const isMissingColumnError = (error) => {
  const msg = String(error?.message || '').toLowerCase();
  return error?.code === 'PGRST204' || error?.code === '42703' || msg.includes('column') || msg.includes('schema cache');
};

const Enquiries = () => {
  const { currentUser, profile, user } = useAuth();
  const navigate = useNavigate();
  const { addToast } = useToast();
  const canWrite = canAdminWrite(profile, user || currentUser);
  const userId = currentUser?.id;
  const [enquiries, setEnquiries] = useState([]);
  const [loading, setLoading] = useState(true);
  const [loadError, setLoadError] = useState("");
  const [updatingId, setUpdatingId] = useState(null);
  const [searchTerm, setSearchTerm] = useState("");
  const [statusFilter, setStatusFilter] = useState("all");
  const [dateFrom, setDateFrom] = useState("");
  const [dateTo, setDateTo] = useState("");
  const [sortField, setSortField] = useState("timestamp");
  const [sortDirection, setSortDirection] = useState("desc");

  const deepSightBlue = "#2c7da0";
  const deepSightGreen = "#27ae60";
  const deepSightOrange = "#f39c12";
  const deepSightBlueLight = "#e8f4f8";

  const fetchEnquiries = useCallback(async () => {
    try {
      const { data, error } = await supabase
        .from('enquiries')
        .select(ENQUIRY_COLUMNS)
        .order('created_at', { ascending: false });

      if (error) throw error;

      setEnquiries(data || []);
      setLoadError("");
    } catch (error) {
      setLoadError(getFriendlyErrorMessage(error, 'Could not load enquiries. Please refresh the page.'));
    } finally {
      setLoading(false);
    }
  }, []);

  useEffect(() => {
    if (!userId) return undefined;
    fetchEnquiries();
    const channel = supabase
      .channel(`admin_enquiries_${userId}`)
      .on('postgres_changes', { event: '*', schema: 'public', table: 'enquiries' }, () => fetchEnquiries())
      .subscribe();
    return () => {
      supabase.removeChannel(channel);
    };
  }, [userId, fetchEnquiries]);

  const handleStatusChange = async (enquiryId, newStatus) => {
    if (!canWrite) return;
    setUpdatingId(enquiryId);
    try {
      const nowIso = new Date().toISOString();
      const fullUpdate = { status: newStatus, updated_at: nowIso };
      if (newStatus === "read") fullUpdate.read_at = nowIso;

      let { error } = await supabase.from('enquiries').update(fullUpdate).eq('id', enquiryId);
      if (error && isMissingColumnError(error)) {
        ({ error } = await supabase.from('enquiries').update({ status: newStatus }).eq('id', enquiryId));
      }
      if (error) throw error;

      addToast(newStatus === 'resolved' ? 'Enquiry marked as resolved.' : 'Enquiry marked as seen.', 'success');
      fetchEnquiries();
    } catch (error) {
      addToast(getFriendlyErrorMessage(error, 'Could not update this enquiry. Please try again.'), 'error');
    } finally {
      setUpdatingId(null);
    }
  };

  const formatDate = (timestamp) => {
    if (!timestamp) return "N/A";
    const date = new Date(timestamp);
    if (Number.isNaN(date.getTime())) return "N/A";
    return date.toLocaleDateString() + " " + date.toLocaleTimeString([], { hour: '2-digit', minute: '2-digit' });
  };

  const replyLink = (enquiry) =>
    `mailto:${String(enquiry.email || '').replace(/[?&#\s]/g, '')}?subject=${encodeURIComponent(`Re: ${enquiry.subject || 'Your DeepSight enquiry'}`)}`;

  const getFilteredAndSortedEnquiries = () => {
    let filtered = enquiries.filter(enquiry => {
      const searchLower = searchTerm.toLowerCase();
      const name = enquiry.name?.toLowerCase() || "";
      const email = enquiry.email?.toLowerCase() || "";
      const subject = enquiry.subject?.toLowerCase() || "";
      const message = enquiry.message?.toLowerCase() || "";
      
      const matchesSearch = !searchTerm || 
        name.includes(searchLower) ||
        email.includes(searchLower) ||
        subject.includes(searchLower) ||
        message.includes(searchLower);

      const matchesStatus = statusFilter === "all" || getEnquiryStatusGroup(enquiry) === statusFilter;

      const dayKey = enquiry.created_at ? localDateKey(new Date(enquiry.created_at)) : '';
      const matchesDateFrom = !dateFrom || (dayKey && dayKey >= dateFrom);
      const matchesDateTo = !dateTo || (dayKey && dayKey <= dateTo);
      return matchesSearch && matchesStatus && matchesDateFrom && matchesDateTo;
    });

    filtered.sort((a, b) => {
      let aValue, bValue;
      
      switch (sortField) {
        case "timestamp":
          aValue = new Date(a.created_at || 0);
          bValue = new Date(b.created_at || 0);
          break;
        case "name":
          aValue = a.name?.toLowerCase() || "";
          bValue = b.name?.toLowerCase() || "";
          break;
        case "email":
          aValue = a.email?.toLowerCase() || "";
          bValue = b.email?.toLowerCase() || "";
          break;
        case "subject":
          aValue = a.subject?.toLowerCase() || "";
          bValue = b.subject?.toLowerCase() || "";
          break;
        case "status":
          aValue = a.status || "";
          bValue = b.status || "";
          break;
        default:
          return 0;
      }

      if (aValue < bValue) return sortDirection === "asc" ? -1 : 1;
      if (aValue > bValue) return sortDirection === "asc" ? 1 : -1;
      return 0;
    });

    return filtered;
  };

  const handleSort = (field) => {
    if (sortField === field) {
      setSortDirection(sortDirection === "asc" ? "desc" : "asc");
    } else {
      setSortField(field);
      setSortDirection("asc");
    }
  };

  const getSortIcon = (field) => {
    if (sortField !== field) return <FaSort style={{ marginLeft: '4px' }} />;
    return sortDirection === "asc"
      ? <FaSortUp style={{ marginLeft: '4px' }} />
      : <FaSortDown style={{ marginLeft: '4px' }} />;
  };

  const clearFilters = () => {
    setSearchTerm("");
    setStatusFilter("all");
    setDateFrom("");
    setDateTo("");
    setSortField("timestamp");
    setSortDirection("desc");
  };

  const handleBackClick = () => navigate("/admin-dashboard");

  const filteredEnquiries = getFilteredAndSortedEnquiries();
  const totalEnquiries = enquiries.length;
  const newEnquiries = countNewEnquiries(enquiries);
  const readEnquiries = enquiries.filter((e) => getEnquiryStatusGroup(e) === "read").length;
  const resolvedEnquiries = enquiries.filter((e) => getEnquiryStatusGroup(e) === "resolved").length;

  const inputStyle = { padding: "10px 14px", borderRadius: "8px", border: "2px solid #e1e5e9", fontSize: "1rem", outline: "none", width: "100%", boxSizing: "border-box" };
  const buttonStyle = { padding: "10px 20px", borderRadius: "8px", border: "none", fontSize: "1rem", cursor: "pointer", transition: "all 0.3s ease", fontWeight: "600", boxSizing: "border-box" };
  const filterGridStyle = { display: 'grid', gridTemplateColumns: 'repeat(auto-fit, minmax(min(100%, 220px), 1fr))', gap: '15px', alignItems: 'end' };
  const actionButtonStyle = { padding: "8px", borderRadius: "8px", border: "none", fontSize: "0.9rem", cursor: "pointer", margin: "0 2px", width: "34px", height: "34px", display: "inline-flex", alignItems: "center", justifyContent: "center" };

  if (loading) return <div style={{ textAlign: "center", paddingTop: "50px" }}>Loading enquiries...</div>;

  return (
    <div style={{ minHeight: '100vh', backgroundColor: '#f0f4f8', padding: '20px' }}>
      <div style={{ maxWidth: '1400px', margin: '0 auto' }}>
        
        {/* Back Button Top Right */}
        <div style={{ display: 'flex', justifyContent: 'flex-end', marginBottom: '20px' }}>
          <button
            onClick={handleBackClick}
            style={{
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
            }}
            onMouseEnter={(e) => e.currentTarget.style.backgroundColor = "#e8f4f8"}
            onMouseLeave={(e) => e.currentTarget.style.backgroundColor = "transparent"}
          >
            <FaArrowLeft /> Back to Dashboard
          </button>
        </div>

        {/* Header Centered */}
        <div style={{ textAlign: 'center', marginBottom: '30px' }}>
          <div style={{
            width: '60px',
            height: '60px',
            backgroundColor: deepSightBlue,
            borderRadius: '50%',
            display: 'flex',
            alignItems: 'center',
            justifyContent: 'center',
            margin: '0 auto 1rem'
          }}>
            <FaEnvelope size={30} color="white" />
          </div>
          <h1 style={{ color: '#2d3436', fontSize: '28px', margin: 0 }}>Enquiries</h1>
          <p style={{ color: '#636e72', marginTop: '5px' }}>
            {canWrite ? 'Manage and respond to patient enquiries' : 'View patient enquiries (read-only)'}
          </p>
        </div>

        <AdminReadOnlyBanner visible={!canWrite} />

        {loadError && (
          <div style={{ backgroundColor: '#f8d7da', color: '#721c24', padding: '12px 16px', borderRadius: '10px', marginBottom: '16px', textAlign: 'center' }}>
            {loadError}
          </div>
        )}

        {/* Statistics Cards */}
        <div style={{ display: 'grid', gridTemplateColumns: 'repeat(auto-fit, minmax(min(100%, 180px), 1fr))', gap: '15px', marginBottom: '20px' }}>
          <div style={{ background: `linear-gradient(135deg, ${deepSightBlue}, ${deepSightBlue}dd)`, color: 'white', padding: '20px', borderRadius: '12px', textAlign: 'center' }}>
            <div style={{ fontSize: '2rem' }}><FaChartBar /></div>
            <div style={{ fontSize: '2rem', fontWeight: 'bold' }}>{totalEnquiries}</div>
            <div>Total Enquiries</div>
          </div>
          <div style={{ background: `linear-gradient(135deg, ${deepSightOrange}, #e67e22)`, color: 'white', padding: '20px', borderRadius: '12px', textAlign: 'center' }}>
            <div style={{ fontSize: '2rem' }}><FaBell /></div>
            <div style={{ fontSize: '2rem', fontWeight: 'bold' }}>{newEnquiries}</div>
            <div>New Enquiries</div>
          </div>
          <div style={{ background: `linear-gradient(135deg, #3498db, #2980b9)`, color: 'white', padding: '20px', borderRadius: '12px', textAlign: 'center' }}>
            <div style={{ fontSize: '2rem' }}><FaEye /></div>
            <div style={{ fontSize: '2rem', fontWeight: 'bold' }}>{readEnquiries}</div>
            <div>Seen Enquiries</div>
          </div>
          <div style={{ background: `linear-gradient(135deg, ${deepSightGreen}, #219a52)`, color: 'white', padding: '20px', borderRadius: '12px', textAlign: 'center' }}>
            <div style={{ fontSize: '2rem' }}><FaCheckCircle /></div>
            <div style={{ fontSize: '2rem', fontWeight: 'bold' }}>{resolvedEnquiries}</div>
            <div>Resolved Enquiries</div>
          </div>
        </div>

        {/* Search and Filter Section */}
        <div style={{ background: 'white', padding: '20px', borderRadius: '12px', marginBottom: '20px' }}>
          <h3 style={{ margin: '0 0 20px 0', textAlign: 'center' }}><FaFilter style={{ marginRight: '8px' }} /> Search & Filter Enquiries</h3>
          <div style={{ ...filterGridStyle, marginBottom: '15px' }}>
            <input type="text" placeholder="Search by name, email, subject..." value={searchTerm} onChange={(e) => setSearchTerm(e.target.value)} style={inputStyle} />
            <select aria-label="Status" value={statusFilter} onChange={(e) => setStatusFilter(e.target.value)} style={inputStyle}>
              <option value="all">All Statuses</option>
              <option value="new">New</option>
              <option value="read">Seen</option>
              <option value="resolved">Resolved</option>
              <option value="other">Other</option>
            </select>
          </div>
          <div style={{ ...filterGridStyle, marginBottom: '15px' }}>
            <div>
              <label style={{ fontSize: '0.8rem', color: '#666', display: 'flex', alignItems: 'center', gap: '4px', marginBottom: '6px' }}>
                <FaCalendarAlt /> From Date
              </label>
              <input type="date" value={dateFrom} max={dateTo || undefined} onChange={(e) => setDateFrom(e.target.value)} style={inputStyle} />
            </div>
            <div>
              <label style={{ fontSize: '0.8rem', color: '#666', display: 'flex', alignItems: 'center', gap: '4px', marginBottom: '6px' }}>
                <FaCalendarAlt /> To Date
              </label>
              <input type="date" value={dateTo} min={dateFrom || undefined} onChange={(e) => setDateTo(e.target.value)} style={inputStyle} />
            </div>
            <button onClick={clearFilters} style={{ ...buttonStyle, width: '100%', background: deepSightBlue, color: 'white' }}>Clear Filters</button>
          </div>
          <div style={{ textAlign: 'center', color: '#6c757d', marginTop: '10px' }}>Showing {filteredEnquiries.length} of {enquiries.length} enquiries</div>
        </div>

        {/* Enquiries Table */}
        {filteredEnquiries.length === 0 ? (
          <div style={{ textAlign: 'center', padding: '50px 0', background: 'white', borderRadius: '12px' }}><FaEnvelope size={48} color="#ccc" /><p>No enquiries found.</p></div>
        ) : (
          <div style={{ overflowX: 'auto', background: 'white', borderRadius: '12px' }}>
            <table style={{ width: '100%', borderCollapse: 'collapse' }}>
              <thead>
                <tr style={{ background: `linear-gradient(135deg, ${deepSightBlue}, ${deepSightBlue}dd)`, color: 'white' }}>
                  <th style={{ padding: '15px', cursor: 'pointer' }} onClick={() => handleSort("timestamp")}>Date {getSortIcon("timestamp")}</th>
                  <th style={{ padding: '15px', cursor: 'pointer' }} onClick={() => handleSort("name")}>Name {getSortIcon("name")}</th>
                  <th style={{ padding: '15px', cursor: 'pointer' }} onClick={() => handleSort("email")}>Email {getSortIcon("email")}</th>
                  <th style={{ padding: '15px', cursor: 'pointer' }} onClick={() => handleSort("subject")}>Subject {getSortIcon("subject")}</th>
                  <th style={{ padding: '15px' }}>Message</th>
                  <th style={{ padding: '15px', cursor: 'pointer' }} onClick={() => handleSort("status")}>Status {getSortIcon("status")}</th>
                  <th style={{ padding: '15px' }}>Actions</th>
                </tr>
              </thead>
              <tbody>
                {filteredEnquiries.map(enquiry => {
                  const group = getEnquiryStatusGroup(enquiry);
                  const enquiryIsNew = group === 'new';
                  const busy = updatingId === enquiry.id;
                  const statusLabel = enquiryIsNew
                    ? (<span style={{ display: 'inline-flex', alignItems: 'center', gap: '4px' }}><FaBell size={12} /> New</span>)
                    : group === 'read'
                      ? (<span style={{ display: 'inline-flex', alignItems: 'center', gap: '4px' }}><FaEye size={12} /> Seen</span>)
                      : group === 'resolved'
                        ? (<span style={{ display: 'inline-flex', alignItems: 'center', gap: '4px' }}><FaCheckCircle size={12} /> Resolved</span>)
                        : String(enquiry.status || 'Unknown');
                  const statusColor = enquiryIsNew
                    ? deepSightOrange
                    : group === 'read'
                      ? '#3498db'
                      : group === 'resolved'
                        ? deepSightGreen
                        : '#95a5a6';
                  return (
                  <tr key={enquiry.id} style={{ backgroundColor: enquiryIsNew ? deepSightBlueLight : "white", borderBottom: '1px solid #e9ecef' }}>
                    <td style={{ padding: '12px', textAlign: 'center' }}>{formatDate(enquiry.created_at)}</td>
                    <td style={{ padding: '12px', textAlign: 'center' }}>{enquiry.name}</td>
                    <td style={{ padding: '12px', textAlign: 'center' }}>{enquiry.email}</td>
                    <td style={{ padding: '12px', textAlign: 'center' }}>{enquiry.subject}</td>
                    <td title={enquiry.message || ''} style={{ padding: '12px', maxWidth: '250px', overflow: 'hidden', textOverflow: 'ellipsis', whiteSpace: 'nowrap' }}>{enquiry.message}</td>
                    <td style={{ padding: '12px', textAlign: 'center' }}>
                      <span style={{
                        display: 'inline-block',
                        padding: '4px 12px',
                        borderRadius: '20px',
                        fontSize: '0.75rem',
                        fontWeight: '600',
                        color: 'white',
                        backgroundColor: statusColor
                      }}>
                        {statusLabel}
                      </span>
                    </td>
                    <td style={{ padding: '12px', textAlign: 'center' }}>
                      {!canWrite ? (
                        <span style={{ color: '#6c757d', fontSize: '12px' }}>View only</span>
                      ) : (
                      <div style={{ display: 'flex', gap: '4px', justifyContent: 'center', flexWrap: 'wrap' }}>
                        {enquiryIsNew && (
                          <button
                            onClick={() => handleStatusChange(enquiry.id, "read")}
                            disabled={busy}
                            style={{ ...actionButtonStyle, width: 'auto', padding: '8px 12px', background: deepSightBlue, color: "white", opacity: busy ? 0.6 : 1 }}
                            title="Mark as Seen"
                          >
                            <FaEye /> Mark as Seen
                          </button>
                        )}
                        {group !== "resolved" && (
                          <button onClick={() => handleStatusChange(enquiry.id, "resolved")} disabled={busy} aria-label="Mark as Resolved" style={{ ...actionButtonStyle, background: deepSightGreen, color: "white", opacity: busy ? 0.6 : 1 }} title="Mark as Resolved"><FaCheck /></button>
                        )}
                        <a href={replyLink(enquiry)} aria-label="Reply via Email" style={{ ...actionButtonStyle, background: "#17a2b8", color: "white" }} title="Reply via Email"><FaReply /></a>
                      </div>
                      )}
                    </td>
                  </tr>
                  );
                })}
              </tbody>
            </table>
          </div>
        )}
      </div>
    </div>
  );
};

export default Enquiries;
