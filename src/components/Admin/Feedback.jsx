import React, { useState, useEffect, useCallback } from "react";
import { useAuth } from '../../contexts/AuthProvider';
import { supabase } from "../../supabase/client";
import { useNavigate } from "react-router-dom";
import { FaArrowLeft, FaStar, FaRegStar, FaEye, FaFilter, FaChartBar, FaBell, FaCalendarAlt, FaSort, FaSortUp, FaSortDown, FaExclamationTriangle, FaReply } from "react-icons/fa";
import { canAdminWrite } from '../../utils/adminPermissions';
import AdminReadOnlyBanner from './AdminReadOnlyBanner';
import { useToast } from '../common/ToastContainer';
import { getFriendlyErrorMessage } from '../../utils/friendlyMessages';
import { doctorTitle } from '../../utils/personNames';
import { getAppointmentDateKey, localDateKey, normalizeSlot } from '../../utils/appointmentTime';

const FEEDBACK_COLUMNS =
  'id, patient_id, patient_name, rating, feedback_type, comments, status, admin_reply, replied_at, created_at, appointment_id, ophthalmologist_id, is_anonymous';

const ANONYMOUS_LABEL = 'Anonymous patient';

const isMissingColumnError = (error) => {
  const msg = String(error?.message || '').toLowerCase();
  return error?.code === 'PGRST204' || error?.code === '42703' || msg.includes('column') || msg.includes('schema cache');
};

const isAnonymousFeedback = (item) =>
  item.is_anonymous === true ||
  (!item.patient_id && String(item.patient_name || '').trim().toLowerCase() === 'anonymous');

const validRating = (item) => {
  const n = Number(item.rating);
  return Number.isFinite(n) && n >= 1 && n <= 5 ? n : null;
};

