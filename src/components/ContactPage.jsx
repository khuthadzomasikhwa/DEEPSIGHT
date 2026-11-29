import React, { useState } from 'react';
import { Link } from 'react-router-dom';
import { supabase } from '../supabase/client';
import { FaEnvelope, FaMapMarkerAlt, FaEye, FaCheckCircle, FaTimesCircle, FaClock, FaAmbulance } from 'react-icons/fa';
import { useToast } from './common/ToastContainer';
import ConfirmDialog from './common/ConfirmDialog';
import { getFriendlyErrorMessage } from '../utils/friendlyMessages';
import { getEmailValidationError } from '../utils/emailValidation';
import { CLINIC_HOURS_TEXT } from '../utils/appointmentTime';

const NAME_REGEX = /^\p{L}[\p{L}\s'’-]*$/u;
const NAME_MAX = 200;
const EMAIL_MAX = 320;
const MESSAGE_MIN = 10;
const MESSAGE_MAX = 5000;
const COOLDOWN_MS = 60 * 1000;
const COOLDOWN_KEY = 'deepsight_last_enquiry_at';

const CLINIC_EMAIL = 'deepsight.support@gmail.com';

function capitalizeNameInput(name) {
  if (!name) return '';
  return name.replace(/(^|[\s-])(\p{Ll})/gu, (match, sep, letter) => sep + letter.toUpperCase());
}

function readLastSubmit() {
  try {
    return Number(window.localStorage.getItem(COOLDOWN_KEY)) || 0;
  } catch {
    return 0;
  }
}

function writeLastSubmit() {
  try {
    window.localStorage.setItem(COOLDOWN_KEY, String(Date.now()));
  } catch {
    // Storage may be unavailable (private mode); the cooldown is best-effort.
  }
}

export default function ContactPage() {
  const [formData, setFormData] = useState({
    name: '',
    email: '',
    message: ''
  });
  const [website, setWebsite] = useState('');

  const [realTimeErrors, setRealTimeErrors] = useState({});
  const [isSubmitting, setIsSubmitting] = useState(false);
  const [confirmOpen, setConfirmOpen] = useState(false);
  const { addToast } = useToast();

  // Real-time name validation
  const validateName = (name) => {
    const trimmed = name.trim();
    if (!trimmed) {
      setRealTimeErrors(prev => ({ ...prev, name: 'Full name is required' }));
      return false;
    }
    if (/\d/.test(trimmed)) {
      setRealTimeErrors(prev => ({ ...prev, name: 'Numbers are not allowed in names.' }));
      return false;
    }
    if (!NAME_REGEX.test(trimmed)) {
      setRealTimeErrors(prev => ({
        ...prev,
        name: 'Must start with a letter. Only letters, spaces, apostrophes, and hyphens allowed.',
      }));
      return false;
    }
    if (trimmed.length < 2) {
      setRealTimeErrors(prev => ({ ...prev, name: 'Name must be at least 2 characters' }));
      return false;
    }
    if (trimmed.length > NAME_MAX) {
      setRealTimeErrors(prev => ({ ...prev, name: `Name can be up to ${NAME_MAX} characters` }));
      return false;
    }
    setRealTimeErrors(prev => ({ ...prev, name: '' }));
    return true;
  };

  const validateEmail = (email) => {
    const error = email.trim().length > EMAIL_MAX
      ? `Email can be up to ${EMAIL_MAX} characters`
      : getEmailValidationError(email);
    if (error) {
      setRealTimeErrors(prev => ({ ...prev, email: error }));
      return false;
    }
    setRealTimeErrors(prev => ({ ...prev, email: '' }));
    return true;
  };

  // Real-time message validation
  const validateMessage = (message) => {
    const trimmed = message.trim();
    if (!trimmed) {
      setRealTimeErrors(prev => ({ ...prev, message: 'Message is required' }));
      return false;
    }
    if (trimmed.length < MESSAGE_MIN) {
      setRealTimeErrors(prev => ({ ...prev, message: `Message must be at least ${MESSAGE_MIN} characters` }));
      return false;
    }
    if (trimmed.length > MESSAGE_MAX) {
      setRealTimeErrors(prev => ({ ...prev, message: `Message can be up to ${MESSAGE_MAX} characters` }));
      return false;
    }
    setRealTimeErrors(prev => ({ ...prev, message: '' }));
    return true;
  };

  const handleChange = (e) => {
    const { name, value } = e.target;
    if (name === 'name') {
      const formatted = capitalizeNameInput(value);
      setFormData((prev) => ({ ...prev, name: formatted }));
      validateName(formatted);
      return;
    }
    setFormData((prev) => ({ ...prev, [name]: value }));
    if (name === 'email') validateEmail(value);
    if (name === 'message') validateMessage(value);
  };

  const handleSubmit = (e) => {
    e.preventDefault();

    const isNameValid = validateName(formData.name);
    const isEmailValid = validateEmail(formData.email);
    const isMessageValid = validateMessage(formData.message);

    if (!isNameValid || !isEmailValid || !isMessageValid) {
      addToast('Please fix the errors above before submitting', 'error');
      return;
    }

    const waitMs = COOLDOWN_MS - (Date.now() - readLastSubmit());
    if (waitMs > 0) {
      addToast(`You've just sent a message. Please wait ${Math.ceil(waitMs / 1000)} seconds before sending another.`, 'warning');
      return;
    }

    setConfirmOpen(true);
  };

  const resetForm = () => {
    setConfirmOpen(false);
    setFormData({ name: '', email: '', message: '' });
    setRealTimeErrors({});
  };

  const submitEnquiry = async () => {
    if (isSubmitting) return;
    setIsSubmitting(true);

    try {
      if (website) {
        resetForm();
        addToast('Thank you for your message! We will get back to you as soon as we can.', 'success');
        return;
      }

      const message = formData.message.trim().replace(/\r\n/g, '\n');
      const firstLine = message.split('\n')[0].trim();
      const subject = firstLine.length > 60 ? `${firstLine.slice(0, 57)}...` : firstLine;

      const { error } = await supabase.from('enquiries').insert({
        name: formData.name.trim().replace(/\s+/g, ' '),
        email: formData.email.trim().toLowerCase(),
        subject,
        message,
        status: 'new',
      });

      if (error) throw error;

      writeLastSubmit();
      resetForm();
      addToast('Thank you for your message! We will get back to you as soon as we can.', 'success');
    } catch (err) {
      // Patients only see the friendly message below. The real reason is logged
      // here so a developer can read it in the browser console (F12 > Console).
      console.error('[Contact form] enquiry insert failed:', err?.code, err?.message, err);
      setConfirmOpen(false);
      addToast(
        getFriendlyErrorMessage(
          err,
          `We couldn't send your message right now. Please try again later, or email us at ${CLINIC_EMAIL}.`
        ),
        'error'
      );
    } finally {
      setIsSubmitting(false);
    }
  };

  return (
    <div style={{ 
      minHeight: '100vh', 
      backgroundColor: '#f8f9fa',
      padding: '2rem 0',
    }}>
      <div style={{ maxWidth: '800px', margin: '0 auto', padding: '0 1rem' }}>
        <div style={{ textAlign: 'center', marginBottom: '2rem' }}>
          <FaEye size={48} color="#2c7da0" style={{ marginBottom: '1rem' }} />
          <h1 style={{ color: '#2d3436', marginBottom: '0.5rem' }}>Contact DeepSight</h1>
          <p style={{ color: '#636e72', fontSize: '1.2rem' }}>
            Have questions about AI eye disease detection? We're here to help!
          </p>
        </div>
        
        <div style={{ 
          backgroundColor: 'white', 
          borderRadius: '12px', 
          boxShadow: '0 5px 15px rgba(0, 0, 0, 0.08)',
          padding: '2rem',
          marginBottom: '2rem'
        }}>
          <form onSubmit={handleSubmit} noValidate>
            <div aria-hidden="true" style={{ position: 'absolute', left: '-10000px', width: '1px', height: '1px', overflow: 'hidden' }}>
              <label htmlFor="contact-website">Website</label>
              <input
                id="contact-website"
                type="text"
                name="website"
                tabIndex={-1}
                autoComplete="off"
                value={website}
                onChange={(e) => setWebsite(e.target.value)}
              />
            </div>
            <div style={{ marginBottom: '1.5rem' }}>
              <label htmlFor="contact-name" style={{ display: 'block', marginBottom: '0.5rem', fontWeight: '600', color: '#2d3436' }}>
                Full Name *
              </label>
              <input
                id="contact-name"
                type="text"
                name="name"
                autoComplete="name"
                maxLength={NAME_MAX}
                value={formData.name}
                onChange={handleChange}
                placeholder="Your full name"
                style={{
                  width: '100%',
                  padding: '0.8rem 1rem',
                  borderRadius: '8px',
                  border: `1px solid ${realTimeErrors.name ? '#f44336' : (formData.name && !realTimeErrors.name ? '#4caf50' : '#ddd')}`,
                  fontSize: '1rem',
                  boxSizing: 'border-box'
                }}
                required
              />
              {realTimeErrors.name && (
                <div style={{ fontSize: '0.7rem', color: '#f44336', marginTop: '0.25rem', display: 'flex', alignItems: 'center', gap: '0.25rem' }}>
                  <FaTimesCircle size={12} /> {realTimeErrors.name}
                </div>
              )}
              {formData.name && !realTimeErrors.name && (
                <div style={{ fontSize: '0.7rem', color: '#4caf50', marginTop: '0.25rem', display: 'flex', alignItems: 'center', gap: '0.25rem' }}>
                  <FaCheckCircle size={12} /> Valid name
                </div>
              )}
            </div>
            
            <div style={{ marginBottom: '1.5rem' }}>
              <label htmlFor="contact-email" style={{ display: 'block', marginBottom: '0.5rem', fontWeight: '600', color: '#2d3436' }}>
                Email Address *
              </label>
              <input
                id="contact-email"
                type="email"
                name="email"
                autoComplete="email"
                maxLength={EMAIL_MAX}
                value={formData.email}
                onChange={handleChange}
                placeholder="Your email address"
                style={{
                  width: '100%',
                  padding: '0.8rem 1rem',
                  borderRadius: '8px',
                  border: `1px solid ${realTimeErrors.email ? '#f44336' : (formData.email && !realTimeErrors.email ? '#4caf50' : '#ddd')}`,
                  fontSize: '1rem',
                  boxSizing: 'border-box'
                }}
                required
              />
              {realTimeErrors.email && (
                <div style={{ fontSize: '0.7rem', color: '#f44336', marginTop: '0.25rem', display: 'flex', alignItems: 'center', gap: '0.25rem' }}>
                  <FaTimesCircle size={12} /> {realTimeErrors.email}
                </div>
              )}
              {formData.email && !realTimeErrors.email && (
                <div style={{ fontSize: '0.7rem', color: '#4caf50', marginTop: '0.25rem', display: 'flex', alignItems: 'center', gap: '0.25rem' }}>
                  <FaCheckCircle size={12} /> Valid email format
                </div>
              )}
            </div>
            
            <div style={{ marginBottom: '2rem' }}>
              <label htmlFor="contact-message" style={{ display: 'block', marginBottom: '0.5rem', fontWeight: '600', color: '#2d3436' }}>
                Message *
              </label>
              <textarea
                id="contact-message"
                name="message"
                rows="5"
                maxLength={MESSAGE_MAX}
                value={formData.message}
                onChange={handleChange}
                placeholder="Please describe your inquiry in detail..."
                style={{
                  width: '100%',
                  padding: '0.8rem 1rem',
                  borderRadius: '8px',
                  border: `1px solid ${realTimeErrors.message ? '#f44336' : (formData.message && !realTimeErrors.message ? '#4caf50' : '#ddd')}`,
                  fontSize: '1rem',
                  boxSizing: 'border-box',
                  resize: 'vertical'
                }}
                required
              />
              {realTimeErrors.message && (
                <div style={{ fontSize: '0.7rem', color: '#f44336', marginTop: '0.25rem', display: 'flex', alignItems: 'center', gap: '0.25rem' }}>
                  <FaTimesCircle size={12} /> {realTimeErrors.message}
                </div>
              )}
              {formData.message && !realTimeErrors.message && (
                <div style={{ fontSize: '0.7rem', color: '#4caf50', marginTop: '0.25rem', display: 'flex', alignItems: 'center', gap: '0.25rem' }}>
                  <FaCheckCircle size={12} /> Valid message
                </div>
              )}
              <div style={{ fontSize: '0.7rem', color: '#999', textAlign: 'right', marginTop: '0.25rem' }}>
                {formData.message.length}/{MESSAGE_MAX}
              </div>
              <p style={{ fontSize: '0.8rem', color: '#636e72', margin: '0.5rem 0 0' }}>
                Please don't include sensitive medical details here. We'll reply by email.
              </p>
            </div>
            
            <button 
              type="submit" 
              disabled={isSubmitting}
              style={{
                width: '100%',
                padding: '1rem',
                backgroundColor: isSubmitting ? '#ccc' : '#2c7da0',
                color: 'white',
                border: 'none',
                borderRadius: '50px',
                cursor: isSubmitting ? 'not-allowed' : 'pointer',
                fontSize: '1.1rem',
                fontWeight: '600',
                transition: 'all 0.3s ease',
              }}
              onMouseOver={(e) => {
                if (!isSubmitting) e.currentTarget.style.backgroundColor = '#1d5d7e';
              }}
              onMouseOut={(e) => {
                if (!isSubmitting) e.currentTarget.style.backgroundColor = '#2c7da0';
              }}
            >
              {isSubmitting ? 'Submitting...' : 'Send Message'}
            </button>
          </form>
        </div>
        
        <div style={{ 
          backgroundColor: 'white', 
          borderRadius: '12px', 
          boxShadow: '0 5px 15px rgba(0, 0, 0, 0.08)',
          padding: '2rem'
        }}>
          <h2 style={{ color: '#2d3436', marginBottom: '1.5rem', textAlign: 'center' }}>
            DeepSight Information
          </h2>
          
          <div style={{ display: 'grid', gridTemplateColumns: 'repeat(auto-fit, minmax(min(100%, 220px), 1fr))', gap: '2rem' }}>
            <div>
              <h3 style={{ color: '#2c7da0', marginBottom: '1rem', display: 'flex', alignItems: 'center', gap: '0.5rem' }}>
                <FaMapMarkerAlt /> Main Office
              </h3>
              <p style={{ color: '#636e72', marginBottom: '0.5rem' }}>Polokwane</p>
              <p style={{ color: '#636e72', marginBottom: '0.5rem' }}>Limpopo, South Africa</p>
              <p style={{ color: '#636e72', display: 'flex', alignItems: 'center', gap: '0.5rem', overflowWrap: 'anywhere' }}>
                <FaEnvelope /> <a href={`mailto:${CLINIC_EMAIL}`} style={{ color: '#2c7da0', textDecoration: 'none' }}>{CLINIC_EMAIL}</a>
              </p>
            </div>
            
            <div>
              <h3 style={{ color: '#2c7da0', marginBottom: '1rem', display: 'flex', alignItems: 'center', gap: '0.5rem' }}>
                <FaClock /> Clinic Hours
              </h3>
              <p style={{ color: '#636e72', marginBottom: '0.5rem' }}>{CLINIC_HOURS_TEXT}</p>
              <p style={{ color: '#636e72', fontSize: '0.9rem' }}>Messages sent outside these hours are answered on the next working day.</p>
            </div>
            
            <div>
              <h3 style={{ color: '#2c7da0', marginBottom: '1rem', display: 'flex', alignItems: 'center', gap: '0.5rem' }}>
                <FaAmbulance /> Urgent Eye Problems
              </h3>
              <p style={{ color: '#636e72', marginBottom: '0.5rem' }}>
                This form is not monitored around the clock. For sudden vision loss, an eye injury, or chemicals in the eye,
                go to your nearest hospital emergency unit.
              </p>
              <p style={{ color: '#636e72' }}>
                Ambulance: <a href="tel:10177" style={{ color: '#2c7da0', textDecoration: 'none' }}>10177</a> · From a mobile: <a href="tel:112" style={{ color: '#2c7da0', textDecoration: 'none' }}>112</a>
              </p>
            </div>
          </div>
        </div>
        
                <div style={{
          marginTop: "2rem",
          padding: "1rem",
          backgroundColor: "#e8f4f8",
          borderRadius: "12px",
          border: "1px solid #c5dfe8",
          textAlign: "center",
          color: "#1d5d7e",
          fontSize: "0.85rem",
          lineHeight: "1.6"
        }}>
          <strong>Academic Project Notice</strong>
          <p style={{ margin: "0.4rem 0 0" }}>
            DeepSight is an academic prototype developed for
            educational and demonstration purposes. It is not
            an operational healthcare facility or a clinically
            validated diagnostic system. Please use
            demonstration data only.
          </p>
        </div>
        <div style={{ textAlign: 'center', marginTop: '2rem' }}>
          <Link 
            to="/welcome" 
            style={{
              display: 'inline-block',
              padding: '0.8rem 1.5rem',
              backgroundColor: 'transparent',
              color: '#2c7da0',
              border: '2px solid #2c7da0',
              borderRadius: '50px',
              textDecoration: 'none',
              fontWeight: '600',
              transition: 'all 0.3s ease'
            }}
            onMouseOver={(e) => {
              e.currentTarget.style.backgroundColor = '#2c7da0';
              e.currentTarget.style.color = 'white';
            }}
            onMouseOut={(e) => {
              e.currentTarget.style.backgroundColor = 'transparent';
              e.currentTarget.style.color = '#2c7da0';
            }}
          >
            ← Back to Home
          </Link>
        </div>
      </div>

      <ConfirmDialog
        open={confirmOpen}
        title="Send this message?"
        confirmLabel="Yes, send"
        cancelLabel="Go back"
        confirmColor="#2c7da0"
        busy={isSubmitting}
        busyLabel="Sending..."
        onCancel={() => { if (!isSubmitting) setConfirmOpen(false); }}
        onConfirm={submitEnquiry}
      >
        <p style={{ margin: '0 0 8px' }}><strong>Name:</strong> {formData.name}</p>
        <p style={{ margin: '0 0 8px' }}><strong>Email:</strong> {formData.email}</p>
        <p style={{ margin: 0, whiteSpace: 'pre-wrap', overflowWrap: 'anywhere', maxHeight: '40vh', overflowY: 'auto' }}><strong>Message:</strong> {formData.message}</p>
      </ConfirmDialog>
    </div>
  );
}
