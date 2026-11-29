import React, { useState, useEffect, useCallback, useRef } from 'react';
import { useAuth } from '../../contexts/AuthProvider';
import { supabase } from '../../supabase/client';
import { useNavigate } from 'react-router-dom';
import { FaEye, FaStar, FaArrowLeft, FaCheckCircle, FaExclamationTriangle, FaUserSecret } from 'react-icons/fa';
import ConfirmDialog from '../common/ConfirmDialog';
import { normalizeSlot } from '../../utils/appointmentTime';
import { beneficiaryDisplayName } from '../../utils/beneficiaries';
import { doctorTitle } from '../../utils/personNames';
import { getFriendlyErrorMessage } from '../../utils/friendlyMessages';
import { buildPatientDisplayName, formatDisplayName } from '../../utils/formatDisplayName';
import { useToast } from '../common/ToastContainer';
import { fetchOphthalmologists, fetchOwnBeneficiaries, formatAppointmentDate, mapById } from './patientData';

const doctorDisplayName = (doc) => doctorTitle(doc, 'Your ophthalmologist');

function isSelectablePastAppointment(appt) {
  return String(appt.status || '').toLowerCase() === 'completed';
}

function formatAppointmentOption(appt, doctors, beneficiariesById = {}) {
  const dateLabel = formatAppointmentDate(appt);
  const timeLabel = normalizeSlot(appt.time);
  const doctor = doctorDisplayName(doctors[String(appt.ophthalmologist_id)]);
  const reason = String(appt.reason || '').split(' (Est.')[0].trim();
  const extra = reason ? ` · ${reason}` : '';
  const beneficiary = appt.beneficiary_id && beneficiariesById[String(appt.beneficiary_id)];
  const who = beneficiary
    ? beneficiaryDisplayName(beneficiary)
    : 'You';
  return `${who} · ${dateLabel}${timeLabel ? ` ${timeLabel}` : ''} · ${doctor}${extra}`;
}

const FEEDBACK_COLUMNS = 'id, rating, feedback_type, comments, status, admin_reply, created_at, is_anonymous';