const Feedback = () => {
  const { currentUser, profile, user } = useAuth();
  const navigate = useNavigate();
  const { addToast } = useToast();
  const canWrite = canAdminWrite(profile, user || currentUser);
  const userId = currentUser?.id;
  const [feedback, setFeedback] = useState([]);
  const [loading, setLoading] = useState(true);
  const [loadError, setLoadError] = useState("");
  const [updatingId, setUpdatingId] = useState(null);
  const [searchTerm, setSearchTerm] = useState("");
  const [ratingFilter, setRatingFilter] = useState("all");
  const [typeFilter, setTypeFilter] = useState("all");
  const [statusFilter, setStatusFilter] = useState("all");
  const [dateFrom, setDateFrom] = useState("");
  const [dateTo, setDateTo] = useState("");
  const [replyDrafts, setReplyDrafts] = useState({});
  const [savingReplyId, setSavingReplyId] = useState(null);
  const [sortField, setSortField] = useState("createdAt");
  const [sortDirection, setSortDirection] = useState("desc");

  const deepSightBlue = "#2c7da0";
  const deepSightGreen = "#27ae60";
  const deepSightOrange = "#f39c12";
  const deepSightBlueLight = "#e8f4f8";
  const deepSightRed = "#e74c3c";

  const fetchFeedback = useCallback(async () => {
    try {
      let { data, error } = await supabase
        .from('feedback')
        .select(FEEDBACK_COLUMNS)
        .order('created_at', { ascending: false });

      if (error && isMissingColumnError(error)) {
        ({ data, error } = await supabase
          .from('feedback')
          .select('*')
          .order('created_at', { ascending: false }));
      }
      if (error) throw error;

      let rows = data || [];

      const doctorIds = [...new Set(rows.map((r) => r.ophthalmologist_id).filter(Boolean))];
      const appointmentIds = [...new Set(rows.map((r) => r.appointment_id).filter(Boolean))];

      const apptMap = {};
      if (appointmentIds.length) {
        const { data: appts } = await supabase
          .from('appointments')
          .select('id, scheduled_date, time, ophthalmologist_id')
          .in('id', appointmentIds);
        (appts || []).forEach((a) => {
          const dateLabel = getAppointmentDateKey(a.scheduled_date);
          const timeLabel = normalizeSlot(a.time);
          apptMap[a.id] = {
            label: `${dateLabel}${timeLabel ? ` ${timeLabel}` : ''}`,
            ophthalmologistId: a.ophthalmologist_id,
          };
          if (a.ophthalmologist_id && !doctorIds.includes(a.ophthalmologist_id)) doctorIds.push(a.ophthalmologist_id);
        });
      }

      const doctorMap = {};
      if (doctorIds.length) {
        const { data: doctors } = await supabase
          .from('ophthalmologists')
          .select('id, first_name, last_name, email')
          .in('id', doctorIds);
        (doctors || []).forEach((d) => {
          doctorMap[d.id] = doctorTitle(d, 'Unknown ophthalmologist');
        });
      }

      rows = rows.map((item) => {
        const anonymous = isAnonymousFeedback(item);
        const appt = item.appointment_id ? apptMap[item.appointment_id] : null;
        const doctorId = item.ophthalmologist_id || appt?.ophthalmologistId;
        return {
          ...item,
          anonymous,
          displayName: anonymous ? ANONYMOUS_LABEL : String(item.patient_name || '').trim() || 'Patient',
          relatedAppointment: anonymous ? '' : appt?.label || '',
          relatedDoctor: doctorId ? doctorMap[doctorId] || '' : '',
        };
      });

      setFeedback(rows);
      setLoadError("");
    } catch (error) {
      setLoadError(getFriendlyErrorMessage(error, 'Could not load feedback. Please refresh the page.'));
    } finally {
      setLoading(false);
    }
  }, []);

  useEffect(() => {
    if (!userId) return undefined;
    fetchFeedback();
    const channel = supabase
      .channel(`admin_feedback_${userId}`)
      .on('postgres_changes', { event: '*', schema: 'public', table: 'feedback' }, () => fetchFeedback())
      .subscribe();
    return () => {
      supabase.removeChannel(channel);
    };
  }, [userId, fetchFeedback]);

  const isNewFeedback = (item) => !item.status || String(item.status).toLowerCase() === 'new';

  const saveReply = async (item) => {
    if (!canWrite) return;
    const draft = replyDrafts[item.id];
    const reply = String(draft != null ? draft : (item.admin_reply || '')).trim();
    if (!reply) {
      addToast('Write a reply before sending.', 'warning');
      return;
    }
    if (reply === String(item.admin_reply || '').trim()) return;
    if (reply.length > 2000) {
      addToast('Replies can be up to 2000 characters.', 'warning');
      return;
    }
    setSavingReplyId(item.id);
    try {
      const savedAt = new Date().toISOString();
      let { error } = await supabase
        .from('feedback')
        .update({ admin_reply: reply, replied_at: savedAt, status: 'read', updated_at: savedAt })
        .eq('id', item.id);

      if (error && isMissingColumnError(error) && !String(error.message || '').includes('admin_reply')) {
        ({ error } = await supabase
          .from('feedback')
          .update({ admin_reply: reply, status: 'read' })
          .eq('id', item.id));
      }

      if (error) {
        if (String(error.message || '').includes('admin_reply')) {
          addToast('Replies need the latest database update. Please ask the system owner to run it, then try again.', 'error');
          return;
        }
        throw error;
      }
      setReplyDrafts((prev) => {
        const next = { ...prev };
        delete next[item.id];
        return next;
      });
      addToast(item.anonymous && !item.patient_id ? 'Reply saved.' : 'Reply sent to the patient.', 'success');
      fetchFeedback();
    } catch (error) {
      addToast(getFriendlyErrorMessage(error, 'Could not save the reply. Please try again.'), 'error');
    } finally {
      setSavingReplyId(null);
    }
  };

  const handleStatusChange = async (feedbackId, newStatus) => {
    if (!canWrite) return;
    setUpdatingId(feedbackId);
    try {
      const nowIso = new Date().toISOString();
      const fullUpdate = { status: newStatus, updated_at: nowIso };
      if (newStatus === 'read') fullUpdate.read_at = nowIso;

      let { error } = await supabase.from('feedback').update(fullUpdate).eq('id', feedbackId);
      if (error && isMissingColumnError(error)) {
        ({ error } = await supabase.from('feedback').update({ status: newStatus }).eq('id', feedbackId));
      }
      if (error) throw error;
      fetchFeedback();
    } catch (error) {
      addToast(getFriendlyErrorMessage(error, 'Could not update this feedback. Please try again.'), 'error');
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

  const renderStars = (rating) => {
    if (rating == null) return <span style={{ fontSize: '0.8rem', color: '#999' }}>No rating</span>;
    const stars = [];
    for (let i = 1; i <= 5; i++) {
      stars.push(
        i <= rating ? 
          <FaStar key={i} style={{ color: "#ffc107", fontSize: "1rem" }} /> : 
          <FaRegStar key={i} style={{ color: "#e4e5e9", fontSize: "1rem" }} />
      );
    }
    return stars;
  };

  const getFilteredAndSortedFeedback = () => {
    const searchLower = searchTerm.trim().toLowerCase();
    let filtered = feedback.filter(item => {
      const patientName = item.displayName.toLowerCase();
      const comments = item.comments?.toLowerCase() || "";
      const feedbackType = item.feedback_type?.toLowerCase() || "";
      const reply = item.admin_reply?.toLowerCase() || "";

      const matchesSearch = !searchLower ||
        patientName.includes(searchLower) ||
        comments.includes(searchLower) ||
        feedbackType.includes(searchLower) ||
        reply.includes(searchLower) ||
        (item.relatedDoctor || '').toLowerCase().includes(searchLower) ||
        (item.relatedAppointment || '').toLowerCase().includes(searchLower);

      const rating = validRating(item);
      let matchesRating = true;
      if (ratingFilter !== "all") {
        if (ratingFilter === "high") matchesRating = rating != null && rating >= 4;
        else if (ratingFilter === "low") matchesRating = rating != null && rating <= 2;
        else matchesRating = rating === parseInt(ratingFilter, 10);
      }

      const matchesType = typeFilter === "all" || String(item.feedback_type || 'general').toLowerCase() === typeFilter;
      const matchesStatus =
        statusFilter === "all" ||
        (statusFilter === "new" && isNewFeedback(item)) ||
        (statusFilter === "read" && !isNewFeedback(item)) ||
        (statusFilter === "replied" && Boolean(item.admin_reply)) ||
        (statusFilter === "unreplied" && !item.admin_reply);

      const dayKey = item.created_at ? localDateKey(new Date(item.created_at)) : "";
      const matchesDateFrom = !dateFrom || (dayKey && dayKey >= dateFrom);
      const matchesDateTo = !dateTo || (dayKey && dayKey <= dateTo);

      return matchesSearch && matchesRating && matchesType && matchesStatus && matchesDateFrom && matchesDateTo;
    });

    filtered.sort((a, b) => {
      let aValue, bValue;
      
      switch (sortField) {
        case "createdAt":
          aValue = new Date(a.created_at || 0);
          bValue = new Date(b.created_at || 0);
          break;
        case "patientName":
          aValue = a.displayName.toLowerCase();
          bValue = b.displayName.toLowerCase();
          break;
        case "rating":
          aValue = validRating(a) || 0;
          bValue = validRating(b) || 0;
          break;
        case "feedbackType":
          aValue = a.feedback_type?.toLowerCase() || "";
          bValue = b.feedback_type?.toLowerCase() || "";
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
    setRatingFilter("all");
    setTypeFilter("all");
    setStatusFilter("all");
    setDateFrom("");
    setDateTo("");
    setSortField("createdAt");
    setSortDirection("desc");
  };

  const handleBackClick = () => navigate("/admin-dashboard");

  const filteredFeedback = getFilteredAndSortedFeedback();
  const totalFeedback = feedback.length;
  const newFeedback = feedback.filter(isNewFeedback).length;
  const readFeedback = feedback.filter((item) => !isNewFeedback(item)).length;
  const needsAttention = feedback.filter((item) => {
    const rating = validRating(item);
    return rating != null && rating <= 2 && !item.admin_reply;
  }).length;

  const inputStyle = { padding: "10px 14px", borderRadius: "8px", border: "2px solid #e1e5e9", fontSize: "1rem", outline: "none", width: "100%", boxSizing: "border-box" };
  const buttonStyle = { padding: "10px 20px", borderRadius: "8px", border: "none", fontSize: "1rem", cursor: "pointer", transition: "all 0.3s ease", fontWeight: "600", boxSizing: "border-box" };
  const filterGridStyle = { display: 'grid', gridTemplateColumns: 'repeat(auto-fit, minmax(min(100%, 220px), 1fr))', gap: '15px', alignItems: 'end' };
  const actionButtonStyle = { padding: "8px 12px", borderRadius: "8px", border: "none", fontSize: "0.8rem", cursor: "pointer", display: "inline-flex", alignItems: "center", gap: "6px", fontWeight: "600" };

  if (loading) return <div style={{ textAlign: "center", paddingTop: "50px" }}>Loading feedback...</div>;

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
            <FaChartBar size={30} color="white" />
          </div>
          <h1 style={{ color: '#2d3436', fontSize: '28px', margin: 0 }}>Feedback</h1>
          <p style={{ color: '#636e72', marginTop: '5px' }}>
            {canWrite ? 'View and manage patient feedback' : 'View patient feedback (read-only)'}
          </p>
        </div>

        <AdminReadOnlyBanner visible={!canWrite} />

        {loadError && (
          <div role="alert" style={{ background: '#fdecea', color: '#b42318', padding: '12px 16px', borderRadius: '8px', marginBottom: '20px', textAlign: 'center' }}>
            {loadError}
          </div>
        )}

        {/* Statistics Cards */}
        <div style={{ display: 'grid', gridTemplateColumns: 'repeat(auto-fit, minmax(min(100%, 180px), 1fr))', gap: '15px', marginBottom: '20px' }}>
          <div style={{ background: `linear-gradient(135deg, ${deepSightBlue}, ${deepSightBlue}dd)`, color: 'white', padding: '20px', borderRadius: '12px', textAlign: 'center' }}>
            <div style={{ fontSize: '2rem' }}><FaChartBar /></div>
            <div style={{ fontSize: '2rem', fontWeight: 'bold' }}>{totalFeedback}</div>
            <div>Total Feedback</div>
          </div>
          <div style={{ background: `linear-gradient(135deg, ${deepSightOrange}, #e67e22)`, color: 'white', padding: '20px', borderRadius: '12px', textAlign: 'center' }}>
            <div style={{ fontSize: '2rem' }}><FaBell /></div>
            <div style={{ fontSize: '2rem', fontWeight: 'bold' }}>{newFeedback}</div>
            <div>New</div>
          </div>
          <div style={{ background: `linear-gradient(135deg, #3498db, #2980b9)`, color: 'white', padding: '20px', borderRadius: '12px', textAlign: 'center' }}>
            <div style={{ fontSize: '2rem' }}><FaEye /></div>
            <div style={{ fontSize: '2rem', fontWeight: 'bold' }}>{readFeedback}</div>
            <div>Seen</div>
          </div>
          <div style={{ background: `linear-gradient(135deg, ${deepSightRed}, #c0392b)`, color: 'white', padding: '20px', borderRadius: '12px', textAlign: 'center' }}>
            <div style={{ fontSize: '2rem' }}><FaExclamationTriangle /></div>
            <div style={{ fontSize: '2rem', fontWeight: 'bold' }}>{needsAttention}</div>
            <div>Low rating, no reply</div>
          </div>
        </div>

        {/* Search and Filter Section */}
        <div style={{ background: 'white', padding: '20px', borderRadius: '12px', marginBottom: '20px' }}>
          <h3 style={{ margin: '0 0 20px 0', textAlign: 'center' }}><FaFilter style={{ marginRight: '8px' }} /> Search & Filter Feedback</h3>
          <div style={{ ...filterGridStyle, marginBottom: '15px' }}>
            <input type="text" aria-label="Search feedback" placeholder="Search by patient name, comments, or type..." value={searchTerm} onChange={(e) => setSearchTerm(e.target.value)} style={inputStyle} />
            <select value={ratingFilter} onChange={(e) => setRatingFilter(e.target.value)} style={inputStyle}>
              <option value="all">All Ratings</option>
              <option value="high">High (4-5 stars)</option>
              <option value="low">Low (1-2 stars)</option>
              <option value="5">5 Stars</option>
              <option value="4">4 Stars</option>
              <option value="3">3 Stars</option>
              <option value="2">2 Stars</option>
              <option value="1">1 Star</option>
            </select>
            <select value={typeFilter} onChange={(e) => setTypeFilter(e.target.value)} style={inputStyle}>
              <option value="all">All Types</option>
              <option value="general">General</option>
              <option value="appointment">Appointment</option>
              <option value="service">Service</option>
              <option value="staff">Staff</option>
              <option value="suggestion">Suggestion</option>
              <option value="facility">Facility</option>
            </select>
          </div>
          <div style={{ display: 'grid', gridTemplateColumns: 'repeat(auto-fit, minmax(min(100%, 180px), 1fr))', gap: '15px', marginBottom: '15px' }}>
            <div>
              <label htmlFor="feedback-status-filter" style={{ fontSize: '0.8rem', color: '#666', display: 'block', marginBottom: '6px' }}>Status</label>
              <select id="feedback-status-filter" value={statusFilter} onChange={(e) => setStatusFilter(e.target.value)} style={inputStyle}>
                <option value="all">All Statuses</option>
                <option value="new">New</option>
                <option value="read">Seen</option>
                <option value="replied">Replied</option>
                <option value="unreplied">Not replied</option>
              </select>
            </div>
            <div>
              <label htmlFor="feedback-date-from" style={{ fontSize: '0.8rem', color: '#666', display: 'flex', alignItems: 'center', gap: '4px', marginBottom: '6px' }}>
                <FaCalendarAlt /> From Date
              </label>
              <input id="feedback-date-from" type="date" value={dateFrom} max={dateTo || undefined} onChange={(e) => setDateFrom(e.target.value)} style={inputStyle} />
            </div>
            <div>
              <label htmlFor="feedback-date-to" style={{ fontSize: '0.8rem', color: '#666', display: 'flex', alignItems: 'center', gap: '4px', marginBottom: '6px' }}>
                <FaCalendarAlt /> To Date
              </label>
              <input id="feedback-date-to" type="date" value={dateTo} min={dateFrom || undefined} onChange={(e) => setDateTo(e.target.value)} style={inputStyle} />
            </div>
            <div style={{ display: 'flex', alignItems: 'flex-end' }}>
              <button onClick={clearFilters} style={{ ...buttonStyle, width: '100%', background: deepSightBlue, color: 'white' }}>Clear Filters</button>
            </div>
          </div>
          <div style={{ textAlign: 'center', color: '#6c757d', marginTop: '10px' }}>Showing {filteredFeedback.length} of {feedback.length} feedback entries</div>
        </div>

        {/* Feedback Table */}
        {filteredFeedback.length === 0 ? (
          <div style={{ textAlign: 'center', padding: '50px 0', background: 'white', borderRadius: '12px' }}><FaChartBar size={48} color="#ccc" /><p>No feedback found.</p></div>
        ) : (
          <div style={{ overflowX: 'auto', background: 'white', borderRadius: '12px' }}>
            <table style={{ width: '100%', borderCollapse: 'collapse' }}>
              <thead>
                <tr style={{ background: `linear-gradient(135deg, ${deepSightBlue}, ${deepSightBlue}dd)`, color: 'white' }}>
                  <th style={{ padding: '15px', cursor: 'pointer' }} onClick={() => handleSort("patientName")}>Patient Name {getSortIcon("patientName")}</th>
                  <th style={{ padding: '15px', cursor: 'pointer' }} onClick={() => handleSort("createdAt")}>Date {getSortIcon("createdAt")}</th>
                  <th style={{ padding: '15px', cursor: 'pointer' }} onClick={() => handleSort("rating")}>Rating {getSortIcon("rating")}</th>
                  <th style={{ padding: '15px', cursor: 'pointer' }} onClick={() => handleSort("feedbackType")}>Type {getSortIcon("feedbackType")}</th>
                  <th style={{ padding: '15px' }}>Related to</th>
                  <th style={{ padding: '15px' }}>Comments</th>
                  <th style={{ padding: '15px', cursor: 'pointer' }} onClick={() => handleSort("status")}>Status {getSortIcon("status")}</th>
                  <th style={{ padding: '15px' }}>Reply</th>
                </tr>
              </thead>
              <tbody>
                {filteredFeedback.map(item => (
                  <tr key={item.id} style={{ backgroundColor: isNewFeedback(item) ? deepSightBlueLight : "white", borderBottom: '1px solid #e9ecef' }}>
                    <td style={{ padding: '12px', textAlign: 'center', fontStyle: item.anonymous ? 'italic' : 'normal', color: item.anonymous ? '#6c757d' : 'inherit' }}>{item.displayName}</td>
                    <td style={{ padding: '12px', textAlign: 'center' }}>{formatDate(item.created_at)}</td>
                    <td style={{ padding: '12px', textAlign: 'center' }}>
                      <div style={{ display: 'flex', justifyContent: 'center', alignItems: 'center', gap: '4px' }}>
                        {renderStars(validRating(item))}
                        {validRating(item) != null && (
                          <span style={{ fontSize: '0.8rem', color: '#666', marginLeft: '4px' }}>({validRating(item)}/5)</span>
                        )}
                      </div>
                    </td>
                    <td style={{ padding: '12px', textAlign: 'center' }}>
                      <span style={{ display: 'inline-block', padding: '4px 12px', borderRadius: '20px', fontSize: '0.75rem', fontWeight: '500', backgroundColor: '#e9ecef', color: '#495057' }}>
                        {item.feedback_type || "General"}
                      </span>
                    </td>
                    <td style={{ padding: '12px', textAlign: 'center', fontSize: '0.85rem', color: '#495057' }}>
                      {item.relatedAppointment || item.relatedDoctor ? (
                        <span>
                          {item.relatedAppointment && <div>{item.relatedAppointment}</div>}
                          {item.relatedDoctor && <div>{item.relatedDoctor}</div>}
                        </span>
                      ) : (
                        '—'
                      )}
                    </td>
                    <td title={item.comments || ''} style={{ padding: '12px', maxWidth: '250px', overflow: 'hidden', textOverflow: 'ellipsis', whiteSpace: 'nowrap' }}>{item.comments || "No comments"}</td>
                    <td style={{ padding: '12px', textAlign: 'center' }}>
                      <span style={{
                        display: 'inline-block',
                        padding: '4px 12px',
                        borderRadius: '20px',
                        fontSize: '0.75rem',
                        fontWeight: '600',
                        color: 'white',
                        backgroundColor: isNewFeedback(item) ? deepSightOrange : '#3498db'
                      }}>
                        {isNewFeedback(item) ? (
                          <span style={{ display: 'inline-flex', alignItems: 'center', gap: '4px' }}><FaBell size={12} /> New</span>
                        ) : (
                          <span style={{ display: 'inline-flex', alignItems: 'center', gap: '4px' }}><FaEye size={12} /> Seen</span>
                        )}
                      </span>
                      {item.admin_reply && (
                        <div style={{ marginTop: '6px' }}>
                          <span style={{ display: 'inline-flex', alignItems: 'center', gap: '4px', padding: '3px 10px', borderRadius: '20px', fontSize: '0.7rem', fontWeight: '600', color: 'white', backgroundColor: deepSightGreen }}>
                            <FaReply size={10} /> Replied
                          </span>
                        </div>
                      )}
                    </td>
                    <td style={{ padding: '12px', textAlign: 'left', minWidth: '220px' }}>
                      {item.admin_reply ? (
                        <p style={{ margin: '0 0 0.5rem', fontSize: '0.85rem', color: '#1e293b' }}>
                          {item.admin_reply}
                          {item.replied_at && (
                            <span style={{ display: 'block', fontSize: '0.75rem', color: '#6c757d', marginTop: '2px' }}>{formatDate(item.replied_at)}</span>
                          )}
                        </p>
                      ) : null}
                      {canWrite ? (
                        <>
                          <textarea
                            value={replyDrafts[item.id] != null ? replyDrafts[item.id] : (item.admin_reply || '')}
                            onChange={(e) => setReplyDrafts((prev) => ({ ...prev, [item.id]: e.target.value }))}
                            rows="2"
                            maxLength={2000}
                            aria-label={`Reply to ${item.displayName}`}
                            placeholder="Reply to this patient"
                            style={{ width: '100%', padding: '8px', borderRadius: '8px', border: '1px solid #e2e8f0', fontSize: '0.85rem' }}
                          />
                          <div style={{ display: 'flex', gap: '0.4rem', marginTop: '0.4rem', flexWrap: 'wrap' }}>
                            <button
                              onClick={() => saveReply(item)}
                              disabled={
                                savingReplyId === item.id ||
                                !String(replyDrafts[item.id] != null ? replyDrafts[item.id] : (item.admin_reply || '')).trim() ||
                                String(replyDrafts[item.id] != null ? replyDrafts[item.id] : (item.admin_reply || '')).trim() === String(item.admin_reply || '').trim()
                              }
                              style={{ ...actionButtonStyle, background: deepSightBlue, color: "white" }}
                            >
                              {savingReplyId === item.id ? 'Saving...' : 'Send reply'}
                            </button>
                            {isNewFeedback(item) && (
                              <button
                                onClick={() => handleStatusChange(item.id, "read")}
                                disabled={updatingId === item.id}
                                style={{ ...actionButtonStyle, background: '#e2e8f0', color: "#334155", opacity: updatingId === item.id ? 0.6 : 1 }}
                              >
                                {updatingId === item.id ? 'Updating...' : 'Mark as seen'}
                              </button>
                            )}
                          </div>
                        </>
                      ) : (
                        <span style={{ color: '#6c757d', fontSize: '12px' }}>{item.admin_reply ? '' : 'View only'}</span>
                      )}
                    </td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        )}
      </div>
    </div>
  );
};

export default Feedback;
