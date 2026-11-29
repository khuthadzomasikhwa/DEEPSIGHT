import React, { useState, useEffect, useCallback } from "react";
import { supabase } from "../../supabase/client";
import { useAuth } from '../../contexts/AuthProvider';
import { useNavigate } from "react-router-dom";
import { FaArrowLeft, FaBell, FaPlus, FaEdit, FaTrash, FaExclamationTriangle } from "react-icons/fa";
import { canAdminWrite } from '../../utils/adminPermissions';
import AdminReadOnlyBanner from './AdminReadOnlyBanner';
import { ANNOUNCEMENT_COLUMNS, isExpiredAnnouncement, getAnnouncementExpiry } from '../../utils/announcements';
import { localDateKey } from '../../utils/appointmentTime';
import { getFriendlyErrorMessage } from '../../utils/friendlyMessages';
import { useToast } from '../common/ToastContainer';

const TITLE_MAX = 150;
const CONTENT_MAX = 2000;

const validateAnnouncement = (data) => {
  const title = data.title.trim();
  const content = data.content.trim();
  if (!title) return { error: "Please enter a title." };
  if (title.length > TITLE_MAX) return { error: `Titles can be up to ${TITLE_MAX} characters.` };
  if (!content) return { error: "Please enter the announcement text." };
  if (content.length > CONTENT_MAX) return { error: `Announcements can be up to ${CONTENT_MAX} characters.` };
  if (data.expiryTime && !data.expiryDate) return { error: "Choose an expiry date for the expiry time, or clear the time." };

  let expiryTimestamp = null;
  if (data.expiryDate) {
    const expiry = new Date(`${data.expiryDate}T${data.expiryTime || '23:59:59'}`);
    if (Number.isNaN(expiry.getTime())) return { error: "Please choose a valid expiry date and time." };
    if (expiry <= new Date()) return { error: "The expiry date and time must be in the future." };
    expiryTimestamp = expiry.toISOString();
  }

  return {
    payload: {
      title,
      content,
      important: data.important,
      expiry_date: data.expiryDate || null,
      expiry_time: data.expiryTime || null,
      expiry_timestamp: expiryTimestamp,
    },
  };
};

const announcementFormFromRecord = (announcement) => ({
  title: announcement?.title || '',
  content: announcement?.content || '',
  important: !!announcement?.important,
  expiryDate: announcement?.expiry_date ? String(announcement.expiry_date).slice(0, 10) : '',
  expiryTime: announcement?.expiry_time ? String(announcement.expiry_time).slice(0, 5) : '',
});

const announcementFormsEqual = (a, b) =>
  String(a.title || '').trim() === String(b.title || '').trim() &&
  String(a.content || '').trim() === String(b.content || '').trim() &&
  !!a.important === !!b.important &&
  String(a.expiryDate || '') === String(b.expiryDate || '') &&
  String(a.expiryTime || '').slice(0, 5) === String(b.expiryTime || '').slice(0, 5);

