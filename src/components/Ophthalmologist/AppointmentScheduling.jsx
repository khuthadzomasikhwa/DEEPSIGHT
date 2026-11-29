import React, { useCallback, useEffect, useMemo, useState } from 'react';
import { useAuth } from '../../contexts/AuthProvider';
import { supabase } from '../../supabase/client';
import { useNavigate } from 'react-router-dom';
import {
  FaArrowLeft,
  FaCalendarAlt,
  FaCheck,
  FaTimes,
  FaClock,
  FaUser,
  FaInfoCircle,
  FaExchangeAlt,
  FaExclamationTriangle,
} from 'react-icons/fa';
import { getVisitReasonLabel } from '../../utils/visitReasons';
import {
  CLINIC_HOURS_TEXT,
  FIXED_SLOTS,
  dateFromDayAndSlot,
  daysFromToday,
  formatSlot12h,
  getAppointmentDateKey,
  getAppointmentStart,
  isAppointmentInPast,
  isSlotTaken,
  normalizeSlot,
  slotsOverlap,
  toScheduledDateIso,
} from '../../utils/appointmentTime';
import { cancelledBy, getAppointmentStatusLabel, isCancelledStatus } from '../../utils/statusLabels';
import { getFriendlyErrorMessage } from '../../utils/friendlyMessages';
import { useToast } from '../common/ToastContainer';
import ConfirmDialog from '../common/ConfirmDialog';
import { accountIdOf, formatDay, loadPeople, selectWithFallback, updateRow, visitPerson } from './doctorData';
import { needsDoctorDiagnosis } from '../../utils/scanVisibility';

const APPOINTMENT_DURATION = 60;

const deepSightBlue = '#2c7da0';
const deepSightGreen = '#27ae60';
const deepSightRed = '#e74c3c';
const deepSightOrange = '#f39c12';

const REJECTION_REASONS = [
  { value: 'doctor_unavailable', label: 'Ophthalmologist unavailable / emergency' },
  { value: 'scheduling_conflict', label: 'Scheduling conflict' },
  { value: 'clinic_closed', label: 'Clinic closed on that day' },
  { value: 'rescheduled', label: 'Suggest patient rebook another time' },
  { value: 'patient_not_reachable', label: 'Unable to reach patient' },
  { value: 'medical_reason', label: 'Medical reason (patient not fit for this slot)' },
  { value: 'duplicate', label: 'Duplicate booking' },
  { value: 'outside_scope', label: 'Outside my specialization / capacity' },
  { value: 'other', label: 'Other reason' }
];

const ACTIVE_STATUSES = ['confirmed', 'scheduled'];

const statusOf = (apt) => String(apt?.status || '').toLowerCase();

const calculateEndTime = (slot, durationMinutes = APPOINTMENT_DURATION) => {
  const hhmm = normalizeSlot(slot);
  if (!hhmm) return null;
  const [hours, minutes] = hhmm.split(':').map(Number);
  const total = hours * 60 + minutes + durationMinutes;
  return `${String(Math.floor(total / 60)).padStart(2, '0')}:${String(total % 60).padStart(2, '0')}`;
};

const isSunday = (dayKey) => {
  const d = new Date(`${dayKey}T00:00:00`);
  return !Number.isNaN(d.getTime()) && d.getDay() === 0;
};

const sortByStart = (direction = 1) => (a, b) =>
  direction * ((getAppointmentStart(a)?.getTime() || 0) - (getAppointmentStart(b)?.getTime() || 0));

function ModalShell({ children, maxWidth = '560px' }) {
  return (
    <div style={{
      position: 'fixed',
      inset: 0,
      backgroundColor: 'rgba(0,0,0,0.5)',
      display: 'flex',
      alignItems: 'center',
      justifyContent: 'center',
      zIndex: 1000,
      padding: '1rem',
    }}>
      <div style={{
        backgroundColor: 'white',
        borderRadius: '16px',
        padding: '2rem',
        maxWidth,
        width: '100%',
        maxHeight: '90vh',
        overflowY: 'auto',
        boxSizing: 'border-box',
      }}>
        {children}
      </div>
    </div>
  );
}