export default function PatientFeedback() {
  const { currentUser, profile } = useAuth();
  const { addToast } = useToast();
  const [formData, setFormData] = useState({
    rating: 0,
    feedbackType: 'general',
    comments: '',
    anonymous: false,
    appointmentId: '',
    ophthalmologistId: '',
  });
  const [ratingTouched, setRatingTouched] = useState(false);
  const [isSubmitting, setIsSubmitting] = useState(false);
  const [success, setSuccess] = useState(false);
  const [error, setError] = useState('');
  const [pastAppointments, setPastAppointments] = useState([]);
  const [ophthalmologists, setOphthalmologists] = useState([]);
  const [doctorsById, setDoctorsById] = useState({});
  const [listsLoading, setListsLoading] = useState(true);
  const [confirmOpen, setConfirmOpen] = useState(false);
  const [myFeedback, setMyFeedback] = useState([]);
  const [patientRow, setPatientRow] = useState(null);
  const [beneficiariesById, setBeneficiariesById] = useState({});
  const repliesRef = useRef({});
  const navigate = useNavigate();

  useEffect(() => {
    repliesRef.current = Object.fromEntries(myFeedback.map((item) => [item.id, item.admin_reply || '']));
  }, [myFeedback]);

  // DeepSight Colors
  const deepSightBlue = '#2c7da0';
  const deepSightBlueDark = '#1d5d7e';
  const deepSightBlueLight = '#e8f4f8';
  const deepSightGreen = '#27ae60';
  const deepSightOrange = '#f39c12';
  const deepSightRed = '#e74c3c';

  const loadMyFeedback = useCallback(async () => {
    if (!currentUser) return;
    let result = await supabase
      .from('feedback')
      .select(FEEDBACK_COLUMNS)
      .eq('patient_id', currentUser.id)
      .order('created_at', { ascending: false });
    if (result.error && /is_anonymous/i.test(result.error.message || '')) {
      result = await supabase
        .from('feedback')
        .select(FEEDBACK_COLUMNS.replace(', is_anonymous', ''))
        .eq('patient_id', currentUser.id)
        .order('created_at', { ascending: false });
    }
    if (result.error) {
      console.error('Error loading your feedback:', result.error);
      return;
    }
    setMyFeedback(result.data || []);
  }, [currentUser]);

  useEffect(() => {
    if (!currentUser) return;

    const loadLists = async () => {
      setListsLoading(true);
      try {
        const [{ data: apptRows, error: apptError }, { data: patientData }, beneficiaries] = await Promise.all([
          supabase
            .from('appointments')
            .select('id, scheduled_date, time, status, ophthalmologist_id, reason, beneficiary_id, patient_id, uid')
            .or(`patient_id.eq.${currentUser.id},uid.eq.${currentUser.id}`)
            .order('scheduled_date', { ascending: false }),
          supabase
            .from('patients')
            .select('title, initials, last_name')
            .eq('id', currentUser.id)
            .maybeSingle(),
          fetchOwnBeneficiaries(currentUser.id),
          loadMyFeedback(),
        ]);
        if (apptError) throw apptError;

        const past = (apptRows || []).filter(isSelectablePastAppointment);
        const seenIds = [...new Set(past.map((a) => a.ophthalmologist_id).filter(Boolean))];
        const { data: doctors, error: doctorError } = await fetchOphthalmologists(seenIds);
        if (doctorError) console.error('Error loading ophthalmologists:', doctorError);

        setPatientRow(patientData || null);
        setBeneficiariesById(beneficiaries || {});
        setOphthalmologists(doctors);
        setDoctorsById(mapById(doctors));
        setPastAppointments(past);
      } catch (err) {
        console.error('Error loading feedback lists:', err);
        setOphthalmologists([]);
        setPastAppointments([]);
      } finally {
        setListsLoading(false);
      }
    };

    loadLists();
  }, [currentUser, loadMyFeedback]);

  useEffect(() => {
    if (!currentUser?.id) return undefined;
    const channel = supabase
      .channel(`patient_feedback_${currentUser.id}_${Math.random().toString(36).slice(2, 8)}`)
      .on(
        'postgres_changes',
        { event: 'UPDATE', schema: 'public', table: 'feedback', filter: `patient_id=eq.${currentUser.id}` },
        (payload) => {
          const known = repliesRef.current[payload.new?.id];
          const before = String(known ?? payload.old?.admin_reply ?? '').trim();
          const after = String(payload.new?.admin_reply || '').trim();
          if (after && after !== before) {
            addToast('The clinic replied to your feedback.', 'info');
          }
          loadMyFeedback();
        }
      )
      .subscribe();
    return () => {
      supabase.removeChannel(channel);
    };
  }, [currentUser?.id, addToast, loadMyFeedback]);

  const handleChange = (e) => {
    const { name, value, type, checked } = e.target;
    setSuccess(false);
    setFormData((prev) => {
      const next = {
        ...prev,
        [name]: type === 'checkbox' ? checked : value,
      };
      if (name === 'feedbackType') {
        next.appointmentId = '';
        next.ophthalmologistId = '';
      }
      return next;
    });
  };

  const typeLabels = {
    general: 'General Feedback',
    appointment: 'About an Appointment',
    service: 'About a Service',
    staff: 'About Staff',
    suggestion: 'Suggestion',
    facility: 'About Facility',
  };

  const handleSubmit = (e) => {
    e.preventDefault();
    setError('');
    setRatingTouched(true);

    if (!formData.rating || formData.rating < 1) {
      setError('Please tap a star to rate your experience before submitting.');
      return;
    }

    if (formData.feedbackType === 'appointment' && pastAppointments.length === 0) {
      setError('You don’t have a past appointment to rate yet. Choose another type, or book a visit first.');
      return;
    }

    if (formData.feedbackType === 'appointment' && !formData.appointmentId) {
      setError('Please select the appointment this feedback is about.');
      return;
    }

    if (formData.feedbackType === 'staff' && ophthalmologists.length === 0) {
      setError('You haven’t seen an ophthalmologist yet, so staff feedback isn’t available. Choose General or About Facility instead.');
      return;
    }

    if (formData.feedbackType === 'staff' && !formData.ophthalmologistId) {
      setError('Please select the ophthalmologist this feedback is about.');
      return;
    }

    setConfirmOpen(true);
  };

  const submitFeedback = async () => {
    if (isSubmitting) return;
    setIsSubmitting(true);
    setError('');

    try {
      const comments = String(formData.comments || '').trim();
      const anonymous = !!formData.anonymous;
      const selectedAppt = pastAppointments.find((a) => String(a.id) === String(formData.appointmentId));
      const displayName =
        buildPatientDisplayName(patientRow) ||
        (profile?.display_name && formatDisplayName(profile.display_name)) ||
        currentUser?.email?.split('@')[0] ||
        'Patient';
      const row = {
        patient_id: currentUser.id,
        patient_name: anonymous ? 'Anonymous' : displayName,
        is_anonymous: anonymous,
        rating: parseInt(formData.rating, 10),
        feedback_type: formData.feedbackType,
        comments: comments || null,
        created_at: new Date().toISOString(),
        status: 'new',
        appointment_id: formData.feedbackType === 'appointment' && !anonymous ? formData.appointmentId : null,
        ophthalmologist_id:
          formData.feedbackType === 'staff'
            ? formData.ophthalmologistId
            : formData.feedbackType === 'appointment'
              ? selectedAppt?.ophthalmologist_id || null
              : null,
      };

      const { error: insertError } = await supabase.from('feedback').insert(row);
      if (insertError) throw insertError;

      setConfirmOpen(false);
      setSuccess(true);
      addToast('Thank you for your feedback!', 'success');
      setFormData({
        rating: 0,
        feedbackType: 'general',
        comments: '',
        anonymous: false,
        appointmentId: '',
        ophthalmologistId: '',
      });
      setRatingTouched(false);
      loadMyFeedback();
    } catch (err) {
      console.error('Error submitting feedback:', err);
      setConfirmOpen(false);
      setError(getFriendlyErrorMessage(err, 'We could not submit your feedback. Please try again.'));
    } finally {
      setIsSubmitting(false);
    }
  };

  const ratingLabels = {
    1: 'Very Poor',
    2: 'Poor',
    3: 'Average',
    4: 'Good',
    5: 'Excellent',
  };

  // Render stars for rating display
  const renderStars = (rating) => {
    return (
      <div
        role="radiogroup"
        aria-label="Experience rating"
        style={{ display: 'flex', gap: '10px', alignItems: 'center', flexWrap: 'wrap' }}
      >
        {[1, 2, 3, 4, 5].map((star) => (
          <button
            key={star}
            type="button"
            role="radio"
            aria-checked={rating === star}
            aria-label={`${star} star${star > 1 ? 's' : ''}`}
            onClick={() => {
              setRatingTouched(true);
              setFormData((prev) => ({ ...prev, rating: star }));
              setError('');
            }}
            style={{
              border: 'none',
              background: 'transparent',
              cursor: 'pointer',
              padding: 4,
              lineHeight: 1,
              transform: rating === star ? 'scale(1.12)' : 'scale(1)',
              transition: 'transform 0.15s ease',
            }}
          >
            <FaStar
              size={36}
              color={star <= rating ? deepSightOrange : '#dfe6e9'}
            />
          </button>
        ))}
      </div>
    );
  };

  const earlierFeedbackList = myFeedback.length > 0 && (
    <aside
      style={{
        background: '#f8fafc',
        border: '1px solid #e8eef2',
        borderRadius: '16px',
        padding: '1.25rem',
        minWidth: 0,
      }}
    >
      <h3 style={{ margin: '0 0 0.75rem', color: '#2d3436', fontSize: '1.05rem' }}>Your earlier feedback</h3>
      <div style={{ display: 'grid', gap: '0.75rem', maxHeight: '70vh', overflowY: 'auto', paddingRight: '4px' }}>
        {myFeedback.map((item) => (
          <div key={item.id} style={{ background: 'white', borderRadius: '12px', padding: '0.9rem 1rem', border: '1px solid #eef2f6' }}>
            <div style={{ fontSize: '0.85rem', color: '#64748b', marginBottom: '0.35rem' }}>
              {typeLabels[item.feedback_type] || 'General Feedback'} · {item.rating}/5
              {item.created_at ? ` · ${new Date(item.created_at).toLocaleDateString('en-ZA', { day: 'numeric', month: 'short', year: 'numeric' })}` : ''}
            </div>
            {item.is_anonymous && (
              <div style={{ fontSize: '0.8rem', color: '#64748b', marginBottom: '0.35rem', display: 'inline-flex', alignItems: 'center', gap: '6px' }}>
                <FaUserSecret /> Sent anonymously – your name is hidden from staff
              </div>
            )}
            <p style={{ margin: 0, color: '#2d3436' }}>{item.comments || 'No comment added.'}</p>
            {item.admin_reply ? (
              <p style={{ margin: '0.7rem 0 0', color: '#1d5d7e' }}>
                <strong>Clinic reply: </strong>{item.admin_reply}
              </p>
            ) : null}
          </div>
        ))}
      </div>
    </aside>
  );

  return (
    <div
      style={{
        minHeight: '100vh',
        backgroundColor: '#f0f4f8',
        padding: '20px',
      }}
    >
      <style>
        {`
          .feedback-layout {
            display: grid;
            grid-template-columns: 1fr;
            gap: 1.5rem;
            align-items: start;
          }
          @media (min-width: 900px) {
            .feedback-layout.has-history {
              grid-template-columns: minmax(0, 1.2fr) minmax(280px, 0.8fr);
            }
          }
        `}
      </style>
      <div style={{ width: '100%', maxWidth: '1100px', margin: '0 auto' }}>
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
            marginBottom: '12px',
            padding: 0,
          }}
        >
          <FaArrowLeft /> Back to Dashboard
        </button>

      <div
        style={{
          width: '100%',
          background: 'white',
          borderRadius: '20px',
          boxShadow: '0 8px 30px rgba(0,0,0,0.08)',
          padding: '2rem',
        }}
      >
        <div style={{ textAlign: 'center', marginBottom: '1.5rem' }}>
          <div
            style={{
              width: '60px',
              height: '60px',
              backgroundColor: deepSightBlue,
              borderRadius: '50%',
              display: 'flex',
              alignItems: 'center',
              justifyContent: 'center',
              margin: '0 auto 1rem'
            }}
          >
            <FaEye size={30} color="white" />
          </div>
          <h2 style={{ margin: 0, color: '#2d3436', fontSize: '1.8rem' }}>Patient Feedback</h2>
          <p style={{ color: '#636e72', marginTop: '0.5rem' }}>
            We value your opinion! Help us improve your eye care experience
          </p>
        </div>

        <div className={`feedback-layout${myFeedback.length ? ' has-history' : ''}`}>
          <div>
        {success && (
          <div
            style={{
              backgroundColor: '#d4edda',
              color: '#155724',
              padding: '1rem',
              borderRadius: '12px',
              marginBottom: '1rem',
              textAlign: 'center'
            }}
          >
            <span style={{ display: 'inline-flex', alignItems: 'center', justifyContent: 'center', gap: '6px' }}>
              <FaCheckCircle /> Thank you for your feedback. The clinic has received it.
            </span>
          </div>
        )}

        {error && (
          <div
            style={{
              backgroundColor: '#f8d7da',
              color: '#721c24',
              padding: '1rem',
              borderRadius: '12px',
              marginBottom: '1rem',
              textAlign: 'center'
            }}
          >
            <span style={{ display: 'inline-flex', alignItems: 'center', justifyContent: 'center', gap: '6px' }}>
              <FaExclamationTriangle /> {error}
            </span>
          </div>
        )}

        <form onSubmit={handleSubmit}>
          {/* Rating Section */}
          <div
            style={{
              marginBottom: '1.5rem',
              padding: '1.25rem',
              borderRadius: '14px',
              backgroundColor: deepSightBlueLight,
              border: ratingTouched && !formData.rating ? `2px solid ${deepSightRed}` : `1px solid #d6eaf2`,
            }}
          >
            <label style={{ fontWeight: '700', color: '#2d3436', display: 'block', marginBottom: '0.35rem', fontSize: '1.05rem' }}>
              Rate your experience *
            </label>
            <p style={{ margin: '0 0 1rem', color: '#636e72', fontSize: '0.9rem' }}>
              Tap a star to choose your rating (1 = Very Poor, 5 = Excellent). This is required.
            </p>
            <div style={{ display: 'flex', alignItems: 'center', gap: '1rem', flexWrap: 'wrap' }}>
              {renderStars(formData.rating)}
              {formData.rating > 0 ? (
                <span
                  style={{
                    padding: '0.35rem 0.85rem',
                    borderRadius: '20px',
                    backgroundColor: formData.rating >= 4 ? deepSightGreen : formData.rating === 3 ? deepSightOrange : deepSightRed,
                    color: 'white',
                    fontWeight: '600',
                    fontSize: '0.85rem'
                  }}
                >
                  {formData.rating}/5 — {ratingLabels[formData.rating]}
                </span>
              ) : (
                <span style={{ color: deepSightRed, fontWeight: 600, fontSize: '0.85rem' }}>
                  No rating selected yet
                </span>
              )}
            </div>
          </div>

          {/* Feedback Type */}
          <div style={{ marginBottom: '1.5rem' }}>
            <label style={{ fontWeight: '600', color: '#2d3436', display: 'block', marginBottom: '0.5rem' }}>
              Type of Feedback
            </label>
            <select
              name="feedbackType"
              value={formData.feedbackType}
              onChange={handleChange}
              style={{
                width: '100%',
                padding: '0.75rem',
                borderRadius: '12px',
                border: '1px solid #e0e4e8',
                fontSize: '1rem',
                outline: 'none',
                transition: 'border 0.2s ease'
              }}
              onFocus={(e) => e.target.style.borderColor = deepSightBlue}
              onBlur={(e) => e.target.style.borderColor = '#e0e4e8'}
            >
              <option value="general">General Feedback</option>
              <option value="appointment">About an Appointment</option>
              <option value="service">About a Service</option>
              <option value="staff">About Staff</option>
              <option value="suggestion">Suggestion</option>
              <option value="facility">About Facility</option>
            </select>
          </div>

          {formData.feedbackType === 'appointment' && (
            <div style={{ marginBottom: '1.5rem' }}>
              <label style={{ fontWeight: '600', color: '#2d3436', display: 'block', marginBottom: '0.5rem' }}>
                Which appointment? *
              </label>
              {listsLoading ? (
                <p style={{ color: '#636e72', margin: 0 }}>Loading your appointments…</p>
              ) : pastAppointments.length === 0 ? (
                <div
                  style={{
                    backgroundColor: deepSightBlueLight,
                    border: `1px solid #d6eaf2`,
                    borderRadius: '12px',
                    padding: '0.9rem 1rem',
                    color: '#1d5d7e',
                    lineHeight: 1.5,
                  }}
                >
                  You don’t have a past appointment to rate yet. Book a visit first, then come back after it has taken place. You can still send General, Service, Suggestion, or Facility feedback now.
                </div>
              ) : (
                <select
                  name="appointmentId"
                  value={formData.appointmentId}
                  onChange={handleChange}
                  required
                  style={{
                    width: '100%',
                    padding: '0.75rem',
                    borderRadius: '12px',
                    border: '1px solid #e0e4e8',
                    fontSize: '1rem',
                    outline: 'none',
                  }}
                >
                  <option value="">Select an appointment</option>
                  {pastAppointments.map((appt) => (
                    <option key={appt.id} value={appt.id}>
                      {formatAppointmentOption(appt, doctorsById, beneficiariesById)}
                    </option>
                  ))}
                </select>
              )}
            </div>
          )}

          {formData.feedbackType === 'staff' && (
            <div style={{ marginBottom: '1.5rem' }}>
              <label style={{ fontWeight: '600', color: '#2d3436', display: 'block', marginBottom: '0.5rem' }}>
                Which ophthalmologist? *
              </label>
              {listsLoading ? (
                <p style={{ color: '#636e72', margin: 0 }}>Loading ophthalmologists…</p>
              ) : ophthalmologists.length === 0 ? (
                <div
                  style={{
                    backgroundColor: deepSightBlueLight,
                    border: `1px solid #d6eaf2`,
                    borderRadius: '12px',
                    padding: '0.9rem 1rem',
                    color: '#1d5d7e',
                    lineHeight: 1.5,
                  }}
                >
                  You haven’t seen an ophthalmologist yet, so there’s no doctor to rate. Book an appointment first. You can still send General, Service, Suggestion, or Facility feedback now.
                </div>
              ) : (
                <select
                  name="ophthalmologistId"
                  value={formData.ophthalmologistId}
                  onChange={handleChange}
                  required
                  style={{
                    width: '100%',
                    padding: '0.75rem',
                    borderRadius: '12px',
                    border: '1px solid #e0e4e8',
                    fontSize: '1rem',
                    outline: 'none',
                  }}
                >
                  <option value="">Select an ophthalmologist</option>
                  {ophthalmologists.map((doc) => (
                    <option key={doc.id} value={doc.id}>
                      {doctorDisplayName(doc)}
                    </option>
                  ))}
                </select>
              )}
            </div>
          )}

          {/* Comments */}
          <div style={{ marginBottom: '1.5rem' }}>
            <label style={{ fontWeight: '600', color: '#2d3436', display: 'block', marginBottom: '0.5rem' }}>
              Your comments <span style={{ fontWeight: 400, color: '#636e72' }}>(optional)</span>
            </label>
            <textarea
              name="comments"
              rows="4"
              value={formData.comments}
              onChange={handleChange}
              placeholder="Add details if you want — rating and type are enough to submit."
              style={{
                width: '100%',
                padding: '0.75rem',
                borderRadius: '12px',
                border: '1px solid #e0e4e8',
                fontSize: '1rem',
                fontFamily: 'inherit',
                resize: 'vertical',
                outline: 'none',
                transition: 'border 0.2s ease'
              }}
              onFocus={(e) => e.target.style.borderColor = deepSightBlue}
              onBlur={(e) => e.target.style.borderColor = '#e0e4e8'}
            />
          </div>

          {/* Anonymous Option */}
          <div style={{ marginBottom: '1.5rem' }}>
            <label style={{ display: 'flex', alignItems: 'center', gap: '0.5rem', cursor: 'pointer' }}>
              <input
                type="checkbox"
                name="anonymous"
                checked={formData.anonymous}
                onChange={handleChange}
                style={{ width: '18px', height: '18px', cursor: 'pointer' }}
              />
              <span style={{ color: '#636e72' }}>Submit anonymously (your name is hidden from staff)</span>
            </label>
            {formData.anonymous && (
              <p style={{ margin: '0.5rem 0 0 1.6rem', color: '#636e72', fontSize: '0.85rem' }}>
                Staff will see this feedback without your name{formData.feedbackType === 'appointment' ? ' and without the appointment details' : ''}.
              </p>
            )}
          </div>

          {/* Buttons */}
          <div style={{ display: 'flex', gap: '1rem' }}>
            <button
              type="submit"
              disabled={isSubmitting}
              style={{
                flex: 1,
                padding: '0.875rem',
                border: 'none',
                borderRadius: '50px',
                backgroundColor: isSubmitting ? '#ccc' : deepSightBlue,
                color: 'white',
                fontWeight: '600',
                fontSize: '1rem',
                cursor: isSubmitting ? 'not-allowed' : 'pointer',
                display: 'flex',
                alignItems: 'center',
                justifyContent: 'center',
                gap: '0.5rem',
                transition: 'all 0.3s ease'
              }}
              onMouseOver={(e) => {
                if (!isSubmitting) e.target.style.backgroundColor = deepSightBlueDark;
              }}
              onMouseOut={(e) => {
                if (!isSubmitting) e.target.style.backgroundColor = deepSightBlue;
              }}
            >
              <FaEye size={16} /> {isSubmitting ? 'Submitting...' : 'Submit Feedback'}
            </button>
          </div>
        </form>
          </div>
          {earlierFeedbackList}
        </div>
      </div>
      </div>

      <ConfirmDialog
        open={confirmOpen}
        title="Submit this feedback?"
        confirmLabel="Yes, submit"
        cancelLabel="Go back"
        confirmColor={deepSightBlue}
        busy={isSubmitting}
        busyLabel="Submitting..."
        onCancel={() => { if (!isSubmitting) setConfirmOpen(false); }}
        onConfirm={submitFeedback}
      >
        <p style={{ margin: '0 0 8px' }}>
          Rating: <strong>{formData.rating}/5</strong>
          {formData.rating ? ` (${ratingLabels[formData.rating]})` : ''}
        </p>
        <p style={{ margin: '0 0 8px' }}>
          Type: <strong>{typeLabels[formData.feedbackType] || formData.feedbackType}</strong>
        </p>
        {formData.feedbackType === 'appointment' && formData.appointmentId ? (
          <p style={{ margin: '0 0 8px' }}>
            Appointment: <strong>{formatAppointmentOption(
              pastAppointments.find((a) => String(a.id) === String(formData.appointmentId)) || {},
              doctorsById,
              beneficiariesById
            )}</strong>
          </p>
        ) : null}
        {formData.feedbackType === 'staff' && formData.ophthalmologistId ? (
          <p style={{ margin: '0 0 8px' }}>
            Ophthalmologist: <strong>{doctorDisplayName(doctorsById[String(formData.ophthalmologistId)])}</strong>
          </p>
        ) : null}
        {formData.anonymous ? (
          <p style={{ margin: 0 }}>Your name will be hidden from staff.</p>
        ) : (
          <p style={{ margin: 0 }}>Your name will be included with this feedback.</p>
        )}
      </ConfirmDialog>
    </div>
  );
}