export default function AnnouncementsManagement() {
  const { currentUser, profile, user } = useAuth();
  const navigate = useNavigate();
  const { addToast } = useToast();
  const canWrite = canAdminWrite(profile, user || currentUser);

  const [announcements, setAnnouncements] = useState([]);
  const [showForm, setShowForm] = useState(false);
  const [formData, setFormData] = useState({
    title: "",
    content: "",
    important: false,
    expiryDate: "",
    expiryTime: "",
  });
  const [loading, setLoading] = useState(false);
  const [listLoading, setListLoading] = useState(true);
  const [error, setError] = useState("");
  const [modalError, setModalError] = useState("");
  const [modalBusy, setModalBusy] = useState(false);

  const [modal, setModal] = useState({
    visible: false,
    type: "",
    announcement: null,
  });
  const [editFormData, setEditFormData] = useState({
    title: "",
    content: "",
    important: false,
    expiryDate: "",
    expiryTime: "",
  });

  const deepSightBlue = "#2c7da0";
  const deepSightBlueDark = "#1d5d7e";
  const deepSightRed = "#e74c3c";
  const deepSightOrange = "#f39c12";
  const deepSightGray = "#6c757d";

  const fetchAnnouncements = useCallback(async () => {
    try {
      const { data, error: fetchError } = await supabase
        .from('announcements')
        .select(ANNOUNCEMENT_COLUMNS)
        .order('created_at', { ascending: false });

      if (fetchError) throw fetchError;
      setAnnouncements(data || []);
    } catch (err) {
      setError(getFriendlyErrorMessage(err, "Could not load announcements. Please refresh the page."));
    } finally {
      setListLoading(false);
    }
  }, []);

  useEffect(() => {
    fetchAnnouncements();
  }, [fetchAnnouncements]);

  const handleInputChange = (e) => {
    const { name, value, type, checked } = e.target;
    setFormData((prev) => ({ ...prev, [name]: type === "checkbox" ? checked : value }));
    if (error) setError("");
  };

  const handleEditInputChange = (e) => {
    const { name, value, type, checked } = e.target;
    setEditFormData((prev) => ({ ...prev, [name]: type === "checkbox" ? checked : value }));
    if (modalError) setModalError("");
  };

  const handleSubmit = async (e) => {
    e.preventDefault();
    if (loading) return;
    setError("");

    if (!currentUser || profile?.role !== "admin" || !canWrite) {
      setError("Viewer accounts can only view announcements. Changes are not allowed.");
      return;
    }

    const { error: validationError, payload } = validateAnnouncement(formData);
    if (validationError) {
      setError(validationError);
      return;
    }

    setLoading(true);
    try {
      const { error: insertError } = await supabase
        .from('announcements')
        .insert({
          ...payload,
          created_by: currentUser.id,
          created_at: new Date().toISOString(),
        });

      if (insertError) throw insertError;

      setFormData({ title: "", content: "", important: false, expiryDate: "", expiryTime: "" });
      setShowForm(false);
      addToast("Announcement published.", "success");
      fetchAnnouncements();
    } catch (err) {
      setError(getFriendlyErrorMessage(err, "Could not save the announcement. Please try again."));
    } finally {
      setLoading(false);
    }
  };

  const openModal = (type, announcement) => {
    if (!canWrite) return;
    setModalError("");
    setModal({ visible: true, type, announcement });
    if (type === "edit") {
      setEditFormData(announcementFormFromRecord(announcement));
    }
  };

  const closeModal = () => {
    if (modalBusy) return;
    setModalError("");
    setModal({ visible: false, type: "", announcement: null });
  };

  const handleEditSubmit = async (e) => {
    e.preventDefault();
    if (!canWrite || !modal.announcement || modalBusy) return;

    if (announcementFormsEqual(editFormData, announcementFormFromRecord(modal.announcement))) return;

    const { error: validationError, payload } = validateAnnouncement(editFormData);
    if (validationError) {
      setModalError(validationError);
      return;
    }

    setModalBusy(true);
    try {
      const { error: updateError } = await supabase
        .from('announcements')
        .update({ ...payload, updated_at: new Date().toISOString() })
        .eq('id', modal.announcement.id);

      if (updateError) throw updateError;

      setModal({ visible: false, type: "", announcement: null });
      addToast("Announcement updated.", "success");
      fetchAnnouncements();
    } catch (err) {
      setModalError(getFriendlyErrorMessage(err, "Could not update the announcement. Please try again."));
    } finally {
      setModalBusy(false);
    }
  };

  const handleDelete = async () => {
    if (!canWrite || !modal.announcement || modalBusy) return;
    setModalBusy(true);
    try {
      const { error: deleteError } = await supabase
        .from('announcements')
        .delete()
        .eq('id', modal.announcement.id);

      if (deleteError) throw deleteError;
      setModal({ visible: false, type: "", announcement: null });
      addToast("Announcement deleted.", "success");
      fetchAnnouncements();
    } catch (err) {
      setModalError(getFriendlyErrorMessage(err, "Could not delete the announcement. Please try again."));
    } finally {
      setModalBusy(false);
    }
  };

  const handleBackClick = () => {
    navigate("/admin-dashboard");
  };

  const formatExpiry = (a) => {
    const expiry = getAnnouncementExpiry(a);
    if (!expiry) return "";
    return `${expiry.toLocaleDateString()} at ${expiry.toLocaleTimeString([], { hour: '2-digit', minute: '2-digit' })}`;
  };

  const announcementHasChanges =
    modal.type === 'edit' &&
    !!modal.announcement &&
    !announcementFormsEqual(editFormData, announcementFormFromRecord(modal.announcement));

  const containerStyle = {
    fontFamily: "'Inter', sans-serif",
    background: "#f0f4f8",
    minHeight: "100vh",
    padding: "20px",
  };

  const contentStyle = {
    maxWidth: "1200px",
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

  const headerCenteredStyle = {
    textAlign: "center",
    marginBottom: "30px",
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

  const cardStyle = {
    backgroundColor: "white",
    borderRadius: "12px",
    boxShadow: "0 4px 12px rgba(0,0,0,0.1)",
    overflow: "hidden",
    marginBottom: "20px",
  };

  const cardBodyStyle = {
    padding: "20px",
  };

  const inputStyle = {
    width: "100%",
    padding: "10px 14px",
    border: "2px solid #e1e5e9",
    borderRadius: "8px",
    fontSize: "14px",
    outline: "none",
    transition: "border-color 0.3s ease",
  };

  const buttonStyle = {
    padding: "10px 20px",
    borderRadius: "8px",
    border: "none",
    fontSize: "14px",
    cursor: "pointer",
    transition: "all 0.3s ease",
    fontWeight: "600",
  };

  const errorStyle = {
    backgroundColor: "#f8d7da",
    color: deepSightRed,
    padding: "12px",
    borderRadius: "8px",
    marginBottom: "20px",
    textAlign: "center",
  };

  const announcementCardStyle = (expired, important) => ({
    backgroundColor: important && !expired ? "#fff8e7" : "white",
    borderLeft: `4px solid ${expired ? deepSightGray : (important ? deepSightOrange : deepSightBlue)}`,
    borderRadius: "12px",
    padding: "20px",
    marginBottom: "15px",
    boxShadow: "0 2px 8px rgba(0,0,0,0.05)",
    transition: "transform 0.2s ease",
  });

  const badgeStyle = (type) => {
    if (type === "important") {
      return { backgroundColor: deepSightOrange, color: "white", padding: "4px 10px", borderRadius: "20px", fontSize: "11px", fontWeight: "600", marginLeft: "10px" };
    }
    if (type === "expired") {
      return { backgroundColor: deepSightGray, color: "white", padding: "4px 10px", borderRadius: "20px", fontSize: "11px", fontWeight: "600", marginLeft: "10px" };
    }
    return {};
  };

  const modalStyle = {
    position: "fixed",
    top: 0,
    left: 0,
    width: "100%",
    height: "100%",
    backgroundColor: "rgba(0,0,0,0.5)",
    display: "flex",
    justifyContent: "center",
    alignItems: "center",
    zIndex: 1050,
  };

  const modalContentStyle = {
    background: "white",
    borderRadius: "12px",
    maxWidth: "500px",
    width: "90%",
    padding: "25px",
    boxShadow: "0 10px 30px rgba(0,0,0,0.2)",
    maxHeight: "90vh",
    overflowY: "auto",
    boxSizing: "border-box",
  };

  const expiryGridStyle = {
    display: "grid",
    gridTemplateColumns: "repeat(auto-fit, minmax(min(100%, 180px), 1fr))",
    gap: "15px",
    marginBottom: "20px",
  };

  const checkboxLabelStyle = { marginBottom: "15px", display: "flex", alignItems: "center", gap: "10px", fontWeight: "600", color: "#2d3436", cursor: "pointer" };

  const todayDate = localDateKey();
  const activeCount = announcements.filter((a) => !isExpiredAnnouncement(a)).length;

  return (
    <div style={containerStyle}>
      <div style={contentStyle}>
        
        {/* Back Button Top Right */}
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

        {/* Header Centered */}
        <div style={headerCenteredStyle}>
          <div style={headerIconStyle}>
            <FaBell size={30} color="white" />
          </div>
          <h1 style={{ color: '#2d3436', fontSize: '28px', margin: 0 }}>Announcements</h1>
          <p style={{ color: '#636e72', marginTop: '5px' }}>
            {canWrite ? 'Create, edit, and manage system announcements' : 'View system announcements (read-only)'}
          </p>
        </div>

        <AdminReadOnlyBanner visible={!canWrite} />

        {error && <div role="alert" style={errorStyle}>{error}</div>}

        {/* Add Announcement Form */}
        {showForm && canWrite && (
          <div style={cardStyle}>
            <div style={cardBodyStyle}>
              <h3 style={{ margin: "0 0 20px 0", color: "#2d3436", fontSize: "18px" }}>Create New Announcement</h3>
              <form onSubmit={handleSubmit} noValidate>
                <div style={{ marginBottom: "15px" }}>
                  <label htmlFor="new-announcement-title" style={{ display: "block", marginBottom: "5px", fontWeight: "600", color: "#2d3436" }}>Title *</label>
                  <input
                    id="new-announcement-title"
                    type="text"
                    name="title"
                    value={formData.title}
                    onChange={handleInputChange}
                    maxLength={TITLE_MAX}
                    style={{ ...inputStyle, boxSizing: "border-box" }}
                    onFocus={(e) => e.target.style.borderColor = deepSightBlue}
                    onBlur={(e) => e.target.style.borderColor = "#e1e5e9"}
                    required
                  />
                </div>
                <div style={{ marginBottom: "15px" }}>
                  <label htmlFor="new-announcement-content" style={{ display: "block", marginBottom: "5px", fontWeight: "600", color: "#2d3436" }}>Content *</label>
                  <textarea
                    id="new-announcement-content"
                    name="content"
                    rows="4"
                    value={formData.content}
                    onChange={handleInputChange}
                    maxLength={CONTENT_MAX}
                    style={{ ...inputStyle, resize: "vertical", boxSizing: "border-box" }}
                    onFocus={(e) => e.target.style.borderColor = deepSightBlue}
                    onBlur={(e) => e.target.style.borderColor = "#e1e5e9"}
                    required
                  />
                  <small style={{ color: "#6c757d", fontSize: "11px", display: "block", textAlign: "right" }}>
                    {formData.content.length}/{CONTENT_MAX}
                  </small>
                </div>
                <label style={checkboxLabelStyle}>
                  <input
                    type="checkbox"
                    name="important"
                    checked={formData.important}
                    onChange={handleInputChange}
                    style={{ width: "18px", height: "18px", cursor: "pointer" }}
                  />
                  Mark as important
                </label>
                <div style={expiryGridStyle}>
                  <div>
                    <label htmlFor="new-announcement-expiry-date" style={{ display: "block", marginBottom: "5px", fontWeight: "600", color: "#2d3436" }}>Expiry Date (Optional)</label>
                    <input
                      id="new-announcement-expiry-date"
                      type="date"
                      name="expiryDate"
                      value={formData.expiryDate}
                      onChange={handleInputChange}
                      min={todayDate}
                      style={{ ...inputStyle, boxSizing: "border-box" }}
                    />
                    <small style={{ color: "#6c757d", fontSize: "11px", display: "block", marginTop: "4px" }}>
                      Leave empty to keep it showing until you delete it.
                    </small>
                  </div>
                  <div>
                    <label htmlFor="new-announcement-expiry-time" style={{ display: "block", marginBottom: "5px", fontWeight: "600", color: "#2d3436" }}>Expiry Time (Optional)</label>
                    <input
                      id="new-announcement-expiry-time"
                      type="time"
                      name="expiryTime"
                      value={formData.expiryTime}
                      onChange={handleInputChange}
                      style={{ ...inputStyle, boxSizing: "border-box" }}
                    />
                    <small style={{ color: "#6c757d", fontSize: "11px", display: "block", marginTop: "4px" }}>
                      Without a time, it expires at the end of the day.
                    </small>
                  </div>
                </div>
                <div style={{ display: "flex", gap: "10px", justifyContent: "flex-end", flexWrap: "wrap" }}>
                  <button
                    type="button"
                    onClick={() => { setShowForm(false); setError(""); }}
                    disabled={loading}
                    style={{ ...buttonStyle, backgroundColor: "#e9ecef", color: "#495057" }}
                  >
                    Cancel
                  </button>
                  <button
                    type="submit"
                    disabled={loading}
                    style={{ ...buttonStyle, backgroundColor: deepSightBlue, color: "white", opacity: loading ? 0.6 : 1 }}
                  >
                    {loading ? "Saving..." : "Save Announcement"}
                  </button>
                </div>
              </form>
            </div>
          </div>
        )}

        {/* Announcements List */}
        <div style={cardStyle}>
          <div style={cardBodyStyle}>
            <h3 style={{ margin: "0 0 20px 0", color: "#2d3436", fontSize: "18px" }}>
              Announcements ({activeCount} active{announcements.length > activeCount ? `, ${announcements.length - activeCount} expired` : ''})
            </h3>

            {listLoading ? (
              <div style={{ textAlign: "center", padding: "40px", color: "#999" }}>Loading announcements...</div>
            ) : announcements.length === 0 ? (
              <div style={{ textAlign: "center", padding: "40px", color: "#999" }}>
                <FaBell size={48} color="#ddd" style={{ marginBottom: "10px" }} />
                <p>{canWrite ? 'No announcements yet. Click "Add New Announcement" to create one.' : 'No announcements yet.'}</p>
              </div>
            ) : (
              <div>
                {announcements.map((a) => {
                  const expired = isExpiredAnnouncement(a);
                  const expiryText = formatExpiry(a);
                  return (
                    <div key={a.id} style={announcementCardStyle(expired, a.important)}>
                      <div style={{ display: "flex", justifyContent: "space-between", alignItems: "flex-start", flexWrap: "wrap", gap: "10px", marginBottom: "10px" }}>
                        <div style={{ display: "flex", alignItems: "center", flexWrap: "wrap", gap: "5px" }}>
                          <h4 style={{ margin: 0, color: "#2d3436", fontSize: "18px" }}>{a.title}</h4>
                          {a.important && !expired && <span style={badgeStyle("important")}>Important</span>}
                          {expired && <span style={badgeStyle("expired")}>Expired</span>}
                        </div>
                        <div style={{ display: "flex", gap: "8px" }}>
                          {canWrite && (
                            <>
                          <button
                            onClick={() => openModal("edit", a)}
                            title={expired ? "Edit and set a new expiry to show it again" : undefined}
                            style={{
                              padding: "6px 12px",
                              backgroundColor: deepSightBlue,
                              color: "white",
                              border: "none",
                              borderRadius: "6px",
                              cursor: "pointer",
                              fontSize: "12px",
                              display: "flex",
                              alignItems: "center",
                              gap: "5px",
                            }}
                          >
                            <FaEdit size={12} /> Edit
                          </button>
                          <button
                            onClick={() => openModal("delete", a)}
                            style={{
                              padding: "6px 12px",
                              backgroundColor: deepSightRed,
                              color: "white",
                              border: "none",
                              borderRadius: "6px",
                              cursor: "pointer",
                              fontSize: "12px",
                              display: "flex",
                              alignItems: "center",
                              gap: "5px",
                            }}
                          >
                            <FaTrash size={12} /> Delete
                          </button>
                            </>
                          )}
                        </div>
                      </div>
                      <p style={{ color: "#555", margin: "10px 0", lineHeight: "1.5", whiteSpace: "pre-wrap", overflowWrap: "anywhere" }}>{a.content}</p>
                      <div style={{ fontSize: "12px", color: "#999", marginTop: "10px" }}>
                        <div>Created: {a.created_at ? new Date(a.created_at).toLocaleDateString() : 'Recent'}</div>
                        {expiryText && (
                          <div style={{ color: expired ? deepSightGray : deepSightOrange, marginTop: "4px" }}>
                            {expired ? 'Expired on' : 'Expires on'}: {expiryText}
                          </div>
                        )}
                      </div>
                    </div>
                  );
                })}
              </div>
            )}
          </div>
        </div>

        {/* Add New Announcement Button */}
        {!showForm && canWrite && (
          <button
            onClick={() => setShowForm(true)}
            style={{
              ...buttonStyle,
              backgroundColor: deepSightBlue,
              color: "white",
              width: "100%",
              display: "flex",
              alignItems: "center",
              justifyContent: "center",
              gap: "8px",
            }}
            onMouseOver={(e) => { e.currentTarget.style.backgroundColor = deepSightBlueDark; }}
            onMouseOut={(e) => { e.currentTarget.style.backgroundColor = deepSightBlue; }}
          >
            <FaPlus /> Add New Announcement
          </button>
        )}

        {/* Edit Modal */}
        {modal.visible && modal.type === "edit" && (
          <div style={modalStyle} role="dialog" aria-modal="true" aria-labelledby="edit-announcement-title">
            <div style={modalContentStyle}>
              <h3 id="edit-announcement-title" style={{ marginBottom: "20px", color: "#2d3436" }}>Edit Announcement</h3>
              {modalError && <div role="alert" style={errorStyle}>{modalError}</div>}
              <form onSubmit={handleEditSubmit} noValidate>
                <div style={{ marginBottom: "15px" }}>
                  <label htmlFor="edit-announcement-title-input" style={{ display: "block", marginBottom: "5px", fontWeight: "600", color: "#2d3436" }}>Title</label>
                  <input
                    id="edit-announcement-title-input"
                    type="text"
                    name="title"
                    value={editFormData.title}
                    onChange={handleEditInputChange}
                    maxLength={TITLE_MAX}
                    style={{ ...inputStyle, boxSizing: "border-box" }}
                    required
                  />
                </div>
                <div style={{ marginBottom: "15px" }}>
                  <label htmlFor="edit-announcement-content" style={{ display: "block", marginBottom: "5px", fontWeight: "600", color: "#2d3436" }}>Content</label>
                  <textarea
                    id="edit-announcement-content"
                    name="content"
                    rows="4"
                    value={editFormData.content}
                    onChange={handleEditInputChange}
                    maxLength={CONTENT_MAX}
                    style={{ ...inputStyle, resize: "vertical", boxSizing: "border-box" }}
                    required
                  />
                </div>
                <label style={checkboxLabelStyle}>
                  <input
                    type="checkbox"
                    name="important"
                    checked={editFormData.important}
                    onChange={handleEditInputChange}
                    style={{ width: "18px", height: "18px", cursor: "pointer" }}
                  />
                  Mark as important
                </label>
                <div style={expiryGridStyle}>
                  <div>
                    <label htmlFor="edit-announcement-expiry-date" style={{ display: "block", marginBottom: "5px", fontWeight: "600", color: "#2d3436" }}>Expiry Date</label>
                    <input
                      id="edit-announcement-expiry-date"
                      type="date"
                      name="expiryDate"
                      value={editFormData.expiryDate}
                      onChange={handleEditInputChange}
                      min={todayDate}
                      style={{ ...inputStyle, boxSizing: "border-box" }}
                    />
                    <small style={{ color: "#6c757d", fontSize: "11px", display: "block", marginTop: "4px" }}>
                      Clear the date to keep it showing with no expiry.
                    </small>
                  </div>
                  <div>
                    <label htmlFor="edit-announcement-expiry-time" style={{ display: "block", marginBottom: "5px", fontWeight: "600", color: "#2d3436" }}>Expiry Time</label>
                    <input
                      id="edit-announcement-expiry-time"
                      type="time"
                      name="expiryTime"
                      value={editFormData.expiryTime}
                      onChange={handleEditInputChange}
                      style={{ ...inputStyle, boxSizing: "border-box" }}
                    />
                  </div>
                </div>
                <div style={{ display: "flex", gap: "10px", justifyContent: "flex-end", flexWrap: "wrap" }}>
                  <button type="button" onClick={closeModal} disabled={modalBusy} style={{ ...buttonStyle, backgroundColor: "#e9ecef", color: "#495057" }}>Cancel</button>
                  <button
                    type="submit"
                    disabled={modalBusy || !announcementHasChanges}
                    style={{
                      ...buttonStyle,
                      backgroundColor: modalBusy || !announcementHasChanges ? '#95a5a6' : deepSightBlue,
                      color: 'white',
                      cursor: modalBusy || !announcementHasChanges ? 'not-allowed' : 'pointer',
                      opacity: modalBusy || !announcementHasChanges ? 0.6 : 1,
                    }}
                  >
                    {modalBusy ? "Saving..." : "Save Changes"}
                  </button>
                </div>
              </form>
            </div>
          </div>
        )}

        {/* Delete Modal */}
        {modal.visible && modal.type === "delete" && (
          <div style={modalStyle} role="dialog" aria-modal="true" aria-labelledby="delete-announcement-title">
            <div style={modalContentStyle}>
              <div style={{ textAlign: "center" }}>
                <FaExclamationTriangle size={48} color={deepSightRed} style={{ marginBottom: "15px" }} />
                <h3 id="delete-announcement-title" style={{ marginBottom: "10px", color: "#2d3436" }}>Confirm Delete</h3>
                {modalError && <div role="alert" style={errorStyle}>{modalError}</div>}
                <p style={{ marginBottom: "20px", color: "#666", overflowWrap: "anywhere" }}>
                  Are you sure you want to delete <strong>"{modal.announcement?.title}"</strong>?
                  <br />This action cannot be undone.
                </p>
                <div style={{ display: "flex", gap: "10px", justifyContent: "center", flexWrap: "wrap" }}>
                  <button onClick={closeModal} disabled={modalBusy} style={{ ...buttonStyle, backgroundColor: "#e9ecef", color: "#495057" }}>Cancel</button>
                  <button onClick={handleDelete} disabled={modalBusy} style={{ ...buttonStyle, backgroundColor: deepSightRed, color: "white", opacity: modalBusy ? 0.6 : 1 }}>
                    {modalBusy ? "Deleting..." : "Delete Permanently"}
                  </button>
                </div>
              </div>
            </div>
          </div>
        )}
      </div>
    </div>
  );
}
