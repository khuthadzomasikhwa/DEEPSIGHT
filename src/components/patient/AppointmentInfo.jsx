import React, { useState, useEffect, useMemo, useCallback } from 'react';
import { supabase } from '../../supabase/client';
import { useAuth } from '../../contexts/AuthProvider';
import { FaTimesCircle, FaStickyNote, FaCalendarAlt, FaHourglassHalf } from 'react-icons/fa';
import { buildWelcomeName } from '../../utils/formatDisplayName';
import { APPOINTMENT_STATUSES, VISIT_REASONS, appointmentMatchesReason, findVisitReason, getVisitReasonLabel } from '../../utils/visitReasons';
import {
  FIXED_SLOTS,
  daysFromToday,
  formatSlot12h,
  getAppointmentDateKey,
  getAppointmentStart,
  isAppointmentInPast,
  isProposedTimeInPast,
  isSlotTaken,
  localDateKey,
  normalizeSlot,
  toScheduledDateIso,
} from '../../utils/appointmentTime';
import { getAppointmentStatusLabel, isCancelledStatus, cancelledBy as getCancelledBy } from '../../utils/statusLabels';
import { doctorTitle, ophthalmologistName } from '../../utils/personNames';
import { getFriendlyErrorMessage } from '../../utils/friendlyMessages';
import { beneficiaryDisplayName } from '../../utils/beneficiaries';
import { useToast } from '../common/ToastContainer';
import PostTreatmentTracker from './PostTreatmentTracker';
import {
  fetchBookedSlots,
  fetchBookableOphthalmologists,
  fetchOphthalmologists,
  formatAppointmentDate,
  getAppointmentDateError,
  isSundayKey,
  isValidDateParts,
  mapById,
  openSlotsForDay,
} from './patientData';
import { usePatientAppointmentAlerts } from './usePatientAlerts';

const CANCELLATION_REASONS = [
  { value: 'patient_request', label: 'I no longer need this appointment' },
  { value: 'scheduling_conflict', label: 'I have a scheduling conflict' },
  { value: 'medical_reason', label: 'Medical reason / I am not feeling well' },
  { value: 'rescheduled', label: 'I want to reschedule to a different time' },
  { value: 'duplicate', label: 'Duplicate booking' },
  { value: 'other', label: 'Other reason' },
];

const digitsOnly = (value, maxLen) => String(value || '').replace(/\D/g, '').slice(0, maxLen);

const pad2 = (value) => {
  if (!value) return '';
  return value.length === 1 ? `0${value}` : value;
};

