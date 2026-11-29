import React, { useState, useEffect, useMemo } from 'react';
import { useNavigate } from 'react-router-dom';
import { supabase } from '../../supabase/client';
import { useAuth } from '../../contexts/AuthProvider';
import { FaArrowLeft, FaCalendarPlus, FaUserMd, FaTimesCircle, FaCheckCircle } from 'react-icons/fa';
import { isActiveBeneficiary, beneficiaryDisplayName } from '../../utils/beneficiaries';
import { useToast } from '../common/ToastContainer';
import { buildPatientDisplayName } from '../../utils/formatDisplayName';
import { VISIT_REASONS } from '../../utils/visitReasons';
import { FIXED_SLOTS, getAppointmentDateKey, isSlotTaken, normalizeSlot, toScheduledDateIso } from '../../utils/appointmentTime';
import { isCancelledStatus } from '../../utils/statusLabels';
import { doctorTitle } from '../../utils/personNames';
import { getFriendlyErrorMessage } from '../../utils/friendlyMessages';
import {
  endOfSlot,
  fetchBookedSlots,
  fetchBookableOphthalmologists,
  formatAppointmentDate,
  getAppointmentDateError,
  insertAppointment,
  isSlotTakenError,
  isSundayKey,
  isValidDateParts,
  openSlotsForDay,
} from './patientData';

const formatCurrency = (amount) =>
  new Intl.NumberFormat('en-ZA', { style: 'currency', currency: 'ZAR' }).format(amount || 0);

const digitsOnly = (value, maxLen) => value.replace(/\D/g, '').slice(0, maxLen);

const pad2 = (value) => {
  if (!value) return '';
  return value.length === 1 ? `0${value}` : value;
};

const SLOT_CHECK_FAILED =
  'We could not check which times are free right now. Please try again in a moment.';
const SLOT_TAKEN = 'That slot was just booked by someone else. Please choose another time.';

const fieldHintStyle = {
  fontSize: '0.7rem',
  color: '#f44336',
  marginTop: '0.25rem',
  display: 'flex',
  alignItems: 'center',
  gap: '0.25rem',
};

const FieldError = ({ error }) => {
  if (!error) return null;
  return (
    <div style={fieldHintStyle}>
      <FaTimesCircle size={12} /> {error}
    </div>
  );
};

