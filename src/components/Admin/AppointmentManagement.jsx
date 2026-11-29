import React, { useState, useEffect, useMemo } from "react";
import { useAuth } from '../../contexts/AuthProvider';
import { supabase } from "../../supabase/client";
import { useNavigate } from "react-router-dom";
import { FaArrowLeft, FaCalendarAlt, FaFilter, FaCheckCircle, FaTimesCircle, FaHourglassHalf, FaSort, FaSortUp, FaSortDown } from "react-icons/fa";
import { canAdminWrite } from '../../utils/adminPermissions';
import AdminReadOnlyBanner from './AdminReadOnlyBanner';
import { findVisitReason, getVisitReasonLabel } from '../../utils/visitReasons';
import { getAppointmentDateKey, getAppointmentStart, formatSlot12h, normalizeSlot } from '../../utils/appointmentTime';
import { getAppointmentStatusLabel, isCancelledStatus } from '../../utils/statusLabels';
import { personName, doctorTitle } from '../../utils/personNames';
import { getFriendlyErrorMessage } from '../../utils/friendlyMessages';

const STATUS_FILTERS = ['Pending', 'New time proposed', 'Confirmed', 'Completed', 'Cancelled', 'Rejected'];

const AdminAppointmentManagement = () => {
  const { currentUser, profile, user } = useAuth();
  const navigate = useNavigate();
  const canWrite = canAdminWrite(profile, user || currentUser);
  const [ophthalmologists, setOphthalmologists] = useState([]);
  const [appointments, setAppointments] = useState([]);
  const [patientsById, setPatientsById] = useState({});
  const [loading, setLoading] = useState(true);
  const [loadError, setLoadError] = useState("");
  const [searchTerm, setSearchTerm] = useState("");
  const [dateFrom, setDateFrom] = useState("");
  const [dateTo, setDateTo] = useState("");
  const [statusFilter, setStatusFilter] = useState("all");
  const [ophthalmologistFilter, setOphthalmologistFilter] = useState("all");
  const [sortField, setSortField] = useState("date");
  const [sortDirection, setSortDirection] = useState("desc");

  const deepSightBlue = "#2c7da0";
  const deepSightGreen = "#27ae60";
  const deepSightRed = "#e74c3c";
  const deepSightOrange = "#f39c12";
  const deepSightPurple = "#8e44ad";
  const userId = currentUser?.id;

  useEffect(() => {
    if (!userId) return undefined;
    let cancelled = false;

    const load = async () => {
      setLoading(true);
      setLoadError("");
      try {
        const [doctorsRes, patientsRes, appointmentsRes] = await Promise.all([
          supabase.from('ophthalmologists').select('id, first_name, last_name, email').order('first_name', { ascending: true }),
          supabase.from('patients').select('id, first_name, last_name, email'),
          supabase.from('appointments').select('*').order('scheduled_date', { ascending: false }),
        ]);
        if (appointmentsRes.error) throw appointmentsRes.error;
        if (cancelled) return;

        setAppointments(appointmentsRes.data || []);
        setOphthalmologists(doctorsRes.error ? [] : doctorsRes.data || []);
        const map = {};
        (patientsRes.error ? [] : patientsRes.data || []).forEach((p) => {
          map[p.id] = p;
        });
        setPatientsById(map);
        if (doctorsRes.error || patientsRes.error) {
          setLoadError('Some names could not be loaded, so a few rows may show "Unknown".');
        }
      } catch (error) {
        if (!cancelled) setLoadError(getFriendlyErrorMessage(error, 'Could not load appointments. Please refresh the page.'));
      } finally {
        if (!cancelled) setLoading(false);
      }
    };

    load();
    return () => {
      cancelled = true;
    };
  }, [userId]);

  const doctorsById = useMemo(() => {
    const map = {};
    ophthalmologists.forEach((d) => {
      map[d.id] = d;
    });
    return map;
  }, [ophthalmologists]);

  const getPatientDisplayName = (appointment) => {
    const stored = String(appointment.patient_name || '').trim();
    if (stored && stored.toLowerCase() !== 'unknown') return stored;
    const patient = patientsById[appointment.patient_id] || patientsById[appointment.uid];
    return personName(patient, 'Unknown Patient');
  };

  const getOphthalmologistName = (ophthalmologistId) => {
    if (!ophthalmologistId) return "Not Assigned";
    const doc = doctorsById[ophthalmologistId];
    return doc ? doctorTitle(doc, 'Unknown Ophthalmologist') : "Unknown Ophthalmologist";
  };

  const formatDate = (appointment) => {
    const key = getAppointmentDateKey(appointment.scheduled_date);
    if (!key) return "";
    const d = new Date(`${key}T00:00:00`);
    return Number.isNaN(d.getTime()) ? key : d.toLocaleDateString('en-ZA', { year: 'numeric', month: 'short', day: 'numeric' });
  };

  const formatCurrency = (amount) => {
    return new Intl.NumberFormat('en-ZA', { style: 'currency', currency: 'ZAR' }).format(amount || 0);
  };

  const getAppointmentCost = (apt) => {
    const stored = Number(apt?.estimated_cost);
    if (!Number.isNaN(stored) && stored > 0) return stored;

    const estMatch = String(apt?.reason || '').match(/Est\.\s*R?\s*([\d\s.,]+)/i);
    if (estMatch) {
      const parsed = Number(estMatch[1].replace(/\s/g, '').replace(',', '.'));
      if (!Number.isNaN(parsed) && parsed > 0) return parsed;
    }

    return findVisitReason(apt?.reason)?.price || 0;
  };

  const getStatusColor = (label) => {
    switch (label) {
      case 'Confirmed': return deepSightGreen;
      case 'Pending':
      case 'New time proposed': return deepSightOrange;
      case 'Cancelled':
      case 'Rejected': return deepSightRed;
      case 'Completed': return deepSightPurple;
      default: return '#999';
    }
  };

  const handleBackClick = () => navigate("/admin-dashboard");

  const getFilteredAndSortedAppointments = () => {
    const searchLower = searchTerm.trim().toLowerCase();
    const filtered = appointments.filter((appointment) => {
      const patientName = getPatientDisplayName(appointment).toLowerCase();
      const ophthalmologistName = getOphthalmologistName(appointment.ophthalmologist_id).toLowerCase();
      const reason = String(getVisitReasonLabel(appointment.reason) || appointment.reason || '').toLowerCase();
      const matchesSearch = !searchLower || patientName.includes(searchLower) || ophthalmologistName.includes(searchLower) || reason.includes(searchLower);
      const matchesStatus = statusFilter === "all" || getAppointmentStatusLabel(appointment) === statusFilter;
      const matchesOphthalmologist = ophthalmologistFilter === "all" || appointment.ophthalmologist_id === ophthalmologistFilter;
      const dayKey = getAppointmentDateKey(appointment.scheduled_date);
      const matchesDateFrom = !dateFrom || (dayKey && dayKey >= dateFrom);
      const matchesDateTo = !dateTo || (dayKey && dayKey <= dateTo);
      return matchesSearch && matchesStatus && matchesOphthalmologist && matchesDateFrom && matchesDateTo;
    });

    const valueFor = (apt) => {
      switch (sortField) {
        case "date": return getAppointmentStart(apt)?.getTime() || 0;
        case "patient": return getPatientDisplayName(apt).toLowerCase();
        case "ophthalmologist": return getOphthalmologistName(apt.ophthalmologist_id).toLowerCase();
        case "status": return getAppointmentStatusLabel(apt);
        case "time": return normalizeSlot(apt.time);
        default: return 0;
      }
    };

    return filtered.sort((a, b) => {
      const aValue = valueFor(a);
      const bValue = valueFor(b);
      if (aValue < bValue) return sortDirection === "asc" ? -1 : 1;
      if (aValue > bValue) return sortDirection === "asc" ? 1 : -1;
      return 0;
    });
  };

  const filteredAppointments = getFilteredAndSortedAppointments();

  const handleSort = (field) => {
    if (sortField === field) setSortDirection(sortDirection === "asc" ? "desc" : "asc");
    else { setSortField(field); setSortDirection("asc"); }
  };

  const getSortIcon = (field) => {
    if (sortField !== field) return <FaSort style={{ marginLeft: '4px' }} />;
    return sortDirection === "asc"
      ? <FaSortUp style={{ marginLeft: '4px' }} />
      : <FaSortDown style={{ marginLeft: '4px' }} />;
  };

  const clearFilters = () => {
    setSearchTerm(""); setDateFrom(""); setDateTo(""); setStatusFilter("all"); setOphthalmologistFilter("all"); setSortField("date"); setSortDirection("desc");
  };

  const countByStatus = (predicate) => appointments.filter(predicate).length;

  const inputStyle = { padding: "10px 14px", borderRadius: "8px", border: "2px solid #e1e5e9", fontSize: "1rem", outline: "none", width: "100%", boxSizing: "border-box" };
  const buttonStyle = { padding: "10px 20px", borderRadius: "8px", border: "none", fontSize: "1rem", cursor: "pointer", transition: "all 0.3s ease", fontWeight: "600", boxSizing: "border-box" };
  const filterGridStyle = { display: 'grid', gridTemplateColumns: 'repeat(auto-fit, minmax(min(100%, 220px), 1fr))', gap: '15px', alignItems: 'end' };

  if (loading) return <div style={{ textAlign: "center", paddingTop: "50px" }}>Loading appointments...</div>;

  return (
    <div style={{ minHeight: '100vh', backgroundColor: '#f0f4f8', padding: '20px' }}>
      <div style={{ maxWidth: '1400px', margin: '0 auto' }}>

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
            <FaCalendarAlt size={30} color="white" />
          </div>
          <h1 style={{ color: '#2d3436', fontSize: '28px', margin: 0 }}>All Appointments</h1>
          <p style={{ color: '#636e72', marginTop: '5px' }}>
            View every booking across the clinic. Ophthalmologists confirm, reschedule and complete their own appointments.
          </p>
        </div>

        <AdminReadOnlyBanner visible={!canWrite} />

        {loadError && (
          <div style={{ backgroundColor: '#fff3cd', color: '#856404', padding: '12px 16px', borderRadius: '10px', marginBottom: '16px', textAlign: 'center' }}>
            {loadError}
          </div>
        )}

        <div style={{ display: 'grid', gridTemplateColumns: 'repeat(auto-fit, minmax(min(100%, 170px), 1fr))', gap: '15px', marginBottom: '20px' }}>
          <div style={{ background: `linear-gradient(135deg, ${deepSightBlue}, ${deepSightBlue}dd)`, color: 'white', padding: '20px', borderRadius: '12px', textAlign: 'center' }}>
            <div style={{ fontSize: '2rem' }}><FaCalendarAlt /></div>
            <div style={{ fontSize: '2rem', fontWeight: 'bold' }}>{appointments.length}</div>
            <div>Total Appointments</div>
          </div>
          <div style={{ background: `linear-gradient(135deg, ${deepSightOrange}, #e67e22)`, color: 'white', padding: '20px', borderRadius: '12px', textAlign: 'center' }}>
            <div style={{ fontSize: '2rem' }}><FaHourglassHalf /></div>
            <div style={{ fontSize: '2rem', fontWeight: 'bold' }}>{countByStatus((a) => ['Pending', 'New time proposed'].includes(getAppointmentStatusLabel(a)))}</div>
            <div>Pending / New time proposed</div>
          </div>
          <div style={{ background: `linear-gradient(135deg, ${deepSightGreen}, #219a52)`, color: 'white', padding: '20px', borderRadius: '12px', textAlign: 'center' }}>
            <div style={{ fontSize: '2rem' }}><FaCheckCircle /></div>
            <div style={{ fontSize: '2rem', fontWeight: 'bold' }}>{countByStatus((a) => getAppointmentStatusLabel(a) === 'Confirmed')}</div>
            <div>Confirmed</div>
          </div>
          <div style={{ background: `linear-gradient(135deg, ${deepSightPurple}, #7a3d99)`, color: 'white', padding: '20px', borderRadius: '12px', textAlign: 'center' }}>
            <div style={{ fontSize: '2rem' }}><FaCheckCircle /></div>
            <div style={{ fontSize: '2rem', fontWeight: 'bold' }}>{countByStatus((a) => getAppointmentStatusLabel(a) === 'Completed')}</div>
            <div>Completed</div>
          </div>
          <div style={{ background: `linear-gradient(135deg, ${deepSightRed}, #c0392b)`, color: 'white', padding: '20px', borderRadius: '12px', textAlign: 'center' }}>
            <div style={{ fontSize: '2rem' }}><FaTimesCircle /></div>
            <div style={{ fontSize: '2rem', fontWeight: 'bold' }}>{countByStatus((a) => isCancelledStatus(a.status))}</div>
            <div>Cancelled / Rejected</div>
          </div>
        </div>

        <div style={{ background: 'white', padding: '20px', borderRadius: '12px', marginBottom: '20px' }}>
          <h3 style={{ margin: '0 0 20px 0', textAlign: 'center' }}><FaFilter style={{ marginRight: '8px' }} /> Search & Filter Appointments</h3>
          <div style={{ ...filterGridStyle, marginBottom: '15px' }}>
            <input type="text" placeholder="Search by patient, ophthalmologist or reason..." value={searchTerm} onChange={(e) => setSearchTerm(e.target.value)} style={inputStyle} />
            <select aria-label="Status" value={statusFilter} onChange={(e) => setStatusFilter(e.target.value)} style={inputStyle}>
              <option value="all">All Statuses</option>
              {STATUS_FILTERS.map((label) => <option key={label} value={label}>{label}</option>)}
            </select>
            <select aria-label="Ophthalmologist" value={ophthalmologistFilter} onChange={(e) => setOphthalmologistFilter(e.target.value)} style={inputStyle}>
              <option value="all">All Ophthalmologists</option>
              {ophthalmologists.map((oph) => <option key={oph.id} value={oph.id}>{doctorTitle(oph, oph.email || 'Ophthalmologist')}</option>)}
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
          <div style={{ textAlign: 'center', color: '#6c757d', marginTop: '10px' }}>Showing {filteredAppointments.length} of {appointments.length} appointments</div>
        </div>

        {filteredAppointments.length === 0 ? (
          <div style={{ textAlign: 'center', padding: '50px 0', background: 'white', borderRadius: '12px' }}><FaCalendarAlt size={48} color="#ccc" /><p>No appointments match your criteria.</p></div>
        ) : (
          <div style={{ overflowX: 'auto', background: 'white', borderRadius: '12px' }}>
            <table style={{ width: '100%', borderCollapse: 'collapse' }}>
              <thead>
                <tr style={{ background: `linear-gradient(135deg, ${deepSightBlue}, ${deepSightBlue}dd)`, color: 'white' }}>
                  <th style={{ padding: '15px', cursor: 'pointer' }} onClick={() => handleSort("ophthalmologist")}>Ophthalmologist {getSortIcon("ophthalmologist")}</th>
                  <th style={{ padding: '15px', cursor: 'pointer' }} onClick={() => handleSort("patient")}>Patient {getSortIcon("patient")}</th>
                  <th style={{ padding: '15px', cursor: 'pointer' }} onClick={() => handleSort("date")}>Date {getSortIcon("date")}</th>
                  <th style={{ padding: '15px', cursor: 'pointer' }} onClick={() => handleSort("time")}>Time {getSortIcon("time")}</th>
                  <th style={{ padding: '15px' }}>Reason</th>
                  <th style={{ padding: '15px', cursor: 'pointer' }} onClick={() => handleSort("status")}>Status {getSortIcon("status")}</th>
                  <th style={{ padding: '15px' }}>Cost</th>
                </tr>
              </thead>
              <tbody>
                {filteredAppointments.map((apt) => {
                  const statusLabel = getAppointmentStatusLabel(apt);
                  return (
                    <tr key={apt.id} style={{ borderBottom: '1px solid #e9ecef' }}>
                      <td style={{ padding: '12px', textAlign: 'center' }}>
                        {getOphthalmologistName(apt.ophthalmologist_id)}
                        {!apt.ophthalmologist_id && <span style={{ fontSize: '10px', display: 'block', color: deepSightOrange }}>No ophthalmologist assigned</span>}
                      </td>
                      <td style={{ padding: '12px', textAlign: 'center' }}>{getPatientDisplayName(apt)}</td>
                      <td style={{ padding: '12px', textAlign: 'center' }}>{formatDate(apt)}</td>
                      <td style={{ padding: '12px', textAlign: 'center' }}>{formatSlot12h(apt.time)}</td>
                      <td style={{ padding: '12px', textAlign: 'center' }}>{getVisitReasonLabel(apt.reason) || 'Eye Consultation'}</td>
                      <td style={{ padding: '12px', textAlign: 'center' }}>
                        <span style={{ display: 'inline-block', padding: '4px 12px', borderRadius: '20px', fontSize: '0.75rem', fontWeight: '600', color: 'white', backgroundColor: getStatusColor(statusLabel) }}>{statusLabel}</span>
                        {statusLabel === 'New time proposed' && apt.proposed_new_time && (
                          <div style={{ fontSize: '0.7rem', color: '#636e72', marginTop: '4px' }}>Proposed: {formatSlot12h(apt.proposed_new_time) || apt.proposed_new_time}</div>
                        )}
                        {isCancelledStatus(apt.status) && apt.cancellation_reason && (
                          <div style={{ fontSize: '0.7rem', color: '#636e72', marginTop: '4px', maxWidth: '200px', marginLeft: 'auto', marginRight: 'auto' }}>Reason: {apt.cancellation_reason}</div>
                        )}
                      </td>
                      <td style={{ padding: '12px', textAlign: 'center' }}><span style={{ fontWeight: '500', color: deepSightBlue }}>{formatCurrency(getAppointmentCost(apt))}</span></td>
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

export default AdminAppointmentManagement;