export default function AppointmentScheduling() {
  const { currentUser } = useAuth();
  const navigate = useNavigate();
  const { addToast } = useToast();

  const [appointments, setAppointments] = useState([]);
  const [people, setPeople] = useState({ patientsById: {}, beneficiariesById: {} });
  const [loading, setLoading] = useState(true);
  const [loadError, setLoadError] = useState('');
  const [updating, setUpdating] = useState(false);

  const [modal, setModal] = useState(null);
  const [checking, setChecking] = useState(false);
  const [checkFailed, setCheckFailed] = useState(false);
  const [conflicts, setConflicts] = useState([]);
  const [freeSlots, setFreeSlots] = useState([]);
  const [chosenSlot, setChosenSlot] = useState('');
  const [rescheduleReason, setRescheduleReason] = useState('');

  const [rejectionReason, setRejectionReason] = useState('');
  const [rejectionNote, setRejectionNote] = useState('');
  const [customReason, setCustomReason] = useState('');

  const fetchAppointments = useCallback(async ({ quiet = false } = {}) => {
    if (!currentUser?.id) return;
    if (!quiet) setLoading(true);
    setLoadError('');
    try {
      const { data, error } = await supabase
        .from('appointments')
        .select('*')
        .eq('ophthalmologist_id', currentUser.id)
        .order('scheduled_date', { ascending: true });

      if (error) throw error;
      const rows = data || [];
      setAppointments(rows);
      setPeople(await loadPeople(rows.map(accountIdOf), rows.map((a) => a.beneficiary_id)));
    } catch (error) {
      console.error('Error fetching appointments:', error);
      setLoadError(getFriendlyErrorMessage(error, 'Could not load your appointments. Please try again.'));
    } finally {
      setLoading(false);
    }
  }, [currentUser?.id]);

  useEffect(() => {
    fetchAppointments();
  }, [fetchAppointments]);

  useEffect(() => {
    if (!currentUser?.id) return undefined;
    const channel = supabase
      .channel(`doctor_appointments_${currentUser.id}`)
      .on(
        'postgres_changes',
        { event: '*', schema: 'public', table: 'appointments', filter: `ophthalmologist_id=eq.${currentUser.id}` },
        () => fetchAppointments({ quiet: true })
      )
      .subscribe();
    return () => {
      supabase.removeChannel(channel);
    };
  }, [currentUser?.id, fetchAppointments]);

  const getVisitPerson = (apt) => visitPerson(apt, people.patientsById, people.beneficiariesById);

  const bookingsOnDay = (dayKey) =>
    appointments.filter(
      (a) => getAppointmentDateKey(a.scheduled_date) === dayKey && !isCancelledStatus(a.status)
    );

  const loadDayBookings = async (dayKey) => {
    const local = bookingsOnDay(dayKey);
    const merge = (rows) => {
      const byId = new Map();
      local.forEach((a) => byId.set(a.id, a));
      rows.forEach((a) => byId.set(a.id, a));
      return [...byId.values()];
    };
    const start = new Date(`${dayKey}T00:00:00`);
    start.setDate(start.getDate() - 1);
    const end = new Date(`${dayKey}T00:00:00`);
    end.setDate(end.getDate() + 2);
    try {
      const { data, error } = await selectWithFallback(
        (columns) =>
          supabase
            .from('appointments')
            .select(columns)
            .eq('ophthalmologist_id', currentUser.id)
            .gte('scheduled_date', start.toISOString())
            .lt('scheduled_date', end.toISOString()),
        'id, scheduled_date, time, status, proposed_new_time, patient_id, uid, beneficiary_id, patient_name, reason'
      );
      if (error) {
        if (!loadError) return local;
        throw error;
      }
      const live = (data || []).filter(
        (a) => getAppointmentDateKey(a.scheduled_date) === dayKey && !isCancelledStatus(a.status)
      );
      return merge(live);
    } catch (error) {
      if (!loadError) return local;
      throw error;
    }
  };

  const takenSlots = (bookings, excludeId) => {
    const taken = new Set();
    bookings.forEach((a) => {
      if (a.id === excludeId) return;
      if (normalizeSlot(a.time)) taken.add(normalizeSlot(a.time));
      if (statusOf(a) === 'pending_approval' && normalizeSlot(a.proposed_new_time)) {
        taken.add(normalizeSlot(a.proposed_new_time));
      }
    });
    return taken;
  };

  const openSlotsFor = (dayKey, taken, ownSlot = '') => {
    if (!dayKey || isSunday(dayKey)) return [];
    const now = new Date();
    return FIXED_SLOTS.filter((slot) => {
      if (slot === ownSlot || isSlotTaken(slot, [...taken])) return false;
      const start = dateFromDayAndSlot(dayKey, slot);
      return !!start && start > now;
    });
  };

  const findConflicts = (apt, bookings) => {
    const slot = normalizeSlot(apt.time);
    return bookings.filter(
      (a) =>
        a.id !== apt.id &&
        (slotsOverlap(a.time, slot) ||
          (statusOf(a) === 'pending_approval' && slotsOverlap(a.proposed_new_time, slot))) &&
        ['confirmed', 'scheduled', 'pending', 'pending_approval'].includes(statusOf(a))
    );
  };

  const resetReasonForm = () => {
    setRejectionReason('');
    setRejectionNote('');
    setCustomReason('');
  };

  const closeModal = () => {
    if (updating) return;
    setModal(null);
    setConflicts([]);
    setFreeSlots([]);
    setChosenSlot('');
    setCheckFailed(false);
    setRescheduleReason('');
    resetReasonForm();
  };

  const openConfirmModal = async (apt) => {
    setModal({ type: 'confirm', appointment: apt });
    setConflicts([]);
    setFreeSlots([]);
    setChosenSlot('');
    setCheckFailed(false);
    setChecking(true);
    try {
      const dayKey = getAppointmentDateKey(apt.scheduled_date);
      const bookings = await loadDayBookings(dayKey);
      const found = findConflicts(apt, bookings);
      setConflicts(found);
      if (found.length) {
        setFreeSlots(openSlotsFor(dayKey, takenSlots(bookings, apt.id), normalizeSlot(apt.time)));
      }
    } catch (error) {
      console.error('Error checking conflicts:', error);
      setCheckFailed(true);
      addToast('Could not check this time. Please try again.', 'error');
    } finally {
      setChecking(false);
    }
  };

  const openRescheduleModal = async (apt) => {
    setModal({ type: 'reschedule', appointment: apt });
    setFreeSlots([]);
    setChosenSlot('');
    setRescheduleReason('');
    setCheckFailed(false);
    setChecking(true);
    try {
      const dayKey = getAppointmentDateKey(apt.scheduled_date);
      const bookings = await loadDayBookings(dayKey);
      setFreeSlots(openSlotsFor(dayKey, takenSlots(bookings, apt.id), normalizeSlot(apt.time)));
    } catch (error) {
      console.error('Error loading free slots:', error);
      setCheckFailed(true);
      addToast('Could not load free times for that day. Please try again.', 'error');
    } finally {
      setChecking(false);
    }
  };

  const openReasonModal = (apt) => {
    resetReasonForm();
    setModal({ type: statusOf(apt) === 'pending' ? 'reject' : 'cancel', appointment: apt });
  };

  const handleConfirmAppointment = async () => {
    const apt = modal?.appointment;
    if (!apt || updating) return;
    if (isAppointmentInPast(apt)) {
      addToast('This requested time has already passed. Reject it so the patient can book a new time.', 'error');
      return;
    }

    setUpdating(true);
    try {
      const dayKey = getAppointmentDateKey(apt.scheduled_date);
      let bookings;
      try {
        bookings = await loadDayBookings(dayKey);
      } catch (error) {
        console.error('Error checking conflicts:', error);
        setCheckFailed(true);
        addToast('Could not check this time. Please try again.', 'error');
        return;
      }
      const found = findConflicts(apt, bookings);
      if (found.length) {
        setConflicts(found);
        setFreeSlots(openSlotsFor(dayKey, takenSlots(bookings, apt.id), normalizeSlot(apt.time)));
        addToast('Another visit is already booked at this time. Propose a different time instead.', 'error');
        return;
      }

      const nowIso = new Date().toISOString();
      await updateRow('appointments', apt.id, {
        status: 'confirmed',
        actual_duration: APPOINTMENT_DURATION,
        end_time: calculateEndTime(apt.time),
        confirmed_at: nowIso,
        confirmed_by: currentUser.id,
        updated_at: nowIso,
      });

      addToast(`Appointment with ${getVisitPerson(apt).name} confirmed. The patient can see it now.`, 'success');
      setModal(null);
      fetchAppointments({ quiet: true });
    } catch (error) {
      console.error('Error confirming appointment:', error);
      addToast(getFriendlyErrorMessage(error, 'Failed to confirm the appointment. Please try again.'), 'error');
    } finally {
      setUpdating(false);
    }
  };

  const handleProposeReschedule = async (slot) => {
    const apt = modal?.appointment;
    const newSlot = normalizeSlot(slot);
    if (!apt || !newSlot || updating) return;

    setUpdating(true);
    try {
      const dayKey = getAppointmentDateKey(apt.scheduled_date);
      let bookings;
      try {
        bookings = await loadDayBookings(dayKey);
      } catch (error) {
        console.error('Error loading free slots:', error);
        setCheckFailed(true);
        addToast('Could not load free times for that day. Please try again.', 'error');
        return;
      }
      const stillFree = openSlotsFor(dayKey, takenSlots(bookings, apt.id), normalizeSlot(apt.time));
      if (!stillFree.includes(newSlot)) {
        setFreeSlots(stillFree);
        setChosenSlot('');
        addToast('That time was just taken. Please pick another time.', 'error');
        return;
      }

      const nowIso = new Date().toISOString();
      const endSlot = calculateEndTime(newSlot);
      const isoStart = toScheduledDateIso(dayKey, newSlot);
      const isoEnd = toScheduledDateIso(dayKey, endSlot);
      const base = {
        status: 'pending_approval',
        proposed_duration: APPOINTMENT_DURATION,
        reschedule_requested_at: nowIso,
        reschedule_reason:
          rescheduleReason.trim() ||
          (modal.type === 'confirm' ? 'The original time is no longer available.' : 'Your ophthalmologist asked to move this visit.'),
        requires_patient_approval: true,
        updated_at: nowIso,
      };
      // proposed_new_time is timestamptz in this database; some copies use time. Try ISO first.
      const timePayloads = [
        { proposed_new_time: isoStart || newSlot, proposed_end_time: isoEnd || endSlot },
        { proposed_new_time: isoStart || newSlot, proposed_end_time: endSlot },
        { proposed_new_time: newSlot, proposed_end_time: endSlot },
      ];
      let saved = false;
      let lastError = null;
      for (const times of timePayloads) {
        try {
          await updateRow('appointments', apt.id, { ...base, ...times });
          saved = true;
          break;
        } catch (error) {
          lastError = error;
          const text = `${error?.message || ''} ${error?.details || ''}`.toLowerCase();
          if (!text.includes('invalid input syntax')) throw error;
        }
      }
      if (!saved) throw lastError;

      addToast(`New time ${formatSlot12h(newSlot)} sent to ${getVisitPerson(apt).name}. Waiting for them to accept.`, 'success');
      setModal(null);
      setChosenSlot('');
      setRescheduleReason('');
      fetchAppointments({ quiet: true });
    } catch (error) {
      console.error('Error proposing reschedule:', error);
      addToast(getFriendlyErrorMessage(error, 'Failed to propose a new time. Please try again.'), 'error');
    } finally {
      setUpdating(false);
    }
  };

  const handleCancelOrReject = async () => {
    const apt = modal?.appointment;
    if (!apt || updating) return;
    if (!rejectionReason) {
      addToast('Please select a reason.', 'error');
      return;
    }
    if (rejectionReason === 'other' && !customReason.trim()) {
      addToast('Please describe the reason.', 'error');
      return;
    }

    setUpdating(true);
    try {
      const reasonLabel = rejectionReason === 'other'
        ? customReason.trim()
        : (REJECTION_REASONS.find((r) => r.value === rejectionReason)?.label || rejectionReason);
      const nowIso = new Date().toISOString();
      const payload = {
        status: 'cancelled',
        cancelled_by: currentUser.id,
        cancelled_by_role: 'ophthalmologist',
        cancellation_reason: reasonLabel,
        cancellation_note: rejectionNote.trim(),
        cancelled_at: nowIso,
        updated_at: nowIso,
      };
      if (statusOf(apt) === 'pending_approval') {
        payload.proposed_new_time = null;
        payload.proposed_end_time = null;
      }
      await updateRow('appointments', apt.id, payload);

      const verb = modal.type === 'reject' ? 'rejected' : 'cancelled';
      addToast(`Appointment with ${getVisitPerson(apt).name} ${verb}. The patient will see your reason.`, 'success');
      setModal(null);
      resetReasonForm();
      fetchAppointments({ quiet: true });
    } catch (error) {
      console.error('Error cancelling appointment:', error);
      addToast(getFriendlyErrorMessage(error, 'Failed to update the appointment. Please try again.'), 'error');
    } finally {
      setUpdating(false);
    }
  };

  const handleMarkCompleted = async () => {
    const apt = modal?.appointment;
    if (!apt || updating) return;
    if (!isAppointmentInPast(apt)) {
      addToast('You can only mark a visit completed once its start time has passed.', 'error');
      setModal(null);
      return;
    }

    setUpdating(true);
    try {
      const nowIso = new Date().toISOString();
      await updateRow('appointments', apt.id, {
        status: 'completed',
        completed_at: nowIso,
        updated_at: nowIso,
      });

      const patientId = accountIdOf(apt);
      let stillNeedsDiagnosis = false;
      if (patientId) {
        const { data: scans } = await supabase
          .from('eye_scans')
          .select('id, diagnosis, status, ai_analysis, appointment_id, beneficiary_id')
          .eq('ophthalmologist_id', currentUser.id)
          .eq('patient_id', patientId);
        stillNeedsDiagnosis = (scans || []).some((scan) => {
          if (!needsDoctorDiagnosis(scan)) return false;
          if (scan.appointment_id) return String(scan.appointment_id) === String(apt.id);
          return String(scan.beneficiary_id || '') === String(apt.beneficiary_id || '');
        });
      }

      const name = getVisitPerson(apt).name;
      addToast(
        stillNeedsDiagnosis
          ? `Visit with ${name} marked completed. A scan still needs your diagnosis before the patient gets a report.`
          : `Visit with ${name} marked completed.`,
        'success'
      );
      setModal(null);
      fetchAppointments({ quiet: true });
    } catch (error) {
      console.error('Error marking appointment as completed:', error);
      addToast(getFriendlyErrorMessage(error, 'Failed to mark the visit completed. Please try again.'), 'error');
    } finally {
      setUpdating(false);
    }
  };

  const getStatusColor = (apt) => {
    const s = statusOf(apt);
    if (isCancelledStatus(s)) return deepSightRed;
    switch (s) {
      case 'confirmed':
      case 'scheduled':
        return deepSightGreen;
      case 'pending':
      case 'pending_approval':
        return deepSightOrange;
      case 'completed':
        return deepSightBlue;
      default:
        return '#999';
    }
  };

  const formatVisitWhen = (apt) => {
    const time = formatSlot12h(apt.time);
    return `${formatDay(apt.scheduled_date, { weekday: 'long', year: 'numeric', month: 'long', day: 'numeric' })}${time ? ` at ${time}` : ''}`;
  };

  const getVisitReason = (apt) => getVisitReasonLabel(apt?.reason);

  const getVisitCost = (apt) => {
    if (apt?.estimated_cost != null && apt.estimated_cost !== '') {
      const n = Number(apt.estimated_cost);
      if (!Number.isNaN(n)) return `R${n.toLocaleString('en-ZA')}`;
    }
    const match = String(apt?.reason || '').match(/Est\.\s*([^)]+)/i);
    return match ? match[1].trim() : '';
  };

  const sections = useMemo(() => {
    const byStatus = (statuses) => appointments.filter((apt) => statuses.includes(statusOf(apt)));
    const active = byStatus(ACTIVE_STATUSES);
    return [
      { key: 'pending', title: 'Pending Requests', color: deepSightOrange, items: byStatus(['pending']).sort(sortByStart(1)) },
      {
        key: 'overdue',
        title: 'Visit time passed — mark completed',
        color: '#1d4ed8',
        items: active.filter((apt) => isAppointmentInPast(apt)).sort(sortByStart(-1)),
      },
      {
        key: 'confirmed',
        title: 'Confirmed — upcoming',
        color: deepSightGreen,
        items: active.filter((apt) => !isAppointmentInPast(apt)).sort(sortByStart(1)),
      },
      {
        key: 'pending_approval',
        title: 'Waiting for the patient to accept a new time',
        color: deepSightOrange,
        items: byStatus(['pending_approval']).sort(sortByStart(1)),
      },
      { key: 'completed', title: 'Completed', color: deepSightBlue, items: byStatus(['completed']).sort(sortByStart(-1)) },
      {
        key: 'cancelled',
        title: 'Cancelled & rejected',
        color: deepSightRed,
        items: appointments.filter((apt) => isCancelledStatus(apt.status)).sort(sortByStart(-1)),
      },
    ];
  }, [appointments]);

  const todayCount = appointments.filter(
    (apt) => ACTIVE_STATUSES.includes(statusOf(apt)) && daysFromToday(apt) === 0
  ).length;
  const pendingCount = sections[0].items.length;

  const actionButton = (label, icon, color, onClick, { disabled = false, title } = {}) => (
    <button
      type="button"
      onClick={onClick}
      disabled={disabled || updating}
      title={title}
      style={{
        padding: '8px 14px',
        backgroundColor: disabled ? '#cbd5e1' : color,
        color: 'white',
        border: 'none',
        borderRadius: '8px',
        cursor: disabled || updating ? 'not-allowed' : 'pointer',
        display: 'flex',
        alignItems: 'center',
        gap: '0.4rem',
        fontSize: '0.88rem',
      }}
    >
      {icon} {label}
    </button>
  );

  const renderAppointmentCard = (apt) => {
    const person = getVisitPerson(apt);
    const s = statusOf(apt);
    const past = isAppointmentInPast(apt);
    const dayPassed = (daysFromToday(apt) ?? 0) < 0;
    const cost = getVisitCost(apt);
    const who = cancelledBy(apt);

    return (
      <div
        key={apt.id}
        style={{
          backgroundColor: 'white',
          borderRadius: '16px',
          padding: '1.5rem',
          boxShadow: '0 2px 10px rgba(0,0,0,0.08)',
          borderLeft: `4px solid ${getStatusColor(apt)}`
        }}
      >
        <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'flex-start', flexWrap: 'wrap', gap: '1rem' }}>
          <div style={{ flex: 1, minWidth: 240 }}>
            <div style={{ display: 'flex', alignItems: 'center', gap: '0.5rem', marginBottom: '0.5rem', flexWrap: 'wrap' }}>
              <FaUser color={deepSightBlue} />
              <strong style={{ fontSize: '1.1rem' }}>{person.name}</strong>
              {person.isBeneficiary && (
                <span style={{
                  backgroundColor: '#e8f4f8',
                  color: deepSightBlue,
                  padding: '4px 10px',
                  borderRadius: '20px',
                  fontSize: '0.7rem',
                  fontWeight: 600,
                }}>
                  Beneficiary{person.relation ? ` · ${person.relation}` : ''}
                </span>
              )}
              <span style={{
                backgroundColor: getStatusColor(apt),
                color: 'white',
                padding: '4px 12px',
                borderRadius: '20px',
                fontSize: '0.75rem',
              }}>
                {getAppointmentStatusLabel(apt)}
              </span>
              {s === 'pending_approval' && apt.proposed_new_time && (
                <span style={{
                  backgroundColor: deepSightOrange,
                  color: 'white',
                  padding: '4px 12px',
                  borderRadius: '20px',
                  fontSize: '0.7rem'
                }}>
                  Proposed: {formatSlot12h(apt.proposed_new_time)}
                </span>
              )}
            </div>
            <div style={{ color: '#666', fontSize: '0.9rem', marginBottom: '0.25rem' }}>
              <FaClock style={{ marginRight: '0.5rem', color: deepSightBlue }} />
              {formatVisitWhen(apt)}
              {apt.end_time && ACTIVE_STATUSES.includes(s) ? ` – ${formatSlot12h(apt.end_time)}` : ''}
            </div>
            <div style={{ marginTop: '0.6rem', color: '#495057', fontSize: '0.9rem', lineHeight: 1.55 }}>
              {person.isBeneficiary && (
                <div style={{ marginBottom: '0.2rem' }}>Booked by {person.bookedBy}</div>
              )}
              <div>
                <FaInfoCircle style={{ marginRight: '0.5rem', color: deepSightBlue }} />
                <strong>Reason:</strong> {getVisitReason(apt)}
              </div>
              {cost ? (
                <div style={{ marginTop: '0.15rem' }}>
                  <strong>Estimate:</strong> {cost}
                </div>
              ) : null}
            </div>
            {apt.notes && (
              <div style={{ marginTop: '0.5rem' }}>
                <small style={{ color: '#999' }}>Notes: {apt.notes}</small>
              </div>
            )}
            {s === 'pending_approval' && apt.reschedule_reason && (
              <div style={{ marginTop: '0.5rem' }}>
                <small style={{ color: '#b45309' }}>Reason for the new time: {apt.reschedule_reason}</small>
              </div>
            )}
            {isCancelledStatus(s) && (apt.cancellation_reason || who) && (
              <div style={{ marginTop: '0.5rem' }}>
                <small style={{ color: deepSightRed }}>
                  {who === 'ophthalmologist' ? 'You gave the reason' : who === 'patient' ? 'Patient cancelled' : who === 'admin' ? 'Cancelled by admin' : 'Cancelled'}
                  {apt.cancellation_reason ? `: ${apt.cancellation_reason}` : ''}
                  {apt.cancellation_note ? ` — ${apt.cancellation_note}` : ''}
                </small>
              </div>
            )}
            {s === 'pending' && past && (
              <div style={{ marginTop: '0.5rem' }}>
                <small style={{ color: deepSightRed }}>This requested time has already passed. Reject it so the patient can book again.</small>
              </div>
            )}
          </div>
          <div style={{ display: 'flex', gap: '0.5rem', flexWrap: 'wrap' }}>
            {s === 'pending' && (
              <>
                {actionButton('Confirm', <FaCheck />, deepSightGreen, () => openConfirmModal(apt), {
                  disabled: past,
                  title: past ? 'This time has already passed' : undefined,
                })}
                {!dayPassed && actionButton('Propose new time', <FaExchangeAlt />, deepSightBlue, () => openRescheduleModal(apt))}
                {actionButton('Reject', <FaTimes />, deepSightRed, () => openReasonModal(apt))}
              </>
            )}
            {ACTIVE_STATUSES.includes(s) && (
              <>
                {actionButton('Mark Completed', <FaCheck />, deepSightBlue, () => setModal({ type: 'complete', appointment: apt }), {
                  disabled: !past,
                  title: past ? undefined : 'Available once the visit has started',
                })}
                {!past && !dayPassed && actionButton('Reschedule', <FaExchangeAlt />, deepSightOrange, () => openRescheduleModal(apt))}
                {!past && actionButton('Cancel', <FaTimes />, deepSightRed, () => openReasonModal(apt))}
              </>
            )}
            {s === 'pending_approval' && (
              <>
                {!dayPassed && actionButton('Change proposed time', <FaExchangeAlt />, deepSightBlue, () => openRescheduleModal(apt))}
                {actionButton('Cancel', <FaTimes />, deepSightRed, () => openReasonModal(apt))}
              </>
            )}
          </div>
        </div>
      </div>
    );
  };

  const modalApt = modal?.appointment;
  const modalPerson = modalApt ? getVisitPerson(modalApt) : null;

  const renderSlotPicker = (onRetry) => (
    <div style={{ marginTop: '0.75rem' }}>
      {checking ? (
        <p style={{ color: '#636e72' }}>Checking free times…</p>
      ) : checkFailed ? (
        <div>
          <p style={{ color: deepSightRed, fontSize: '0.9rem', marginBottom: '0.5rem' }}>
            Free times could not be loaded.
          </p>
          {onRetry ? (
            <button
              type="button"
              onClick={onRetry}
              style={{
                padding: '8px 14px',
                backgroundColor: deepSightBlue,
                color: 'white',
                border: 'none',
                borderRadius: '8px',
                cursor: 'pointer',
              }}
            >
              Try again
            </button>
          ) : null}
        </div>
      ) : freeSlots.length === 0 ? (
        <p style={{ color: '#b45309', fontSize: '0.9rem' }}>
          No free times are left on this day. Cancel with the reason “Suggest patient rebook another time” so the patient can choose another day.
        </p>
      ) : (
        <div style={{ display: 'flex', flexWrap: 'wrap', gap: '8px' }}>
          {freeSlots.map((slot) => (
            <button
              key={slot}
              type="button"
              onClick={() => setChosenSlot(slot)}
              style={{
                padding: '8px 12px',
                backgroundColor: chosenSlot === slot ? deepSightBlue : 'white',
                color: chosenSlot === slot ? 'white' : deepSightBlue,
                border: `1px solid ${deepSightBlue}`,
                borderRadius: '8px',
                cursor: 'pointer',
                fontSize: '0.85rem',
              }}
            >
              {formatSlot12h(slot)}
            </button>
          ))}
        </div>
      )}
      <small style={{ color: '#666', display: 'block', marginTop: '8px' }}>
        Clinic hours: {CLINIC_HOURS_TEXT}. The patient must accept the new time before it is confirmed.
      </small>
    </div>
  );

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
            <FaCalendarAlt size={35} color="white" />
          </div>
          <h1 style={{ color: '#2d3436', fontSize: '2rem', marginBottom: '0.5rem' }}>Appointment Scheduling</h1>
          <p style={{ color: '#636e72' }}>
            {loading
              ? 'Manage your patient appointments'
              : `${todayCount} visit${todayCount === 1 ? '' : 's'} today · ${pendingCount} request${pendingCount === 1 ? '' : 's'} waiting for you`}
          </p>
        </div>

        {loading ? (
          <div style={{ textAlign: 'center', padding: '3rem' }}>
            <p>Loading appointments...</p>
          </div>
        ) : loadError ? (
          <div style={{ backgroundColor: 'white', borderRadius: '16px', padding: '2rem', textAlign: 'center', boxShadow: '0 2px 10px rgba(0,0,0,0.08)' }}>
            <p style={{ color: '#b45309', marginTop: 0 }}>{loadError}</p>
            <button
              type="button"
              onClick={() => fetchAppointments()}
              style={{ padding: '8px 18px', backgroundColor: deepSightBlue, color: 'white', border: 'none', borderRadius: '8px', cursor: 'pointer' }}
            >
              Try again
            </button>
          </div>
        ) : appointments.length === 0 ? (
          <div style={{
            backgroundColor: 'white',
            borderRadius: '16px',
            padding: '3rem',
            textAlign: 'center',
            boxShadow: '0 2px 10px rgba(0,0,0,0.08)'
          }}>
            <FaCalendarAlt size={48} color="#ccc" />
            <h3 style={{ color: '#636e72', marginTop: '1rem' }}>No Appointments Yet</h3>
            <p style={{ color: '#999' }}>When patients book with you, their requests appear here.</p>
          </div>
        ) : (
          <div style={{ display: 'grid', gap: '1.75rem' }}>
            {sections.map((section) => {
              if (!section.items.length) return null;
              return (
                <section key={section.key}>
                  <div style={{
                    display: 'flex',
                    alignItems: 'center',
                    justifyContent: 'space-between',
                    marginBottom: '0.75rem',
                    paddingLeft: '0.25rem'
                  }}>
                    <h2 style={{
                      margin: 0,
                      fontSize: '1.15rem',
                      color: '#2d3436',
                      borderLeft: `4px solid ${section.color}`,
                      paddingLeft: '0.75rem'
                    }}>
                      {section.title}
                    </h2>
                    <span style={{
                      backgroundColor: section.color,
                      color: 'white',
                      borderRadius: '20px',
                      padding: '2px 10px',
                      fontSize: '0.75rem',
                      fontWeight: 700
                    }}>
                      {section.items.length}
                    </span>
                  </div>
                  <div style={{ display: 'grid', gap: '1rem' }}>
                    {section.items.map(renderAppointmentCard)}
                  </div>
                </section>
              );
            })}
          </div>
        )}

        <div style={{ marginTop: '2rem', textAlign: 'center' }}>
          <button
            type="button"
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

      {modal?.type === 'confirm' && modalApt && (
        <ModalShell>
          <h2 style={{ color: deepSightGreen, marginTop: 0, marginBottom: '1rem' }}>Confirm Appointment</h2>
          <div style={{ backgroundColor: '#f8f9fa', padding: '1rem', borderRadius: '8px', marginBottom: '1rem' }}>
            <p style={{ margin: '0 0 0.4rem' }}><strong>Patient:</strong> {modalPerson.name}</p>
            {modalPerson.isBeneficiary && (
              <p style={{ margin: '0 0 0.4rem' }}>
                <strong>Booked by:</strong> {modalPerson.bookedBy}
                {modalPerson.relation ? ` (${modalPerson.relation})` : ''}
              </p>
            )}
            <p style={{ margin: '0 0 0.4rem' }}><strong>Reason:</strong> {getVisitReason(modalApt)}</p>
            {getVisitCost(modalApt) ? <p style={{ margin: '0 0 0.4rem' }}><strong>Estimate:</strong> {getVisitCost(modalApt)}</p> : null}
            <p style={{ margin: 0 }}><strong>When:</strong> {formatVisitWhen(modalApt)}</p>
          </div>

          {checking ? (
            <p style={{ color: '#636e72' }}>Checking this time…</p>
          ) : checkFailed ? (
            <div>
              <p style={{ color: deepSightRed, fontWeight: 600, marginBottom: '0.5rem' }}>
                This time could not be checked. Confirm stays off until you try again.
              </p>
              <button
                type="button"
                onClick={() => openConfirmModal(modalApt)}
                style={{
                  padding: '8px 14px',
                  backgroundColor: deepSightBlue,
                  color: 'white',
                  border: 'none',
                  borderRadius: '8px',
                  cursor: 'pointer',
                }}
              >
                Try again
              </button>
            </div>
          ) : conflicts.length > 0 ? (
            <div style={{ backgroundColor: '#fff3e0', borderLeft: `4px solid ${deepSightOrange}`, padding: '1rem', borderRadius: '8px', marginBottom: '1rem' }}>
              <h4 style={{ color: deepSightOrange, margin: '0 0 10px 0', display: 'inline-flex', alignItems: 'center', gap: '6px' }}>
                <FaExclamationTriangle /> This time is already taken
              </h4>
              <p style={{ marginTop: 0 }}>Another visit is already booked at this time:</p>
              {conflicts.map((conflict) => (
                <div key={conflict.id} style={{ backgroundColor: '#f8d7da', padding: '8px', borderRadius: '6px', marginBottom: '8px', fontSize: '13px' }}>
                  <strong>{getVisitPerson(conflict).name}</strong> at {formatSlot12h(conflict.time)} ({getAppointmentStatusLabel(conflict)})
                </div>
              ))}
              <strong>Propose a free time on the same day:</strong>
              {renderSlotPicker(() => openConfirmModal(modalApt))}
              <textarea
                value={rescheduleReason}
                onChange={(e) => setRescheduleReason(e.target.value)}
                placeholder="Optional message to the patient"
                rows={2}
                style={{ width: '100%', marginTop: '0.75rem', padding: '10px', border: '1px solid #ddd', borderRadius: '8px', boxSizing: 'border-box', resize: 'vertical' }}
              />
            </div>
          ) : null}

          <div style={{ display: 'flex', justifyContent: 'flex-end', gap: '10px', marginTop: '1rem', flexWrap: 'wrap' }}>
            <button
              type="button"
              onClick={closeModal}
              disabled={updating}
              style={{ padding: '10px 20px', backgroundColor: '#6c757d', color: 'white', border: 'none', borderRadius: '8px', cursor: 'pointer' }}
            >
              Back
            </button>
            {conflicts.length > 0 ? (
              <button
                type="button"
                onClick={() => handleProposeReschedule(chosenSlot)}
                disabled={updating || !chosenSlot}
                style={{
                  padding: '10px 20px',
                  backgroundColor: !chosenSlot || updating ? '#ccc' : deepSightBlue,
                  color: 'white',
                  border: 'none',
                  borderRadius: '8px',
                  cursor: !chosenSlot || updating ? 'not-allowed' : 'pointer',
                }}
              >
                {updating ? 'Sending…' : chosenSlot ? `Propose ${formatSlot12h(chosenSlot)}` : 'Pick a time'}
              </button>
            ) : (
              <button
                type="button"
                onClick={handleConfirmAppointment}
                disabled={updating || checking || checkFailed}
                style={{
                  padding: '10px 20px',
                  backgroundColor: updating || checking || checkFailed ? '#ccc' : deepSightGreen,
                  color: 'white',
                  border: 'none',
                  borderRadius: '8px',
                  cursor: updating || checking || checkFailed ? 'not-allowed' : 'pointer',
                }}
              >
                {updating ? 'Confirming...' : 'Confirm Appointment'}
              </button>
            )}
          </div>
        </ModalShell>
      )}

      {modal?.type === 'reschedule' && modalApt && (
        <ModalShell>
          <h2 style={{ color: deepSightBlue, marginTop: 0, marginBottom: '0.5rem' }}>Propose a new time</h2>
          <p style={{ color: '#495057', marginTop: 0 }}>
            {modalPerson.name} · currently {formatVisitWhen(modalApt)}
            {statusOf(modalApt) === 'pending_approval' && modalApt.proposed_new_time
              ? ` · already proposed ${formatSlot12h(modalApt.proposed_new_time)}`
              : ''}
          </p>
          <strong>Free times on {formatDay(modalApt.scheduled_date)}:</strong>
          {renderSlotPicker(() => openRescheduleModal(modalApt))}
          <label style={{ display: 'block', marginTop: '1rem', marginBottom: '0.4rem', fontWeight: 600 }}>
            Message to the patient (optional)
          </label>
          <textarea
            value={rescheduleReason}
            onChange={(e) => setRescheduleReason(e.target.value)}
            placeholder="e.g. I have a theatre case that morning"
            rows={3}
            style={{ width: '100%', padding: '10px', border: '1px solid #ddd', borderRadius: '8px', boxSizing: 'border-box', resize: 'vertical' }}
          />
          <div style={{ display: 'flex', justifyContent: 'flex-end', gap: '10px', marginTop: '1rem', flexWrap: 'wrap' }}>
            <button
              type="button"
              onClick={closeModal}
              disabled={updating}
              style={{ padding: '10px 20px', backgroundColor: '#6c757d', color: 'white', border: 'none', borderRadius: '8px', cursor: 'pointer' }}
            >
              Back
            </button>
            <button
              type="button"
              onClick={() => handleProposeReschedule(chosenSlot)}
              disabled={updating || !chosenSlot}
              style={{
                padding: '10px 20px',
                backgroundColor: !chosenSlot || updating ? '#ccc' : deepSightBlue,
                color: 'white',
                border: 'none',
                borderRadius: '8px',
                cursor: !chosenSlot || updating ? 'not-allowed' : 'pointer',
              }}
            >
              {updating ? 'Sending…' : chosenSlot ? `Send ${formatSlot12h(chosenSlot)} to patient` : 'Pick a time'}
            </button>
          </div>
        </ModalShell>
      )}

      {(modal?.type === 'reject' || modal?.type === 'cancel') && modalApt && (
        <ModalShell maxWidth="500px">
          <h2 style={{ color: deepSightRed, marginTop: 0, marginBottom: '1rem' }}>
            {modal.type === 'reject' ? 'Reject Booking' : 'Cancel Appointment'}
          </h2>
          <p style={{ marginTop: 0 }}>Please give a reason. The patient will see it.</p>

          <div style={{ backgroundColor: '#f8f9fa', padding: '1rem', borderRadius: '8px', marginBottom: '1rem' }}>
            <p style={{ margin: '0 0 0.4rem' }}><strong>Patient:</strong> {modalPerson.name}</p>
            <p style={{ margin: '0 0 0.4rem' }}><strong>Reason for visit:</strong> {getVisitReason(modalApt)}</p>
            <p style={{ margin: 0 }}><strong>When:</strong> {formatVisitWhen(modalApt)}</p>
          </div>

          <div style={{ marginBottom: '1rem' }}>
            <label htmlFor="rejection-reason" style={{ display: 'block', marginBottom: '0.5rem', fontWeight: '600' }}>
              Reason *
            </label>
            <select
              id="rejection-reason"
              value={rejectionReason}
              onChange={(e) => {
                setRejectionReason(e.target.value);
                if (e.target.value !== 'other') setCustomReason('');
              }}
              style={{ width: '100%', padding: '10px', border: '1px solid #ddd', borderRadius: '8px', fontSize: '14px' }}
            >
              <option value="">Select a reason</option>
              {REJECTION_REASONS.map((reason) => (
                <option key={reason.value} value={reason.value}>{reason.label}</option>
              ))}
            </select>
          </div>

          {rejectionReason === 'other' && (
            <div style={{ marginBottom: '1rem' }}>
              <label htmlFor="custom-reason" style={{ display: 'block', marginBottom: '0.5rem', fontWeight: '600' }}>
                Please specify reason *
              </label>
              <input
                id="custom-reason"
                type="text"
                value={customReason}
                onChange={(e) => setCustomReason(e.target.value)}
                placeholder="Enter the reason..."
                style={{ width: '100%', padding: '10px', border: '1px solid #ddd', borderRadius: '8px', fontSize: '14px', boxSizing: 'border-box' }}
              />
            </div>
          )}

          <div style={{ marginBottom: '1.5rem' }}>
            <label htmlFor="rejection-note" style={{ display: 'block', marginBottom: '0.5rem', fontWeight: '600' }}>
              Additional Notes (Optional)
            </label>
            <textarea
              id="rejection-note"
              value={rejectionNote}
              onChange={(e) => setRejectionNote(e.target.value)}
              placeholder="Any additional details for the patient..."
              rows="3"
              style={{ width: '100%', padding: '10px', border: '1px solid #ddd', borderRadius: '8px', resize: 'vertical', boxSizing: 'border-box' }}
            />
            <small style={{ color: '#666', marginTop: '4px', display: 'block' }}>
              This note will be visible to the patient.
            </small>
          </div>

          <div style={{ display: 'flex', justifyContent: 'flex-end', gap: '10px' }}>
            <button
              type="button"
              onClick={closeModal}
              disabled={updating}
              style={{ padding: '10px 20px', backgroundColor: '#6c757d', color: 'white', border: 'none', borderRadius: '8px', cursor: 'pointer' }}
            >
              Back
            </button>
            <button
              type="button"
              onClick={handleCancelOrReject}
              disabled={updating}
              style={{
                padding: '10px 20px',
                backgroundColor: deepSightRed,
                color: 'white',
                border: 'none',
                borderRadius: '8px',
                cursor: updating ? 'not-allowed' : 'pointer',
                opacity: updating ? 0.7 : 1
              }}
            >
              {updating ? 'Saving...' : modal.type === 'reject' ? 'Confirm Rejection' : 'Cancel Appointment'}
            </button>
          </div>
        </ModalShell>
      )}

      <ConfirmDialog
        open={modal?.type === 'complete' && Boolean(modalApt)}
        title="Mark this visit completed?"
        cancelLabel="Back"
        confirmLabel="Mark completed"
        confirmColor={deepSightBlue}
        busy={updating}
        busyLabel="Saving..."
        onCancel={closeModal}
        onConfirm={handleMarkCompleted}
      >
        {modalApt ? `${modalPerson?.name}'s visit on ${formatVisitWhen(modalApt)} will move to Completed.` : null}
      </ConfirmDialog>
    </div>
  );
}