const searchText = (...values) =>
  values
    .flat()
    .map((value) =>
      String(value || '')
        .toLowerCase()
        .replace(/[./,']/g, ' ')
        .replace(/\s+/g, ' ')
        .trim()
    )
    .filter(Boolean)
    .join(' ');

const searchMatches = (haystack, query) => {
  if (!query) return true;
  if (haystack.includes(query)) return true;
  return query.split(' ').every((token) => token && haystack.includes(token));
};

const statusKey = (appt) => String(appt?.status || '').toLowerCase();
const isClosedAppointment = (appt) => isCancelledStatus(appt?.status) || statusKey(appt) === 'completed';
const appointmentTimeText = (appt) => normalizeSlot(appt?.time) || '—';

const AppointmentInfo = () => {
  const { currentUser, profile } = useAuth();
  const { addToast } = useToast();
  const [appointments, setAppointments] = useState([]);
  const [ophthalmologists, setOphthalmologists] = useState({});
  const [beneficiaries, setBeneficiaries] = useState({});
  const [loading, setLoading] = useState(true);
  const [userData, setUserData] = useState(null);
  const [patientRow, setPatientRow] = useState(null);
  
  const [showDeleteModal, setShowDeleteModal] = useState(false);
  const [appointmentToDelete, setAppointmentToDelete] = useState(null);
  const [cancellationReason, setCancellationReason] = useState('');
  const [cancellationNote, setCancellationNote] = useState('');
  const [customReason, setCustomReason] = useState('');
  const [showCustomReason, setShowCustomReason] = useState(false);
  
  const [showEditModal, setShowEditModal] = useState(false);
  const [appointmentToEdit, setAppointmentToEdit] = useState(null);
  const [editFormData, setEditFormData] = useState({
    year: '',
    month: '',
    day: '',
    time: '',
    reason: '',
    status: '',
    ophthalmologistId: ''
  });
  const [editBookedTimes, setEditBookedTimes] = useState([]);
  const [editLoadingSlots, setEditLoadingSlots] = useState(false);
  const [editSlotCheckFailed, setEditSlotCheckFailed] = useState(false);
  const [savingEdit, setSavingEdit] = useState(false);
  const [cancelling, setCancelling] = useState(false);
  const [respondingId, setRespondingId] = useState(null);
  const [loadError, setLoadError] = useState('');

  const [viewingRecoveryFor, setViewingRecoveryFor] = useState(null);
  const [searchTerm, setSearchTerm] = useState('');
  const [statusFilter, setStatusFilter] = useState('all');
  const [reasonFilter, setReasonFilter] = useState('all');
  const [dateFilter, setDateFilter] = useState('all');
  const [sortField, setSortField] = useState('date');
  const [sortOrder, setSortOrder] = useState('desc');
  const [activeTab, setActiveTab] = useState('upcoming');
  const [ophthalmologistList, setOphthalmologistList] = useState([]);

  const deepSightBlue = '#2c7da0';
  const deepSightBlueDark = '#1d5d7e';
  const deepSightBlueLight = '#e8f4f8';
  const deepSightGreen = '#27ae60';
  const deepSightRed = '#e74c3c';
  const deepSightOrange = '#f39c12';
  const deepSightPurple = '#8e44ad';
  const deepSightTeal = '#16a085';

  const editSelectedReason = findVisitReason(editFormData.reason);
  const editLinkedOphthalmologists = useMemo(() => {
    if (!editFormData.reason) return [];
    if (!editSelectedReason?.specializations) return ophthalmologistList;
    return ophthalmologistList.filter((doc) =>
      editSelectedReason.specializations.includes(doc.specialization)
    );
  }, [editFormData.reason, editSelectedReason, ophthalmologistList]);

  useEffect(() => {
    if (!showEditModal || !editFormData.reason) return;
    if (!editFormData.ophthalmologistId) return;
    const stillValid = editLinkedOphthalmologists.some((doc) => doc.id === editFormData.ophthalmologistId);
    if (!stillValid) {
      setEditFormData((prev) => ({ ...prev, ophthalmologistId: '', time: '' }));
    }
  }, [showEditModal, editFormData.reason, editFormData.ophthalmologistId, editLinkedOphthalmologists]);

  const editDateErrorLive = getAppointmentDateError(
    editFormData.year,
    editFormData.month,
    editFormData.day,
    { requireComplete: false }
  );
  const editDateIsBookable =
    isValidDateParts(editFormData.year, editFormData.month, editFormData.day) && !editDateErrorLive;
  const editComposedDate = editDateIsBookable
    ? `${editFormData.year}-${editFormData.month}-${editFormData.day}`
    : '';
  const editIsSunday = editDateIsBookable && isSundayKey(editComposedDate);

  const editKeepSlot = useMemo(() => {
    if (!appointmentToEdit) return '';
    const sameDay = getAppointmentDateKey(appointmentToEdit.scheduled_date) === editComposedDate;
    const sameDoctor = String(appointmentToEdit.ophthalmologist_id || '') === String(editFormData.ophthalmologistId || '');
    return sameDay && sameDoctor ? normalizeSlot(appointmentToEdit.time) : '';
  }, [appointmentToEdit, editComposedDate, editFormData.ophthalmologistId]);

  const editAvailableSlots = useMemo(() => {
    if (!editDateIsBookable || editIsSunday || editSlotCheckFailed) return [];
    return openSlotsForDay(editComposedDate, FIXED_SLOTS, editBookedTimes, { keep: editKeepSlot });
  }, [editDateIsBookable, editIsSunday, editSlotCheckFailed, editComposedDate, editBookedTimes, editKeepSlot]);

  const editHasChanges = (() => {
    if (!appointmentToEdit) return false;
    const [year = '', month = '', day = ''] = getAppointmentDateKey(appointmentToEdit.scheduled_date).split('-');
    return (
      String(editFormData.year || '') !== year ||
      pad2(String(editFormData.month || '')) !== pad2(month) ||
      pad2(String(editFormData.day || '')) !== pad2(day) ||
      normalizeSlot(editFormData.time) !== normalizeSlot(appointmentToEdit.time) ||
      String(editFormData.reason || '') !== getVisitReasonLabel(appointmentToEdit.reason) ||
      String(editFormData.ophthalmologistId || '') !== String(appointmentToEdit.ophthalmologist_id || '')
    );
  })();
  const editCanSave =
    editHasChanges &&
    !savingEdit &&
    !!editFormData.reason &&
    !!editFormData.time &&
    editLinkedOphthalmologists.length > 0 &&
    !!editFormData.ophthalmologistId;

  useEffect(() => {
    const fetchUserData = async () => {
      if (!currentUser) return;
      try {
        const { data: patientData } = await supabase
          .from('patients')
          .select('title, initials, last_name, first_name, full_name')
          .eq('id', currentUser.id)
          .maybeSingle();

        if (patientData) {
          setPatientRow(patientData);
          setUserData(patientData);
          return;
        }

        const { data: profileData } = await supabase
          .from('profiles')
          .select('*')
          .eq('id', currentUser.id)
          .maybeSingle();

        if (profileData) setUserData(profileData);
      } catch (error) {
        console.error('Error fetching user data:', error);
      }
    };
    fetchUserData();
  }, [currentUser]);

  useEffect(() => {
    let active = true;
    const loadOphthalmologists = async () => {
      const [{ data, error }, bookable] = await Promise.all([
        fetchOphthalmologists(),
        fetchBookableOphthalmologists(),
      ]);
      if (!active) return;
      if (error) console.error('Error fetching ophthalmologists:', error);
      setOphthalmologistList(bookable.data);
      setOphthalmologists(mapById(data));
    };
    loadOphthalmologists();
    return () => {
      active = false;
    };
  }, []);

  const refreshAppointments = useCallback(async () => {
    if (!currentUser) return;
    const { data, error } = await supabase
      .from('appointments')
      .select('*')
      .or(`patient_id.eq.${currentUser.id},uid.eq.${currentUser.id}`)
      .order('scheduled_date', { ascending: false });
    if (error) {
      console.error('Error loading appointments:', error);
      setLoadError('We could not load your appointments right now. Please refresh the page to try again.');
      return;
    }
    setLoadError('');
    setAppointments(data || []);
  }, [currentUser]);

  useEffect(() => {
    if (!currentUser) return;
    let active = true;

    const loadAll = async () => {
      const [, beneficiaryResult] = await Promise.all([
        refreshAppointments(),
        supabase
          .from('beneficiaries')
          .select('id, full_name, surname, relation')
          .eq('uid', currentUser.id),
      ]);
      if (!active) return;
      setBeneficiaries(mapById(beneficiaryResult?.data));
      setLoading(false);
    };

    loadAll();
    return () => {
      active = false;
    };
  }, [currentUser, refreshAppointments]);

  usePatientAppointmentAlerts(currentUser?.id, refreshAppointments);

  useEffect(() => {
    let active = true;
    const loadEditSlots = async () => {
      setEditSlotCheckFailed(false);
      if (!showEditModal || !editFormData.ophthalmologistId || !editComposedDate) {
        setEditBookedTimes([]);
        return;
      }
      setEditLoadingSlots(true);
      const { times, error } = await fetchBookedSlots(editFormData.ophthalmologistId, editComposedDate);
      if (!active) return;
      if (error) {
        console.error('Error fetching booked slots:', error);
        setEditBookedTimes([]);
        setEditSlotCheckFailed(true);
      } else {
        setEditBookedTimes(times);
      }
      setEditLoadingSlots(false);
    };
    loadEditSlots();
    return () => {
      active = false;
    };
  }, [showEditModal, editFormData.ophthalmologistId, editComposedDate]);

  const showSuccess = (message) => addToast(message, 'success');
  const showError = (message) => addToast(message, 'error');

  const doctorFor = (appt) => ophthalmologists[String(appt?.ophthalmologist_id)];

  const getFilteredAndSortedAppointments = () => {
    const now = new Date();
    const startTime = (appt) => getAppointmentStart(appt)?.getTime() || 0;
    let filtered = appointments.filter(appt => {
      const isUpcoming = !isClosedAppointment(appt) && !isAppointmentInPast(appt, now);

      if (activeTab === 'upcoming') {
        if (!isUpcoming) return false;
      } else if (activeTab === 'history') {
        if (isUpcoming) return false;
      }

      if (searchTerm) {
        const query = searchText(searchTerm);
        const person = getAppointmentPerson(appt);
        const beneficiary = appt.beneficiary_id ? beneficiaries[String(appt.beneficiary_id)] : null;
        const doctor = doctorFor(appt);
        const haystack = searchText(
          getPatientName(appt),
          person.name,
          appt.patient_name,
          appt.beneficiary_id ? null : patientRow?.first_name,
          appt.beneficiary_id ? null : patientRow?.last_name,
          appt.beneficiary_id ? null : patientRow?.full_name,
          appt.beneficiary_id ? null : patientRow?.initials,
          appt.beneficiary_id ? null : patientRow?.title,
          beneficiary?.full_name,
          beneficiary?.surname,
          beneficiary?.relation,
          ophthalmologistName(doctor, ''),
          doctorTitle(doctor, ''),
          doctor?.first_name,
          doctor?.last_name,
          doctor?.full_name,
          appt.reason,
          getVisitReasonLabel(appt.reason),
          getAppointmentStatusLabel(appt),
          formatAppointmentDate(appt),
          getAppointmentDateKey(appt.scheduled_date),
          appt.time,
          appt.cancellation_reason,
          appt.cancellation_note,
          appt.proposed_new_time
        );
        if (!searchMatches(haystack, query)) return false;
      }

      if (statusFilter !== 'all' && getAppointmentStatusLabel(appt) !== statusFilter) return false;
      if (reasonFilter !== 'all' && !appointmentMatchesReason(appt.reason, reasonFilter)) return false;

      if (dateFilter !== 'all') {
        const daysDiff = daysFromToday(appt);
        if (daysDiff == null) return false;
        const apptMonth = getAppointmentDateKey(appt.scheduled_date).slice(0, 7);
        const thisMonth = localDateKey().slice(0, 7);

        switch (dateFilter) {
          case 'today':
            if (daysDiff !== 0) return false;
            break;
          case 'week':
            if (daysDiff < 0 || daysDiff > 7) return false;
            break;
          case 'month':
            if (apptMonth !== thisMonth) return false;
            break;
          case 'past':
            if (!isAppointmentInPast(appt, now)) return false;
            break;
          default:
            break;
        }
      }
      return true;
    });

    filtered.sort((a, b) => {
      let aValue, bValue;
      switch (sortField) {
        case 'date':
          aValue = startTime(a);
          bValue = startTime(b);
          break;
        case 'patient':
          aValue = getPatientName(a).toLowerCase();
          bValue = getPatientName(b).toLowerCase();
          break;
        case 'ophthalmologist':
          aValue = ophthalmologistName(doctorFor(a), '').toLowerCase();
          bValue = ophthalmologistName(doctorFor(b), '').toLowerCase();
          break;
        case 'status':
          aValue = getAppointmentStatusLabel(a);
          bValue = getAppointmentStatusLabel(b);
          break;
        case 'reason':
          aValue = a.reason || '';
          bValue = b.reason || '';
          break;
        default:
          aValue = startTime(a);
          bValue = startTime(b);
      }
      if (aValue < bValue) return sortOrder === 'asc' ? -1 : 1;
      if (aValue > bValue) return sortOrder === 'asc' ? 1 : -1;
      return 0;
    });
    return filtered;
  };

  const openDeleteModal = (appointment) => {
    if (isAppointmentInPast(appointment)) {
      showError('This visit has already started, so it cannot be cancelled here. The clinic will mark it completed if you attended.');
      return;
    }
    setAppointmentToDelete(appointment);
    setCancellationReason('');
    setCancellationNote('');
    setCustomReason('');
    setShowCustomReason(false);
    setShowDeleteModal(true);
  };

  const closeDeleteModal = () => {
    setShowDeleteModal(false);
    setAppointmentToDelete(null);
    setCancellationReason('');
    setCancellationNote('');
    setCustomReason('');
    setShowCustomReason(false);
  };

  const openEditModal = (appointment) => {
    if (statusKey(appointment) !== 'pending') {
      addToast('You can only edit an appointment while it is still pending. After the doctor accepts it, cancel and book a new time if you need to change it.', 'warning');
      return;
    }
    const [year = '', month = '', day = ''] = getAppointmentDateKey(appointment.scheduled_date).split('-');
    const time = normalizeSlot(appointment.time);
    setAppointmentToEdit(appointment);
    setEditFormData({
      year,
      month,
      day,
      time,
      reason: getVisitReasonLabel(appointment.reason),
      status: appointment.status || '',
      ophthalmologistId: appointment.ophthalmologist_id || ''
    });
    setShowEditModal(true);
  };

  const closeEditModal = () => {
    setShowEditModal(false);
    setAppointmentToEdit(null);
  };

  const handleDeleteAppointment = async () => {
    if (!appointmentToDelete || cancelling) return;

    if (!cancellationReason) {
      showError('Please select a reason for cancellation.');
      return;
    }
    const trimmedCustom = customReason.trim();
    if (showCustomReason && !trimmedCustom) {
      showError('Please describe your reason for cancelling.');
      return;
    }

    const reasonLabel = CANCELLATION_REASONS.find(r => r.value === cancellationReason)?.label || cancellationReason;
    const finalReason = showCustomReason ? trimmedCustom : reasonLabel;

    setCancelling(true);
    try {
      const nowIso = new Date().toISOString();
      const { error } = await supabase
        .from('appointments')
        .update({
          status: 'cancelled',
          cancelled_at: nowIso,
          cancelled_by: currentUser?.id,
          cancelled_by_role: 'patient',
          cancellation_reason: finalReason,
          cancellation_note: cancellationNote.trim(),
          updated_at: nowIso
        })
        .eq('id', appointmentToDelete.id);

      if (error) throw error;

      closeDeleteModal();
      showSuccess('Appointment cancelled successfully.');
      refreshAppointments();
    } catch (error) {
      console.error('Error cancelling appointment:', error);
      showError(getFriendlyErrorMessage(error, 'We could not cancel this appointment. Please try again.'));
    } finally {
      setCancelling(false);
    }
  };

  const handleRescheduleResponse = async (appointment, approved) => {
    if (!appointment || respondingId) return;

    setRespondingId(appointment.id);
    try {
      const nowIso = new Date().toISOString();
      if (approved) {
        const proposed = normalizeSlot(appointment.proposed_new_time);
        const dayKey = getAppointmentDateKey(appointment.scheduled_date);
        const scheduledIso = toScheduledDateIso(dayKey, proposed);
        if (!proposed || !scheduledIso) {
          showError('This proposed time is no longer valid. Please contact your ophthalmologist.');
          return;
        }
        if (isProposedTimeInPast(appointment)) {
          showError('That proposed time has already passed. Decline it and book another visit.');
          return;
        }
        const update = {
          status: 'confirmed',
          time: proposed,
          scheduled_date: scheduledIso,
          proposed_new_time: null,
          proposed_end_time: null,
          proposed_duration: null,
          confirmed_at: nowIso,
          confirmed_by: currentUser?.id,
          updated_at: nowIso
        };
        const proposedEnd = normalizeSlot(appointment.proposed_end_time);
        if (proposedEnd) update.end_time = proposedEnd;
        if (appointment.proposed_duration != null) update.actual_duration = appointment.proposed_duration;

        const { error } = await supabase
          .from('appointments')
          .update(update)
          .eq('id', appointment.id);

        if (error) throw error;
        showSuccess(`New time accepted. Your appointment is confirmed for ${formatSlot12h(proposed)}.`);
      } else {
        const { error } = await supabase
          .from('appointments')
          .update({
            status: 'cancelled',
            cancelled_at: nowIso,
            cancelled_by: currentUser?.id,
            cancelled_by_role: 'patient',
            cancellation_reason: 'Patient declined the proposed time',
            proposed_new_time: null,
            proposed_end_time: null,
            proposed_duration: null,
            updated_at: nowIso,
          })
          .eq('id', appointment.id);

        if (error) throw error;
        showSuccess('This request has been cancelled. You can book another visit when you are ready.');
      }
      refreshAppointments();
    } catch (error) {
      console.error('Error responding to reschedule:', error);
      showError(getFriendlyErrorMessage(error, 'We could not save your response. Please try again.'));
    } finally {
      setRespondingId(null);
    }
  };

  const handleEditFormChange = (e) => {
    const { name, value } = e.target;
    if (name === 'reason') {
      setEditFormData((prev) => ({ ...prev, reason: value, ophthalmologistId: '', time: '' }));
      return;
    }
    setEditFormData((prev) => ({
      ...prev,
      [name]: value,
      ...(name === 'ophthalmologistId' ? { time: '' } : {}),
    }));
  };

  const updateEditDateField = (part, raw, maxLen) => {
    const nextPart = digitsOnly(raw, maxLen);
    setEditFormData((prev) => ({
      ...prev,
      [part]: nextPart,
      time: '',
    }));
  };

  const handleEditSubmit = async (e) => {
    e.preventDefault();
    if (!appointmentToEdit || savingEdit) return;
    if (!editHasChanges) return;
    if (statusKey(appointmentToEdit) !== 'pending') {
      showError('You can only edit an appointment while it is still pending.');
      return;
    }

    const dateError = getAppointmentDateError(editFormData.year, editFormData.month, editFormData.day);
    if (dateError) {
      showError(dateError);
      return;
    }
    if (editIsSunday) {
      showError('Appointments are not available on Sundays.');
      return;
    }
    if (!editFormData.reason) {
      showError('Please choose a reason for your visit.');
      return;
    }
    if (editLinkedOphthalmologists.length === 0) {
      showError('No ophthalmologists are currently linked to this reason. Please choose another reason.');
      return;
    }
    if (!editFormData.ophthalmologistId || !editLinkedOphthalmologists.some((doc) => doc.id === editFormData.ophthalmologistId)) {
      showError('Please choose an ophthalmologist linked to your visit reason.');
      return;
    }
    if (editSlotCheckFailed) {
      showError('We could not check which times are free right now. Please try again in a moment.');
      return;
    }
    if (!editFormData.time || !FIXED_SLOTS.includes(editFormData.time)) {
      showError('Please select an available time slot.');
      return;
    }
    if (!editAvailableSlots.includes(editFormData.time)) {
      showError('That slot is not available. Please choose another time.');
      return;
    }

    const scheduledIso = toScheduledDateIso(editComposedDate, editFormData.time);
    if (!scheduledIso) {
      showError('Please choose a valid date and time.');
      return;
    }

    setSavingEdit(true);
    try {
      const { times, error: checkError } = await fetchBookedSlots(editFormData.ophthalmologistId, editComposedDate);
      if (checkError) {
        showError('We could not check which times are free right now. Please try again in a moment.');
        return;
      }
      if (
        editFormData.time !== editKeepSlot &&
        isSlotTaken(editFormData.time, times.filter((taken) => taken !== editKeepSlot))
      ) {
        setEditBookedTimes(times);
        setEditFormData((prev) => ({ ...prev, time: '' }));
        showError('That slot was just booked by someone else. Please choose another time.');
        return;
      }

      const { error } = await supabase
        .from('appointments')
        .update({
          scheduled_date: scheduledIso,
          time: editFormData.time,
          reason: editFormData.reason,
          ophthalmologist_id: editFormData.ophthalmologistId,
          updated_at: new Date().toISOString()
        })
        .eq('id', appointmentToEdit.id);

      if (error) throw error;
      closeEditModal();
      showSuccess('Appointment updated successfully.');
      refreshAppointments();
    } catch (error) {
      console.error('Error updating appointment:', error);
      showError(getFriendlyErrorMessage(error, 'We could not update this appointment. Please try again.'));
    } finally {
      setSavingEdit(false);
    }
  };

  const handleViewRecovery = (appt) => {
    setViewingRecoveryFor(appt);
  };

  const getWelcomeName = () => {
    const fromPatient = buildWelcomeName({
      role: 'patient',
      user: currentUser,
      profile,
      person: patientRow || userData,
    });
    if (fromPatient) return fromPatient;
    return currentUser?.email || 'Patient';
  };

  const getAppointmentPerson = (appt) => {
    const beneficiary =
      appt.beneficiary_id && beneficiaries[String(appt.beneficiary_id)];
    if (beneficiary) {
      return {
        name: beneficiaryDisplayName(beneficiary),
        isBeneficiary: true,
        relation: beneficiary.relation || '',
      };
    }

    const reasonText = String(appt.reason || '');
    const forMatch = reasonText.match(/— for ([^(]+)/);
    if (forMatch) {
      return {
        name: forMatch[1].trim(),
        isBeneficiary: true,
        relation: '',
      };
    }

    return {
      name: getWelcomeName(),
      isBeneficiary: false,
      relation: '',
    };
  };

  const getPatientName = (appt) => {
    const person = getAppointmentPerson(appt);
    if (person.isBeneficiary && person.relation) {
      return `${person.name} (${person.relation})`;
    }
    return person.name;
  };

  const formatReason = (reason) => getVisitReasonLabel(reason);

  const statusBadgeLabel = (appt) =>
    statusKey(appt) === 'pending_approval' ? 'Proposed' : getAppointmentStatusLabel(appt);

  const getStatusBadgeStyle = (appt) => {
    const baseStyle = {
      display: 'inline-block',
      padding: '6px 12px',
      borderRadius: '20px',
      fontSize: '12px',
      fontWeight: '600',
      textTransform: 'uppercase',
      whiteSpace: 'nowrap',
    };
    switch (getAppointmentStatusLabel(appt)) {
      case 'Confirmed': return { ...baseStyle, backgroundColor: '#d4edda', color: '#155724' };
      case 'Pending': return { ...baseStyle, backgroundColor: '#fff3cd', color: '#856404' };
      case 'New time proposed': return { ...baseStyle, backgroundColor: '#d6eaf3', color: '#1a5674' };
      case 'Cancelled':
      case 'Rejected': return { ...baseStyle, backgroundColor: '#f8d7da', color: '#721c24' };
      case 'Completed': return { ...baseStyle, backgroundColor: '#d1ecf1', color: '#0c5460' };
      default: return { ...baseStyle, backgroundColor: '#e2e3e5', color: '#383d41' };
    }
  };

  const getCancellationDisplay = (appt) => {
    if (!isCancelledStatus(appt.status)) return null;

    const reason = appt.cancellation_reason || 'No reason provided';
    const note = appt.cancellation_note || '';
    const isRejected = getAppointmentStatusLabel(appt) === 'Rejected';
    const byRole = getCancelledBy(appt);
    const cancelledBy = isRejected ? 'Ophthalmologist' :
                        byRole === 'patient' ? 'You' :
                        byRole === 'admin' ? 'Admin' : 'System';
    
    return (
      <div style={{ 
        marginTop: '8px', 
        padding: '8px', 
        backgroundColor: '#f8d7da', 
        borderRadius: '6px',
        fontSize: '12px',
        borderLeft: `3px solid ${deepSightRed}`
      }}>
        <strong style={{ display: 'inline-flex', alignItems: 'center', gap: '4px' }}>
          <FaTimesCircle /> {isRejected ? 'Rejected:' : 'Cancelled:'}
        </strong> {reason}
        {cancelledBy !== 'You' && cancelledBy !== 'System' && (
          <div style={{ marginTop: '4px', fontSize: '10px', color: '#6c757d' }}>
            {isRejected ? 'Rejected by' : 'Cancelled by'}: {cancelledBy}
          </div>
        )}
        {note && (
          <div style={{ marginTop: '4px', color: '#721c24', fontSize: '11px', display: 'inline-flex', alignItems: 'center', gap: '4px' }}>
            <FaStickyNote /> {note}
          </div>
        )}
      </div>
    );
  };

  const getRescheduleDisplay = (appt) => {
    if (statusKey(appt) !== 'pending_approval' || !appt.proposed_new_time) return null;
    const busy = respondingId === appt.id;

    return (
      <div style={{ 
        marginTop: '8px', 
        padding: '10px', 
        backgroundColor: '#fff3e0', 
        borderRadius: '8px',
        fontSize: '13px',
        borderLeft: `3px solid ${deepSightOrange}`
      }}>
        <div style={{ display: 'flex', alignItems: 'center', gap: '8px', marginBottom: '8px' }}>
          <strong style={{ display: 'inline-flex', alignItems: 'center', gap: '6px' }}>
            <FaHourglassHalf /> Reschedule Request
          </strong>
          <span style={{
            backgroundColor: deepSightOrange,
            color: 'white',
            padding: '2px 8px',
            borderRadius: '12px',
            fontSize: '10px'
          }}>
            Action Required
          </span>
        </div>
        <p style={{ margin: '0 0 8px 0' }}>
          {doctorTitle(doctorFor(appt))} has proposed a new time: <strong>{formatSlot12h(appt.proposed_new_time)}</strong> on <strong>{formatAppointmentDate(appt)}</strong>
        </p>
        {appt.reschedule_reason && (
          <p style={{ margin: '0 0 10px 0', fontSize: '11px', color: '#666' }}>
            Reason: {appt.reschedule_reason}
          </p>
        )}
        {isProposedTimeInPast(appt) ? (
          <p style={{ margin: '0 0 10px 0', color: '#9a3412', fontWeight: 600 }}>
            That proposed time has already passed. Decline it and book another visit.
          </p>
        ) : null}
        <div style={{ display: 'flex', gap: '10px' }}>
          <button
            onClick={() => handleRescheduleResponse(appt, true)}
            disabled={busy || isProposedTimeInPast(appt)}
            style={{
              padding: '6px 16px',
              backgroundColor: deepSightGreen,
              color: 'white',
              border: 'none',
              borderRadius: '6px',
              cursor: busy ? 'wait' : 'pointer',
              opacity: busy ? 0.7 : 1,
              fontSize: '12px',
              display: 'flex',
              alignItems: 'center',
              gap: '6px'
            }}
          >
            ✓ Accept New Time
          </button>
          <button
            onClick={() => handleRescheduleResponse(appt, false)}
            disabled={busy}
            style={{
              padding: '6px 16px',
              backgroundColor: deepSightRed,
              color: 'white',
              border: 'none',
              borderRadius: '6px',
              cursor: busy ? 'wait' : 'pointer',
              opacity: busy ? 0.7 : 1,
              fontSize: '12px',
              display: 'flex',
              alignItems: 'center',
              gap: '6px'
            }}
          >
            ✗ Decline
          </button>
        </div>
        <div style={{ marginTop: '8px', fontSize: '10px', color: '#666' }}>
          If this time does not work, decline and book another visit.
        </div>
      </div>
    );
  };

  const filteredAppointments = getFilteredAndSortedAppointments();
  const totalAppointments = appointments.length;
  const upcomingAppointments = appointments.filter(appt => !isClosedAppointment(appt) && !isAppointmentInPast(appt)).length;
  const completedAppointments = appointments.filter(appt => statusKey(appt) === 'completed').length;
  const pendingAppointments = appointments.filter((appt) => {
    const status = statusKey(appt);
    if (status === 'pending') return !isAppointmentInPast(appt);
    if (status === 'pending_approval') return !isProposedTimeInPast(appt);
    return false;
  }).length;
  const cancelledAppointments = appointments.filter((appt) => getAppointmentStatusLabel(appt) === 'Cancelled').length;
  const rejectedAppointments = appointments.filter((appt) => getAppointmentStatusLabel(appt) === 'Rejected').length;

  if (loading) {
    return (
      <div style={{ display: 'flex', justifyContent: 'center', alignItems: 'center', height: '100vh', background: `linear-gradient(135deg, ${deepSightBlueLight} 0%, #c8e6c9 100%)` }}>
        <div style={{ backgroundColor: 'white', padding: '30px', borderRadius: '15px', boxShadow: '0 10px 30px rgba(0,0,0,0.1)', textAlign: 'center' }}>
          <div style={{ width: '40px', height: '40px', border: `4px solid #f3f3f3`, borderTop: `4px solid ${deepSightBlue}`, borderRadius: '50%', animation: 'spin 1s linear infinite', margin: '0 auto 20px' }}></div>
          <p style={{ margin: 0, color: '#2c3e50' }}>Loading appointments...</p>
          <style>{`@keyframes spin { 0% { transform: rotate(0deg); } 100% { transform: rotate(360deg); } }`}</style>
        </div>
      </div>
    );
  }

  return (
    <div style={{ minHeight: '100vh', background: `linear-gradient(135deg, ${deepSightBlueLight} 0%, #e9ecef 100%)`, padding: '20px' }}>
      <div style={{ maxWidth: '1400px', margin: '0 auto', backgroundColor: 'white', borderRadius: '20px', boxShadow: `0 20px 40px rgba(44,125,160,0.15)`, overflow: 'hidden' }}>
        
        {/* Header */}
        <div style={{ background: `linear-gradient(135deg, ${deepSightBlue} 0%, ${deepSightBlueDark} 100%)`, color: 'white', padding: '30px', textAlign: 'center' }}>
          <h1 style={{ margin: '0 0 10px 0', fontSize: '32px', fontWeight: '700' }}>My Appointments</h1>
          <p style={{ margin: 0, fontSize: '16px', opacity: 0.9 }}>Welcome back, {getWelcomeName()}</p>
        </div>

        {/* Statistics */}
        <div style={{ display: 'grid', gridTemplateColumns: 'repeat(auto-fit, minmax(160px, 1fr))', gap: '20px', padding: '25px', backgroundColor: '#f8f9fa' }}>
          <div style={{ background: `linear-gradient(135deg, ${deepSightBlue} 0%, ${deepSightBlueDark} 100%)`, color: 'white', padding: '20px', borderRadius: '15px', textAlign: 'center' }}>
            <h3 style={{ margin: '0 0 10px 0', fontSize: '28px' }}>{totalAppointments}</h3>
            <p style={{ margin: 0, fontSize: '14px' }}>Total Appointments</p>
          </div>
          <div style={{ background: `linear-gradient(135deg, ${deepSightOrange} 0%, #e67e22 100%)`, color: 'white', padding: '20px', borderRadius: '15px', textAlign: 'center' }}>
            <h3 style={{ margin: '0 0 10px 0', fontSize: '28px' }}>{upcomingAppointments}</h3>
            <p style={{ margin: 0, fontSize: '14px' }}>Upcoming</p>
          </div>
          <div style={{ background: `linear-gradient(135deg, ${deepSightTeal} 0%, #0e6655 100%)`, color: 'white', padding: '20px', borderRadius: '15px', textAlign: 'center' }}>
            <h3 style={{ margin: '0 0 10px 0', fontSize: '28px' }}>{completedAppointments}</h3>
            <p style={{ margin: 0, fontSize: '14px' }}>Completed</p>
          </div>
          <div style={{ background: `linear-gradient(135deg, ${deepSightPurple} 0%, #6c3483 100%)`, color: 'white', padding: '20px', borderRadius: '15px', textAlign: 'center' }}>
            <h3 style={{ margin: '0 0 10px 0', fontSize: '28px' }}>{pendingAppointments}</h3>
            <p style={{ margin: 0, fontSize: '14px' }}>Pending Action</p>
          </div>
          <div style={{ background: `linear-gradient(135deg, ${deepSightRed} 0%, #c0392b 100%)`, color: 'white', padding: '20px', borderRadius: '15px', textAlign: 'center' }}>
            <h3 style={{ margin: '0 0 10px 0', fontSize: '28px' }}>{cancelledAppointments}</h3>
            <p style={{ margin: 0, fontSize: '14px' }}>Cancelled</p>
          </div>
          <div style={{ background: 'linear-gradient(135deg, #7f8c8d 0%, #566573 100%)', color: 'white', padding: '20px', borderRadius: '15px', textAlign: 'center' }}>
            <h3 style={{ margin: '0 0 10px 0', fontSize: '28px' }}>{rejectedAppointments}</h3>
            <p style={{ margin: 0, fontSize: '14px' }}>Rejected</p>
          </div>
        </div>

        {/* Search and Filters */}
        <div style={{ background: `linear-gradient(135deg, ${deepSightBlueLight} 0%, #e9ecef 100%)`, padding: '25px', borderBottom: '1px solid #dee2e6' }}>
          <div style={{ position: 'relative', marginBottom: '20px' }}>
            <input type="text" placeholder="Search by patient name, ophthalmologist, reason, status, cancellation reason, or date..." value={searchTerm} onChange={(e) => setSearchTerm(e.target.value)} style={{ width: '100%', padding: '15px 50px 15px 20px', border: '2px solid #e9ecef', borderRadius: '25px', fontSize: '16px', outline: 'none' }} />
            <span style={{ position: 'absolute', right: '20px', top: '50%', transform: 'translateY(-50%)', color: '#6c757d', fontSize: '18px' }}>🔍</span>
          </div>

          {/* Tabs */}
          <div style={{ display: 'flex', backgroundColor: '#f8f9fa', borderRadius: '10px', padding: '5px', marginBottom: '20px' }}>
            <div onClick={() => setActiveTab('upcoming')} style={{ flex: 1, padding: '12px 20px', textAlign: 'center', borderRadius: '8px', cursor: 'pointer', fontWeight: '600', backgroundColor: activeTab === 'upcoming' ? deepSightBlue : 'transparent', color: activeTab === 'upcoming' ? 'white' : '#6c757d' }}>Upcoming Appointments</div>
            <div onClick={() => setActiveTab('history')} style={{ flex: 1, padding: '12px 20px', textAlign: 'center', borderRadius: '8px', cursor: 'pointer', fontWeight: '600', backgroundColor: activeTab === 'history' ? deepSightBlue : 'transparent', color: activeTab === 'history' ? 'white' : '#6c757d' }}>Appointment History</div>
            <div onClick={() => setActiveTab('all')} style={{ flex: 1, padding: '12px 20px', textAlign: 'center', borderRadius: '8px', cursor: 'pointer', fontWeight: '600', backgroundColor: activeTab === 'all' ? deepSightBlue : 'transparent', color: activeTab === 'all' ? 'white' : '#6c757d' }}>All Appointments</div>
          </div>

          {/* Filters */}
          <div style={{ display: 'grid', gridTemplateColumns: 'repeat(auto-fit, minmax(200px, 1fr))', gap: '15px' }}>
            <select value={statusFilter} onChange={(e) => setStatusFilter(e.target.value)} style={{ padding: '12px 15px', border: '2px solid #e9ecef', borderRadius: '10px', fontSize: '14px', backgroundColor: 'white' }}>
              <option value="all">All Statuses</option>
              {APPOINTMENT_STATUSES.map((status) => (
                <option key={status.value} value={status.value}>{status.label}</option>
              ))}
            </select>
            <select value={reasonFilter} onChange={(e) => setReasonFilter(e.target.value)} style={{ padding: '12px 15px', border: '2px solid #e9ecef', borderRadius: '10px', fontSize: '14px', backgroundColor: 'white' }}>
              <option value="all">All Reasons</option>
              {VISIT_REASONS.map((reason) => (
                <option key={reason.value} value={reason.value}>{reason.label}</option>
              ))}
            </select>
            <select value={dateFilter} onChange={(e) => setDateFilter(e.target.value)} style={{ padding: '12px 15px', border: '2px solid #e9ecef', borderRadius: '10px', fontSize: '14px', backgroundColor: 'white' }}>
              <option value="all">All Dates</option>
              <option value="today">Today</option>
              <option value="week">This Week</option>
              <option value="month">This Month</option>
              <option value="past">Past Appointments</option>
            </select>
            <select value={`${sortField}-${sortOrder}`} onChange={(e) => { const [field, order] = e.target.value.split('-'); setSortField(field); setSortOrder(order); }} style={{ padding: '12px 15px', border: '2px solid #e9ecef', borderRadius: '10px', fontSize: '14px', backgroundColor: 'white' }}>
              <option value="date-desc">Date (Newest First)</option>
              <option value="date-asc">Date (Oldest First)</option>
              <option value="patient-asc">Patient (A-Z)</option>
              <option value="patient-desc">Patient (Z-A)</option>
              <option value="ophthalmologist-asc">Ophthalmologist (A-Z)</option>
              <option value="status-asc">Status</option>
            </select>
          </div>
        </div>

        {/* Appointments Table */}
        <div style={{ padding: '25px' }}>
          {loadError && (
            <div style={{ marginBottom: '15px', padding: '12px 16px', backgroundColor: '#f8d7da', color: '#721c24', borderRadius: '8px', fontSize: '14px' }}>
              {loadError}
            </div>
          )}
          {filteredAppointments.length === 0 ? (
            <div style={{ textAlign: 'center', padding: '60px 20px', color: '#6c757d' }}>
              <div style={{ fontSize: '48px', marginBottom: '20px', color: '#6c757d' }}><FaCalendarAlt size={48} /></div>
              <h3>No appointments found</h3>
              <p>{searchTerm || statusFilter !== 'all' || reasonFilter !== 'all' || dateFilter !== 'all' ? 'Try adjusting your search criteria or filters' : 'You don\'t have any appointments yet'}</p>
            </div>
          ) : (
            <div style={{ overflowX: 'auto', borderRadius: '10px', border: '1px solid #e9ecef' }}>
              <table style={{ width: '100%', borderCollapse: 'collapse', minWidth: '800px' }}>
                <thead>
                  <tr style={{ backgroundColor: deepSightBlue }}>
                    <th style={{ padding: '15px', textAlign: 'left', color: 'white' }}>Patient</th>
                    <th style={{ padding: '15px', textAlign: 'left', color: 'white' }}>Date & Time</th>
                    <th style={{ padding: '15px', textAlign: 'left', color: 'white' }}>Ophthalmologist</th>
                    <th style={{ padding: '15px', textAlign: 'left', color: 'white' }}>Reason</th>
                    <th style={{ padding: '15px', textAlign: 'left', color: 'white' }}>Status</th>
                    <th style={{ padding: '15px', textAlign: 'center', color: 'white' }}>Actions</th>
                  </tr>
                </thead>
                <tbody>
                  {filteredAppointments.map((appt, index) => {
                    const person = getAppointmentPerson(appt);
                    return (
                    <tr key={appt.id} style={{ backgroundColor: index % 2 === 0 ? 'white' : deepSightBlueLight, borderBottom: '1px solid #e9ecef' }}>
                      <td style={{ padding: '15px' }}>
                        <div style={{ fontWeight: 600 }}>{person.name}</div>
                        {person.isBeneficiary && (
                          <div style={{ fontSize: '12px', color: '#2c7da0', marginTop: '4px' }}>
                            Beneficiary{person.relation ? ` · ${person.relation}` : ''}
                          </div>
                        )}
                        {appt.notes && (
                          <div style={{ fontSize: '12px', color: '#6c757d', marginTop: '5px', fontStyle: 'italic', display: 'inline-flex', alignItems: 'center', gap: '4px' }}>
                            <FaStickyNote /> {appt.notes}
                          </div>
                        )}
                        {getCancellationDisplay(appt)}
                        {getRescheduleDisplay(appt)}
                      </td>
                      <td style={{ padding: '15px' }}>
                        <div>{formatAppointmentDate(appt)}</div>
                        <div style={{ fontSize: '12px', color: '#6c757d' }}>
                          {statusKey(appt) === 'pending_approval' && appt.proposed_new_time ? (
                            <>
                              Original: {appointmentTimeText(appt)}<br />
                              <strong style={{ color: deepSightOrange }}>Proposed: {formatSlot12h(appt.proposed_new_time)}</strong>
                            </>
                          ) : (
                            appointmentTimeText(appt)
                          )}
                        </div>
                      </td>
                      <td style={{ padding: '15px' }}>
                        {doctorTitle(doctorFor(appt), 'Ophthalmologist')}
                      </td>
                      <td style={{ padding: '15px' }}>{formatReason(appt.reason)}</td>
                      <td style={{ padding: '15px' }}>
                        <span style={getStatusBadgeStyle(appt)}>
                          {statusBadgeLabel(appt)}
                        </span>
                      </td>
                      <td style={{ padding: '15px', textAlign: 'center' }}>
                        <div style={{ display: 'flex', gap: '8px', justifyContent: 'center', flexWrap: 'wrap' }}>
                          {statusKey(appt) === 'pending' && !isAppointmentInPast(appt) && (
                            <button onClick={() => openEditModal(appt)} style={{ padding: '6px 12px', backgroundColor: deepSightTeal, color: 'white', border: 'none', borderRadius: '4px', cursor: 'pointer', fontSize: '12px' }}>Edit</button>
                          )}
                          {statusKey(appt) === 'completed' && (
                            <button onClick={() => handleViewRecovery(appt)} style={{ padding: '6px 12px', backgroundColor: deepSightGreen, color: 'white', border: 'none', borderRadius: '4px', cursor: 'pointer', fontSize: '12px' }}>Recovery</button>
                          )}
                          {!isClosedAppointment(appt) && statusKey(appt) !== 'pending_approval' && !isAppointmentInPast(appt) && (
                            <button onClick={() => openDeleteModal(appt)} style={{ padding: '6px 12px', backgroundColor: deepSightRed, color: 'white', border: 'none', borderRadius: '4px', cursor: 'pointer', fontSize: '12px' }}>Cancel</button>
                          )}
                        </div>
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

      {/* Cancel Modal */}
      {showDeleteModal && (
        <div style={{ position: 'fixed', top: 0, left: 0, right: 0, bottom: 0, backgroundColor: 'rgba(0,0,0,0.5)', display: 'flex', alignItems: 'center', justifyContent: 'center', zIndex: 1000 }}>
          <div style={{ backgroundColor: 'white', padding: '2rem', borderRadius: '15px', maxWidth: '500px', width: '90%' }}>
            <h2 style={{ color: deepSightRed, marginBottom: '1rem' }}>Cancel Appointment</h2>
            <p>Please provide a reason for cancelling this appointment:</p>
            
            {appointmentToDelete && (
              <div style={{ margin: '1rem 0', padding: '1rem', backgroundColor: '#f8f9fa', borderRadius: '8px' }}>
                <p><strong>Patient:</strong> {getPatientName(appointmentToDelete)}</p>
                <p><strong>Date:</strong> {formatAppointmentDate(appointmentToDelete)}</p>
                <p><strong>Time:</strong> {appointmentTimeText(appointmentToDelete)}</p>
                <p><strong>Ophthalmologist:</strong> {doctorTitle(doctorFor(appointmentToDelete), 'Ophthalmologist')}</p>
              </div>
            )}
            
            <div style={{ marginBottom: '15px' }}>
              <label style={{ display: 'block', marginBottom: '8px', fontWeight: '600' }}>Reason for Cancellation *</label>
              <select
                value={cancellationReason}
                onChange={(e) => {
                  setCancellationReason(e.target.value);
                  setShowCustomReason(e.target.value === 'other');
                  if (e.target.value !== 'other') setCustomReason('');
                }}
                style={{ width: '100%', padding: '10px', border: '2px solid #e9ecef', borderRadius: '8px' }}
                required
              >
                <option value="">Select a reason</option>
                {CANCELLATION_REASONS.map(reason => (
                  <option key={reason.value} value={reason.value}>{reason.label}</option>
                ))}
              </select>
            </div>
            
            {showCustomReason && (
              <div style={{ marginBottom: '15px' }}>
                <label style={{ display: 'block', marginBottom: '8px', fontWeight: '600' }}>Please specify reason *</label>
                <input
                  type="text"
                  value={customReason}
                  onChange={(e) => setCustomReason(e.target.value)}
                  placeholder="Enter cancellation reason..."
                  style={{ width: '100%', padding: '10px', border: '2px solid #e9ecef', borderRadius: '8px' }}
                  required
                />
              </div>
            )}
            
            <div style={{ marginBottom: '20px' }}>
              <label style={{ display: 'block', marginBottom: '8px', fontWeight: '600' }}>Additional Notes (Optional)</label>
              <textarea
                value={cancellationNote}
                onChange={(e) => setCancellationNote(e.target.value)}
                placeholder="Any additional details about the cancellation..."
                rows="3"
                style={{ width: '100%', padding: '10px', border: '2px solid #e9ecef', borderRadius: '8px', resize: 'vertical' }}
              />
            </div>
            
            <div style={{ display: 'flex', justifyContent: 'flex-end', gap: '10px' }}>
              <button onClick={closeDeleteModal} disabled={cancelling} style={{ padding: '10px 20px', backgroundColor: '#6c757d', color: 'white', border: 'none', borderRadius: '8px', cursor: 'pointer' }}>Keep Appointment</button>
              <button
                onClick={handleDeleteAppointment}
                disabled={cancelling || !cancellationReason || (showCustomReason && !customReason.trim())}
                style={{
                  padding: '10px 20px',
                  backgroundColor: (cancelling || !cancellationReason || (showCustomReason && !customReason.trim())) ? '#95a5a6' : deepSightRed,
                  color: 'white',
                  border: 'none',
                  borderRadius: '8px',
                  cursor: cancelling ? 'wait' : 'pointer',
                }}
              >
                {cancelling ? 'Cancelling...' : 'Confirm Cancellation'}
              </button>
            </div>
          </div>
        </div>
      )}

      {/* Edit Modal */}
      {showEditModal && (
        <div style={{ position: 'fixed', top: 0, left: 0, right: 0, bottom: 0, backgroundColor: 'rgba(0,0,0,0.5)', display: 'flex', alignItems: 'center', justifyContent: 'center', zIndex: 1000 }}>
          <div style={{ backgroundColor: 'white', padding: '2rem', borderRadius: '15px', maxWidth: '600px', width: '90%' }}>
            <h2>Edit Appointment</h2>
            <form onSubmit={handleEditSubmit}>
              <div style={{ marginBottom: '15px' }}>
                <label style={{ display: 'block', marginBottom: '8px', fontWeight: 600 }}>Date * (YYYY / MM / DD)</label>
                <div style={{ display: 'grid', gridTemplateColumns: '1.4fr 0.8fr 0.8fr', gap: '10px' }}>
                  <input
                    type="text"
                    inputMode="numeric"
                    placeholder="YYYY"
                    value={editFormData.year}
                    maxLength={4}
                    onChange={(e) => updateEditDateField('year', e.target.value, 4)}
                    style={{
                      width: '100%',
                      padding: '10px',
                      border: `2px solid ${editDateErrorLive ? deepSightRed : '#e9ecef'}`,
                      borderRadius: '8px',
                      boxSizing: 'border-box',
                    }}
                  />
                  <input
                    type="text"
                    inputMode="numeric"
                    placeholder="MM"
                    value={editFormData.month}
                    maxLength={2}
                    onChange={(e) => updateEditDateField('month', e.target.value, 2)}
                    onBlur={() => setEditFormData((prev) => ({ ...prev, month: prev.month ? pad2(prev.month) : prev.month }))}
                    style={{
                      width: '100%',
                      padding: '10px',
                      border: `2px solid ${editDateErrorLive ? deepSightRed : '#e9ecef'}`,
                      borderRadius: '8px',
                      boxSizing: 'border-box',
                    }}
                  />
                  <input
                    type="text"
                    inputMode="numeric"
                    placeholder="DD"
                    value={editFormData.day}
                    maxLength={2}
                    onChange={(e) => updateEditDateField('day', e.target.value, 2)}
                    onBlur={() => setEditFormData((prev) => ({ ...prev, day: prev.day ? pad2(prev.day) : prev.day }))}
                    style={{
                      width: '100%',
                      padding: '10px',
                      border: `2px solid ${editDateErrorLive ? deepSightRed : '#e9ecef'}`,
                      borderRadius: '8px',
                      boxSizing: 'border-box',
                    }}
                  />
                </div>
                {editDateErrorLive && (
                  <div style={{ fontSize: '0.7rem', color: deepSightRed, marginTop: '6px', display: 'flex', alignItems: 'center', gap: '4px' }}>
                    <FaTimesCircle size={12} /> {editDateErrorLive}
                  </div>
                )}
              </div>
              <div style={{ marginBottom: '15px' }}>
                <label style={{ display: 'block', marginBottom: '8px', fontWeight: 600 }}>Available time slots</label>
                {!editDateIsBookable ? (
                  <p style={{ margin: 0, color: '#636e72', fontSize: '14px' }}>Select a valid date to see open slots.</p>
                ) : editLoadingSlots ? (
                  <p style={{ margin: 0, color: '#636e72', fontSize: '14px' }}>Checking availability...</p>
                ) : editIsSunday ? (
                  <p style={{ margin: 0, color: deepSightRed, fontSize: '14px' }}>Closed on Sunday</p>
                ) : editSlotCheckFailed ? (
                  <p style={{ margin: 0, color: deepSightRed, fontSize: '14px' }}>We could not check which times are free right now. Please try again in a moment.</p>
                ) : editAvailableSlots.length === 0 ? (
                  <p style={{ margin: 0, color: deepSightRed, fontSize: '14px' }}>No open slots for this day. Try another date.</p>
                ) : (
                  <div style={{ display: 'grid', gridTemplateColumns: 'repeat(auto-fill, minmax(90px, 1fr))', gap: '8px' }}>
                    {editAvailableSlots.map((slot) => {
                      const selected = editFormData.time === slot;
                      return (
                        <button
                          key={slot}
                          type="button"
                          onClick={() => setEditFormData((prev) => ({ ...prev, time: slot }))}
                          style={{
                            padding: '10px 8px',
                            borderRadius: '8px',
                            border: selected ? `2px solid ${deepSightBlue}` : '2px solid #e9ecef',
                            background: selected ? deepSightBlue : 'white',
                            color: selected ? 'white' : '#2d3436',
                            fontWeight: 600,
                            cursor: 'pointer',
                          }}
                        >
                          {slot}
                        </button>
                      );
                    })}
                  </div>
                )}
              </div>
              <div style={{ marginBottom: '15px' }}>
                <label>Reason:</label>
                <select name="reason" value={editFormData.reason} onChange={handleEditFormChange} style={{ width: '100%', padding: '10px', border: '2px solid #e9ecef', borderRadius: '8px' }} required>
                  <option value="">Select reason</option>
                  {VISIT_REASONS.map((reason) => (
                    <option key={reason.value} value={reason.label}>{reason.label}</option>
                  ))}
                </select>
              </div>

              <div style={{ marginBottom: '20px' }}>
                <label>Ophthalmologist:</label>
                {!editFormData.reason ? (
                  <p style={{ margin: '8px 0 0', color: '#636e72', fontSize: '14px' }}>
                    Select a visit reason first to see matching ophthalmologists.
                  </p>
                ) : editLinkedOphthalmologists.length === 0 ? (
                  <p style={{ margin: '8px 0 0', color: deepSightRed, fontSize: '14px' }}>
                    No ophthalmologists are currently linked to this reason.
                  </p>
                ) : (
                  <select
                    name="ophthalmologistId"
                    value={editFormData.ophthalmologistId}
                    onChange={handleEditFormChange}
                    style={{ width: '100%', padding: '10px', border: '2px solid #e9ecef', borderRadius: '8px' }}
                    required
                  >
                    <option value="">Select ophthalmologist</option>
                    {editLinkedOphthalmologists.map((doc) => (
                      <option key={doc.id} value={doc.id}>
                        {doctorTitle(doc, 'Ophthalmologist')}
                        {doc.specialization ? ` — ${String(doc.specialization).replace(/_/g, ' ')}` : ''}
                      </option>
                    ))}
                  </select>
                )}
              </div>

              <div style={{ marginBottom: '15px' }}>
                <label>Status:</label>
                <div style={{ 
                  padding: '10px', 
                  backgroundColor: '#f8f9fa', 
                  borderRadius: '8px',
                  border: '1px solid #e9ecef',
                  color: '#6c757d'
                }}>
                  {getAppointmentStatusLabel({ status: editFormData.status || 'pending' })}
                  <small style={{ display: 'block', marginTop: '4px', fontSize: '11px' }}>
                    Status cannot be changed by patients. Only the ophthalmologist can update appointment status.
                  </small>
                </div>
              </div>
              
              <div style={{ display: 'flex', justifyContent: 'flex-end', gap: '10px' }}>
                <button type="button" onClick={closeEditModal} disabled={savingEdit} style={{ padding: '10px 20px', backgroundColor: '#6c757d', color: 'white', border: 'none', borderRadius: '8px', cursor: 'pointer' }}>Cancel</button>
                <button
                  type="submit"
                  disabled={!editCanSave}
                  style={{
                    padding: '10px 20px',
                    backgroundColor: editCanSave ? deepSightGreen : '#95a5a6',
                    color: 'white',
                    border: 'none',
                    borderRadius: '8px',
                    cursor: editCanSave ? 'pointer' : 'not-allowed',
                  }}
                >
                  {savingEdit ? 'Saving...' : 'Save Changes'}
                </button>
              </div>
            </form>
          </div>
        </div>
      )}

      {/* Recovery Modal */}
      {viewingRecoveryFor && (
        <div style={{ position: 'fixed', top: 0, left: 0, right: 0, bottom: 0, backgroundColor: 'rgba(0,0,0,0.5)', display: 'flex', alignItems: 'center', justifyContent: 'center', zIndex: 1000, padding: '20px' }}>
          <div style={{ backgroundColor: 'white', padding: '2rem', borderRadius: '15px', maxWidth: '800px', width: '90%', maxHeight: '90vh', overflowY: 'auto' }}>
            <div style={{ display: 'flex', justifyContent: 'space-between', marginBottom: '20px', borderBottom: '1px solid #e9ecef', paddingBottom: '15px' }}>
              <h2>Recovery Tracking – {getPatientName(viewingRecoveryFor)}</h2>
              <button onClick={() => setViewingRecoveryFor(null)} style={{ background: 'none', border: 'none', fontSize: '24px', cursor: 'pointer' }}>×</button>
            </div>
            <PostTreatmentTracker
              appointmentId={viewingRecoveryFor.id}
              ophthalmologistId={viewingRecoveryFor.ophthalmologist_id}
              visitDay={getAppointmentDateKey(viewingRecoveryFor.scheduled_date)}
            />
          </div>
        </div>
      )}
    </div>
  );
};

export default AppointmentInfo;