export default function BookAppointment() {
  const { currentUser, profile } = useAuth();
  const navigate = useNavigate();
  const { addToast } = useToast();

  const [ophthalmologists, setOphthalmologists] = useState([]);
  const [loadingOphthalmologists, setLoadingOphthalmologists] = useState(true);
  const [beneficiaries, setBeneficiaries] = useState([]);
  const [loadingBeneficiaries, setLoadingBeneficiaries] = useState(true);
  const [submitting, setSubmitting] = useState(false);
  const [fieldErrors, setFieldErrors] = useState({});
  const [bookedTimes, setBookedTimes] = useState([]);
  const [loadingSlots, setLoadingSlots] = useState(false);
  const [slotCheckFailed, setSlotCheckFailed] = useState(false);
  const [bookingSuccess, setBookingSuccess] = useState(null);

  const [bookingFor, setBookingFor] = useState('self'); // 'self' | 'beneficiary'
  const [beneficiaryId, setBeneficiaryId] = useState('');
  const [reason, setReason] = useState('');
  const [customReason, setCustomReason] = useState('');
  const [ophthalmologistId, setOphthalmologistId] = useState('');
  const [year, setYear] = useState('');
  const [month, setMonth] = useState('');
  const [day, setDay] = useState('');
  const [time, setTime] = useState('');

  const deepSightBlue = '#2c7da0';
  const deepSightBlueDark = '#1d5d7e';
  const deepSightBlueLight = '#e8f4f8';
  const deepSightRed = '#e74c3c';

  const selectedReason = VISIT_REASONS.find((r) => r.value === reason);
  const servicePrice = selectedReason?.price || 0;
  const totalPrice = servicePrice;

  const linkedOphthalmologists = useMemo(() => {
    if (!reason) return [];
    if (!selectedReason?.specializations) return ophthalmologists;
    return ophthalmologists.filter((doc) =>
      selectedReason.specializations.includes(doc.specialization)
    );
  }, [reason, selectedReason, ophthalmologists]);

  const dateErrorLive = getAppointmentDateError(year, month, day, { requireComplete: false });
  const dateIsBookable = isValidDateParts(year, month, day) && !dateErrorLive;
  const composedDate = dateIsBookable ? `${year}-${month}-${day}` : '';
  const isSundaySelected = dateIsBookable && isSundayKey(composedDate);

  useEffect(() => {
    let active = true;
    const loadOphthalmologists = async () => {
      setLoadingOphthalmologists(true);
      const { data, error: fetchError } = await fetchBookableOphthalmologists();
      if (!active) return;
      if (fetchError) {
        console.error('Error fetching ophthalmologists:', fetchError);
        addToast('Could not load ophthalmologists. Please try again.', 'error');
      }
      setOphthalmologists(data);
      setLoadingOphthalmologists(false);
    };
    loadOphthalmologists();
    return () => {
      active = false;
    };
  }, [addToast]);

  useEffect(() => {
    const fetchBeneficiaries = async () => {
      if (!currentUser) return;
      setLoadingBeneficiaries(true);
      try {
        const { data, error: fetchError } = await supabase
          .from('beneficiaries')
          .select('*')
          .eq('uid', currentUser.id)
          .order('full_name', { ascending: true });
        if (fetchError) throw fetchError;
        setBeneficiaries((data || []).filter(isActiveBeneficiary));
      } catch (err) {
        console.error('Error fetching beneficiaries:', err);
        setBeneficiaries([]);
      } finally {
        setLoadingBeneficiaries(false);
      }
    };
    fetchBeneficiaries();
  }, [currentUser]);

  // Reset ophthalmologist/time when reason changes
  useEffect(() => {
    setOphthalmologistId('');
    setTime('');
    setBookedTimes([]);
  }, [reason]);

  // Reset time when ophthalmologist or date changes
  useEffect(() => {
    setTime('');
  }, [ophthalmologistId, composedDate]);

  // Clear beneficiary selection when switching to self
  useEffect(() => {
    if (bookingFor === 'self') setBeneficiaryId('');
  }, [bookingFor]);

  // Load booked slots for selected ophthalmologist + date (all patients; pending + accepted)
  useEffect(() => {
    let active = true;
    const loadBookedSlots = async () => {
      setSlotCheckFailed(false);
      if (!ophthalmologistId || !composedDate) {
        setBookedTimes([]);
        return;
      }

      setLoadingSlots(true);
      const { times, error: fetchError } = await fetchBookedSlots(ophthalmologistId, composedDate);
      if (!active) return;
      if (fetchError) {
        console.error('Error fetching booked slots:', fetchError);
        setBookedTimes([]);
        setSlotCheckFailed(true);
        addToast(SLOT_CHECK_FAILED, 'error');
      } else {
        setBookedTimes(times);
      }
      setLoadingSlots(false);
    };

    loadBookedSlots();
    return () => {
      active = false;
    };
  }, [ophthalmologistId, composedDate, addToast]);

  const availableSlots = useMemo(() => {
    if (!composedDate || slotCheckFailed) return [];
    return openSlotsForDay(composedDate, FIXED_SLOTS, bookedTimes);
  }, [composedDate, bookedTimes, slotCheckFailed]);

  const handleBook = async (e) => {
    e.preventDefault();
    setFieldErrors({});

    const fail = (message, field) => {
      addToast(message, 'error');
      if (field) setFieldErrors({ [field]: message });
    };

    if (bookingFor === 'beneficiary' && !beneficiaryId) {
      fail('Please select a beneficiary for this appointment.', 'beneficiary');
      return;
    }

    if (!reason) {
      fail('Please choose a reason for your visit.', 'reason');
      return;
    }
    
    const finalReason =
      reason === 'other'
        ? customReason.trim() || 'General Consultation'
        : selectedReason?.label || reason;

    if (!ophthalmologistId) {
      fail('Please choose an ophthalmologist linked to your visit reason.', 'ophthalmologist');
      return;
    }

    const dateError = getAppointmentDateError(year, month, day);
    if (dateError) {
      fail(dateError, 'date');
      return;
    }

    if (!time) {
      fail('Please select an available time slot.', 'time');
      return;
    }

    if (isSundayKey(composedDate)) {
      fail('Appointments are not available on Sundays.', 'time');
      return;
    }

    if (!openSlotsForDay(composedDate, FIXED_SLOTS, []).includes(time)) {
      fail('Please choose a future date and time.', 'time');
      return;
    }

    const scheduledDateIso = toScheduledDateIso(composedDate, time);
    if (!scheduledDateIso) {
      fail('Please choose a valid date and time.', 'time');
      return;
    }

    const selectedBeneficiary =
      bookingFor === 'beneficiary'
        ? beneficiaries.find((b) => String(b.id) === String(beneficiaryId))
        : null;

    if (bookingFor === 'beneficiary' && !selectedBeneficiary) {
      fail('Selected beneficiary could not be found. Please try again.', 'beneficiary');
      return;
    }

    setSubmitting(true);
    try {
      let selfDisplayName =
        buildPatientDisplayName(profile) || profile?.display_name || currentUser?.email?.split('@')[0] || 'Patient';
      if (bookingFor !== 'beneficiary') {
        const { data: patientRow } = await supabase
          .from('patients')
          .select('title, initials, last_name')
          .eq('id', currentUser.id)
          .maybeSingle();
        if (patientRow) {
          selfDisplayName = buildPatientDisplayName(patientRow) || selfDisplayName;
        }
      }

      const patientName =
        bookingFor === 'beneficiary'
          ? beneficiaryDisplayName(selectedBeneficiary)
          : selfDisplayName;

      const { times: takenNow, error: checkError } = await fetchBookedSlots(ophthalmologistId, composedDate);
      if (checkError) {
        console.error('Slot availability check failed:', checkError);
        fail(SLOT_CHECK_FAILED, 'time');
        return;
      }
      if (isSlotTaken(time, takenNow)) {
        fail(SLOT_TAKEN, 'time');
        setBookedTimes([...new Set([...takenNow, time])]);
        setTime('');
        return;
      }

      const { data: myActive, error: mineError } = await supabase
        .from('appointments')
        .select('id, status, scheduled_date, time, beneficiary_id')
        .eq('patient_id', currentUser.id)
        .eq('time', time)
        .gte('scheduled_date', `${composedDate}T00:00:00`)
        .lte('scheduled_date', `${composedDate}T23:59:59.999`);
      if (!mineError) {
        const targetBeneficiary = bookingFor === 'beneficiary' ? String(selectedBeneficiary.id) : '';
        const clash = (myActive || []).some(
          (appt) =>
            !isCancelledStatus(appt.status) &&
            String(appt.status || '').toLowerCase() !== 'completed' &&
            getAppointmentDateKey(appt.scheduled_date) === composedDate &&
            normalizeSlot(appt.time) === time &&
            String(appt.beneficiary_id || '') === targetBeneficiary
        );
        if (clash) {
          fail(
            bookingFor === 'beneficiary'
              ? `${patientName} already has an appointment at this time. Please choose another time.`
              : 'You already have an appointment at this time. Please choose another time.',
            'time'
          );
          return;
        }
      }

      const nowIso = new Date().toISOString();
      const appointmentPayload = {
        patient_id: currentUser.id,
        uid: currentUser.id,
        ophthalmologist_id: ophthalmologistId,
        scheduled_date: scheduledDateIso,
        time,
        end_time: endOfSlot(time),
        actual_duration: 60,
        reason: finalReason,
        status: 'pending',
        patient_name: patientName,
        estimated_cost: totalPrice,
        created_at: nowIso,
        updated_at: nowIso,
      };

      if (bookingFor === 'beneficiary') {
        appointmentPayload.beneficiary_id = selectedBeneficiary.id;
      }

      const { error: insertError } = await insertAppointment(appointmentPayload);

      if (insertError) {
        console.error('Appointment insert error:', insertError);
        if (isSlotTakenError(insertError)) {
          fail(SLOT_TAKEN, 'time');
          setBookedTimes((prev) => [...new Set([...prev, time])]);
          setTime('');
          return;
        }
        fail(getFriendlyErrorMessage(insertError, 'We could not book your appointment. Please try again.'));
        return;
      }

      const chosenDoctor = ophthalmologists.find((doc) => String(doc.id) === String(ophthalmologistId));
      setBookingSuccess({
        forName: patientName,
        reason: finalReason,
        doctor: doctorTitle(chosenDoctor, 'Ophthalmologist'),
        date: composedDate,
        time,
        endTime: endOfSlot(time),
      });
      addToast(
        `Appointment requested for ${composedDate} at ${time}–${endOfSlot(time)}.`,
        'success'
      );
    } catch (err) {
      console.error('Error booking appointment:', err);
      addToast(getFriendlyErrorMessage(err, 'We could not book your appointment. Please try again.'), 'error');
    } finally {
      setSubmitting(false);
    }
  };

  const startNewBooking = () => {
    setBookingSuccess(null);
    setBookingFor('self');
    setBeneficiaryId('');
    setReason('');
    setCustomReason('');
    setOphthalmologistId('');
    setYear('');
    setMonth('');
    setDay('');
    setTime('');
    setBookedTimes([]);
    setFieldErrors({});
  };

  const inputStyle = {
    width: '100%',
    padding: '12px 14px',
    border: '2px solid #e9ecef',
    borderRadius: '10px',
    fontSize: '15px',
    boxSizing: 'border-box',
    outline: 'none',
  };

  const labelStyle = {
    display: 'block',
    marginBottom: '6px',
    fontWeight: 600,
    fontSize: '14px',
    color: '#2d3436',
  };

  const dateFieldError = fieldErrors.date || dateErrorLive;
  const dateInputStyle = {
    ...inputStyle,
    borderColor: dateFieldError ? '#f44336' : '#e9ecef',
  };

  const updateDateField = (part, raw, maxLen) => {
    const nextPart = digitsOnly(raw, maxLen);
    const nextYear = part === 'year' ? nextPart : year;
    const nextMonth = part === 'month' ? nextPart : month;
    const nextDay = part === 'day' ? nextPart : day;
    if (part === 'year') setYear(nextPart);
    else if (part === 'month') setMonth(nextPart);
    else setDay(nextPart);
    setTime('');
    setFieldErrors((prev) => ({
      ...prev,
      date: getAppointmentDateError(nextYear, nextMonth, nextDay, { requireComplete: false }),
      time: '',
    }));
  };
    
    return (
    <div style={{ minHeight: '100vh', background: `linear-gradient(135deg, ${deepSightBlueLight} 0%, #e9ecef 100%)`, padding: '24px' }}>
      <div style={{ maxWidth: '640px', margin: '0 auto' }}>
          <button
          type="button"
          onClick={() => navigate('/patient-dashboard')}
            style={{
            background: 'transparent',
              border: 'none',
            color: deepSightBlueDark,
              cursor: 'pointer',
            fontWeight: 600,
              display: 'flex',
              alignItems: 'center',
            gap: '8px',
            marginBottom: '16px',
            padding: 0,
            }}
          >
          <FaArrowLeft /> Back to Dashboard
          </button>

        <div style={{ background: 'white', borderRadius: '20px', boxShadow: '0 16px 40px rgba(44,125,160,0.12)', overflow: 'hidden' }}>
          <div style={{ background: `linear-gradient(135deg, ${deepSightBlue} 0%, ${deepSightBlueDark} 100%)`, color: 'white', padding: '28px', textAlign: 'center' }}>
            <FaCalendarPlus size={36} style={{ marginBottom: '10px' }} />
            <h1 style={{ margin: '0 0 6px 0', fontSize: '1.75rem' }}>
              {bookingSuccess ? 'Appointment requested' : 'Book Appointment'}
            </h1>
          </div>

          {bookingSuccess ? (
            <div style={{ padding: '28px', textAlign: 'center' }}>
              <div
                style={{
                  width: '64px',
                  height: '64px',
                  borderRadius: '50%',
                  background: '#e8f6ee',
                  color: '#1e7e34',
                  display: 'inline-flex',
                  alignItems: 'center',
                  justifyContent: 'center',
                  marginBottom: '16px',
                }}
              >
                <FaCheckCircle size={32} />
              </div>
              <h2 style={{ margin: '0 0 8px 0', color: '#1d5d7e', fontSize: '1.25rem' }}>
                Request submitted
              </h2>
              <p style={{ margin: '0 0 20px 0', color: '#636e72', fontSize: '15px', lineHeight: 1.5 }}>
                Your appointment is pending confirmation by your ophthalmologist.
              </p>
              <div
                style={{
                  textAlign: 'left',
                  background: deepSightBlueLight,
                  border: `1px solid ${deepSightBlue}33`,
                  borderRadius: '12px',
                  padding: '16px',
                  marginBottom: '22px',
                  fontSize: '14px',
                  color: '#2d3436',
                }}
              >
                <div style={{ marginBottom: '8px' }}>
                  <strong>For:</strong> {bookingSuccess.forName}
                </div>
                <div style={{ marginBottom: '8px' }}>
                  <strong>Reason:</strong> {bookingSuccess.reason}
                </div>
                <div style={{ marginBottom: '8px' }}>
                  <strong>Ophthalmologist:</strong> {bookingSuccess.doctor}
                </div>
                <div style={{ marginBottom: '8px' }}>
                  <strong>Date:</strong> {formatAppointmentDate({ scheduled_date: bookingSuccess.date })}
                </div>
                <div>
                  <strong>Time:</strong> {bookingSuccess.time} – {bookingSuccess.endTime}
                </div>
              </div>
              <button
                type="button"
                onClick={() => navigate('/patient/appointments')}
                style={{
                  width: '100%',
                  padding: '14px',
                  border: 'none',
                  borderRadius: '12px',
                  backgroundColor: deepSightBlue,
                  color: 'white',
                  fontWeight: 700,
                  fontSize: '16px',
                  cursor: 'pointer',
                  marginBottom: '10px',
                }}
              >
                View my appointments
              </button>
              <button
                type="button"
                onClick={startNewBooking}
                style={{
                  width: '100%',
                  padding: '12px',
                  border: `2px solid ${deepSightBlue}`,
                  borderRadius: '12px',
                  backgroundColor: 'transparent',
                  color: deepSightBlueDark,
                  fontWeight: 700,
                  fontSize: '15px',
                  cursor: 'pointer',
                }}
              >
                Book another appointment
              </button>
            </div>
          ) : (
          <form onSubmit={handleBook} style={{ padding: '28px' }}>
            <div style={{ marginBottom: '18px' }}>
              <label style={labelStyle}>Booking for *</label>
              <div style={{ display: 'grid', gridTemplateColumns: '1fr 1fr', gap: '10px' }}>
          <button
                  type="button"
                  onClick={() => setBookingFor('self')}
            style={{
                    padding: '12px',
                    borderRadius: '10px',
                    border: bookingFor === 'self' ? `2px solid ${deepSightBlue}` : '2px solid #e9ecef',
                    background: bookingFor === 'self' ? deepSightBlueLight : 'white',
                    color: deepSightBlueDark,
                    fontWeight: 600,
              cursor: 'pointer',
            }}
          >
                  Myself
          </button>
            <button
                  type="button"
                  onClick={() => setBookingFor('beneficiary')}
                  style={{
                    padding: '12px',
                    borderRadius: '10px',
                    border: bookingFor === 'beneficiary' ? `2px solid ${deepSightBlue}` : '2px solid #e9ecef',
                    background: bookingFor === 'beneficiary' ? deepSightBlueLight : 'white',
                    color: deepSightBlueDark,
                    fontWeight: 600,
                    cursor: 'pointer',
                  }}
                >
                  Beneficiary
            </button>
          </div>
        </div>

            {bookingFor === 'beneficiary' && (
              <div style={{ marginBottom: '18px' }}>
                <label style={labelStyle}>Select beneficiary *</label>
                {loadingBeneficiaries ? (
                  <p style={{ margin: 0, color: '#636e72', fontSize: '14px' }}>Loading beneficiaries...</p>
                ) : beneficiaries.length === 0 ? (
                  <div style={{ backgroundColor: '#fff8e6', color: '#856404', padding: '12px 14px', borderRadius: '10px', fontSize: '14px' }}>
                    You have no beneficiaries yet. Add one under My Profile, or book for yourself.
            </div>
          ) : (
                  <select
                    value={beneficiaryId}
                    onChange={(e) => {
                      setBeneficiaryId(e.target.value);
                      setFieldErrors((prev) => ({ ...prev, beneficiary: '' }));
                    }}
                    style={{
                      ...inputStyle,
                      borderColor: fieldErrors.beneficiary ? '#f44336' : '#e9ecef',
                    }}
                    required
                  >
                    <option value="">Select a beneficiary</option>
                    {beneficiaries.map((b) => (
                      <option key={b.id} value={b.id}>
                        {beneficiaryDisplayName(b)}
                        {b.relation ? ` (${b.relation})` : ''}
                      </option>
                    ))}
                  </select>
                )}
                <FieldError error={fieldErrors.beneficiary} />
              </div>
            )}
            
            <div style={{ marginBottom: '18px' }}>
              <label style={labelStyle}>Reason for visit *</label>
              <select
                value={reason}
                onChange={(e) => {
                  setReason(e.target.value);
                  setFieldErrors((prev) => ({ ...prev, reason: '', ophthalmologist: '', time: '' }));
                }}
                style={{
                  ...inputStyle,
                  borderColor: fieldErrors.reason ? '#f44336' : '#e9ecef',
                }}
                required
              >
                <option value="">Select a reason</option>
                {VISIT_REASONS.map((r) => (
                  <option key={r.value} value={r.value}>
                    {r.label} — {formatCurrency(r.price)}
                  </option>
                ))}
              </select>
              <FieldError error={fieldErrors.reason} />
            </div>
            
            {reason === 'other' && (
              <div style={{ marginBottom: '18px' }}>
                <label style={labelStyle}>Please specify</label>
                <input
                  type="text"
                  value={customReason}
                  onChange={(e) => setCustomReason(e.target.value)}
                  placeholder="Describe your concern"
                  style={inputStyle}
                />
              </div>
            )}
            
            {reason && (
              <div
                style={{
                  marginBottom: '18px',
                  padding: '16px',
                  borderRadius: '12px',
                  background: deepSightBlueLight,
                  border: `1px solid ${deepSightBlue}33`,
                }}
              >
                <div style={{ fontWeight: 700, marginBottom: '10px', color: deepSightBlueDark }}>
                  Price summary
            </div>
                <div style={{ display: 'flex', justifyContent: 'space-between', marginBottom: '8px', fontSize: '14px' }}>
                  <span>{selectedReason?.label || 'Service'}</span>
                  <span style={{ fontWeight: 600 }}>{formatCurrency(servicePrice)}</span>
            </div>
                <div style={{ display: 'flex', justifyContent: 'space-between', marginBottom: '8px', fontSize: '14px', color: '#636e72' }}>
                  <span>Duration</span>
                  <span>1 hour</span>
          </div>
                {time && (
                  <div style={{ display: 'flex', justifyContent: 'space-between', marginBottom: '8px', fontSize: '14px', color: '#636e72' }}>
                    <span>Selected slot</span>
                    <span>{time} – {endOfSlot(time)}</span>
        </div>
      )}
                <div
                  style={{
                    display: 'flex',
                    justifyContent: 'space-between',
                    paddingTop: '10px',
                    borderTop: `1px solid ${deepSightBlue}44`,
                    fontSize: '16px',
                    fontWeight: 700,
                    color: deepSightBlueDark,
                  }}
                >
                  <span>Total</span>
                  <span>{formatCurrency(totalPrice)}</span>
              </div>
                </div>
              )}
              
            <div style={{ marginBottom: '18px' }}>
              <label style={labelStyle}>Ophthalmologist *</label>
              {!reason ? (
                <p style={{ margin: 0, color: '#636e72', fontSize: '14px' }}>Select a visit reason first to see matching ophthalmologists.</p>
              ) : loadingOphthalmologists ? (
                <p style={{ margin: 0, color: '#636e72', fontSize: '14px' }}>Loading ophthalmologists...</p>
              ) : linkedOphthalmologists.length === 0 ? (
                <p style={{ margin: 0, color: deepSightRed, fontSize: '14px' }}>No ophthalmologists are currently linked to this reason.</p>
              ) : (
                <select
                  value={ophthalmologistId}
                  onChange={(e) => {
                    setOphthalmologistId(e.target.value);
                    setFieldErrors((prev) => ({ ...prev, ophthalmologist: '', time: '' }));
                  }}
                  style={{
                    ...inputStyle,
                    borderColor: fieldErrors.ophthalmologist ? '#f44336' : '#e9ecef',
                  }}
                  required
                >
                  <option value="">Select an ophthalmologist</option>
                  {linkedOphthalmologists.map((doc) => (
                    <option key={doc.id} value={doc.id}>
                      {doctorTitle(doc, 'Ophthalmologist')}
                      {doc.specialization ? ` — ${String(doc.specialization).replace(/_/g, ' ')}` : ''}
                    </option>
                  ))}
                </select>
              )}
              <FieldError error={fieldErrors.ophthalmologist} />
              {reason && linkedOphthalmologists.length > 0 && (
                <div style={{ marginTop: '10px', display: 'flex', flexWrap: 'wrap', gap: '8px' }}>
                  {linkedOphthalmologists.slice(0, 4).map((doc) => (
                    <span
                      key={doc.id}
                      style={{
                        display: 'inline-flex',
                        alignItems: 'center',
                        gap: '6px',
                        background: deepSightBlueLight,
                        color: deepSightBlueDark,
                        padding: '6px 10px',
                        borderRadius: '999px',
                        fontSize: '12px',
                      }}
                    >
                      <FaUserMd /> {doctorTitle(doc, 'Ophthalmologist')}
                    </span>
                  ))}
                </div>
              )}
              </div>

            <div style={{ marginBottom: '18px' }}>
              <label style={labelStyle}>Date * (YYYY / MM / DD)</label>
              <div style={{ display: 'grid', gridTemplateColumns: '1.4fr 0.8fr 0.8fr', gap: '10px' }}>
                <div>
                  <input
                    type="text"
                    inputMode="numeric"
                    placeholder="YYYY"
                    value={year}
                    maxLength={4}
                    onChange={(e) => updateDateField('year', e.target.value, 4)}
                    style={dateInputStyle}
                    aria-label="Year (4 digits)"
                  />
                </div>
                <div>
                  <input
                    type="text"
                    inputMode="numeric"
                    placeholder="MM"
                    value={month}
                    maxLength={2}
                    onChange={(e) => updateDateField('month', e.target.value, 2)}
                    onBlur={() => setMonth((m) => (m ? pad2(m) : m))}
                    style={dateInputStyle}
                    aria-label="Month (2 digits)"
                  />
                </div>
                <div>
                  <input
                    type="text"
                    inputMode="numeric"
                    placeholder="DD"
                    value={day}
                    maxLength={2}
                    onChange={(e) => updateDateField('day', e.target.value, 2)}
                    onBlur={() => setDay((d) => (d ? pad2(d) : d))}
                    style={dateInputStyle}
                    aria-label="Day (2 digits)"
                  />
                </div>
              </div>
              <FieldError error={dateFieldError} />
            </div>

            <div style={{ marginBottom: '24px' }}>
              <label style={labelStyle}>Available time slots</label>
              {!dateIsBookable ? (
                <p style={{ margin: 0, color: '#636e72', fontSize: '14px' }}>Select a valid date to see open slots.</p>
              ) : !ophthalmologistId ? (
                <p style={{ margin: 0, color: '#636e72', fontSize: '14px' }}>Select an ophthalmologist first to see open slots.</p>
              ) : loadingSlots ? (
                <p style={{ margin: 0, color: '#636e72', fontSize: '14px' }}>Checking availability...</p>
              ) : isSundaySelected ? (
                <p style={{ margin: 0, color: deepSightRed, fontSize: '14px' }}>
                  Closed on Sunday
                </p>
              ) : slotCheckFailed ? (
                <p style={{ margin: 0, color: deepSightRed, fontSize: '14px' }}>
                  {SLOT_CHECK_FAILED}
                </p>
              ) : availableSlots.length === 0 ? (
                <p style={{ margin: 0, color: deepSightRed, fontSize: '14px' }}>
                  No open slots for this day. Try another date.
                </p>
              ) : (
                <div style={{ display: 'grid', gridTemplateColumns: 'repeat(auto-fill, minmax(90px, 1fr))', gap: '10px' }}>
                  {availableSlots.map((slot) => {
                    const selected = time === slot;
                    return (
                <button
                        key={slot}
                  type="button"
                        onClick={() => {
                          setTime(slot);
                          setFieldErrors((prev) => ({ ...prev, time: '' }));
                        }}
                        style={{
                          padding: '12px 8px',
                          borderRadius: '10px',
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
              {dateIsBookable && <FieldError error={fieldErrors.time} />}
            </div>

                <button
                  type="submit"
              disabled={
                submitting ||
                !reason ||
                !ophthalmologistId ||
                !time ||
                (bookingFor === 'beneficiary' && (!beneficiaryId || beneficiaries.length === 0))
              }
              style={{
                width: '100%',
                padding: '14px',
                border: 'none',
                borderRadius: '12px',
                backgroundColor: deepSightBlue,
                color: 'white',
                fontWeight: 700,
                fontSize: '16px',
                cursor: submitting ? 'not-allowed' : 'pointer',
                opacity:
                  submitting ||
                  !reason ||
                  !ophthalmologistId ||
                  !time ||
                  (bookingFor === 'beneficiary' && (!beneficiaryId || beneficiaries.length === 0))
                    ? 0.65
                    : 1,
              }}
            >
              {submitting ? 'Booking...' : 'Request Appointment'}
                </button>
            </form>
          )}
          </div>
        </div>
    </div>
  );
}
