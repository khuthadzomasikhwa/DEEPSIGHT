import React, { useState } from 'react';
import { supabase } from '../../supabase/client';
import { useLocation, useNavigate } from 'react-router-dom';
import { FaEye, FaEnvelope, FaArrowLeft, FaCheckCircle, FaTimesCircle } from 'react-icons/fa';
import { useToast } from '../common/ToastContainer';
import { getEmailValidationError } from '../../utils/emailValidation';
import { getFriendlyErrorMessage } from '../../utils/friendlyMessages';
import { getAppUrl } from '../../utils/authRedirect';
import { roleFromSearch, signInPathForRole } from '../../utils/authRoutes';
import {
  markCodeSent,
  startPasswordRecovery,
  getResendSecondsLeft,
} from '../../utils/verificationCooldown';

export function PasswordReset() {
  const [email, setEmail] = useState('');
  const [isLoading, setIsLoading] = useState(false);
  const [emailError, setEmailError] = useState('');
  const { addToast } = useToast();
  const navigate = useNavigate();
  const { search } = useLocation();
  const role = roleFromSearch(search);
  const signInPath = signInPathForRole(role);

  const handleBackToSignIn = (e) => {
    e.preventDefault();
    if (signInPath) {
      navigate(signInPath);
      return;
    }
    if (window.history.length > 1) {
      navigate(-1);
      return;
    }
    navigate('/select-role');
  };

  const deepSightBlue = '#2c7da0';
  const deepSightBlueDark = '#1d5d7e';

  const validateEmail = (emailValue) => {
    if (!emailValue) {
      setEmailError('');
      return false;
    }
    const error = getEmailValidationError(emailValue);
    if (error) {
      setEmailError(error);
      return false;
    }
    setEmailError('');
    return true;
  };

  const handleEmailChange = (e) => {
    const value = e.target.value;
    setEmail(value);
    validateEmail(value);
  };

  const handleSubmit = async (e) => {
    e.preventDefault();
    
    if (!email) {
      addToast('Email address is required', 'error');
      return;
    }
    const error = getEmailValidationError(email);
    if (error) {
      addToast(error, 'error');
      setEmailError(error);
      return;
    }

    const nextEmail = String(email || '').trim().toLowerCase();
    const wait = getResendSecondsLeft(nextEmail);
    if (wait > 0) {
      addToast(`Please wait ${wait} seconds before requesting another code.`, 'error');
      return;
    }

    setIsLoading(true);
    try {
      const { error } = await supabase.auth.resetPasswordForEmail(nextEmail, {
        redirectTo: getAppUrl(role ? `/reset-password?role=${role}` : '/reset-password'),
      });

      if (error) throw error;
      markCodeSent(nextEmail);
      startPasswordRecovery(nextEmail, role);
      addToast('A 6-digit code was sent to your email.', 'success');
      navigate(role ? `/reset-password?role=${role}` : '/reset-password', {
        replace: true,
        state: { email: nextEmail, role, mode: 'recovery' },
      });
    } catch (err) {
      console.error('Reset password error:', err);
      addToast(getFriendlyErrorMessage(err, 'Could not send a reset code. Please try again.'), 'error');
    } finally {
      setIsLoading(false);
    }
  };

  return (
    <div style={{
      minHeight: '100vh',
      display: 'flex',
      alignItems: 'center',
      justifyContent: 'center',
      background: 'linear-gradient(135deg, #f5f7fa 0%, #c3cfe2 100%)',
      padding: '2rem',
    }}>
      <div style={{
        maxWidth: '450px',
        width: '100%',
        backgroundColor: 'white',
        borderRadius: '20px',
        padding: '2.5rem',
        boxShadow: '0 10px 30px rgba(0,0,0,0.1)',
      }}>
        <div style={{ textAlign: 'center', marginBottom: '2rem' }}>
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
            <FaEye size={30} color="white" />
          </div>
          <h2 style={{ color: '#2d3436', marginBottom: '0.5rem', fontSize: '1.8rem' }}>Reset Password</h2>
          <p style={{ color: '#636e72', fontSize: '0.9rem' }}>
            Enter your email and we will send a 6-digit code.
          </p>
        </div>

        <form onSubmit={handleSubmit}>
          <div style={{ marginBottom: '1.5rem' }}>
            <label style={{ display: 'block', marginBottom: '0.5rem', fontWeight: '600', color: '#2d3436' }}>
              <FaEnvelope style={{ marginRight: '0.5rem', color: deepSightBlue }} /> Email Address
            </label>
            <input
              type="email"
              style={{ 
                width: '100%', 
                padding: '0.875rem 1rem', 
                borderRadius: '12px', 
                border: `1px solid ${emailError ? '#e74c3c' : (email && !emailError ? '#4caf50' : '#e0e4e8')}`,
                fontSize: '1rem',
                boxSizing: 'border-box',
                outline: 'none',
              }}
              value={email}
              onChange={handleEmailChange}
              placeholder="your@email.com"
              required
              onFocus={(e) => e.target.style.borderColor = deepSightBlue}
            />
            {emailError && (
              <div style={{ fontSize: '0.75rem', color: '#e74c3c', marginTop: '0.25rem', display: 'flex', alignItems: 'center', gap: '0.25rem' }}>
                <FaTimesCircle size={12} /> {emailError}
              </div>
            )}
            {email && !emailError && (
              <div style={{ fontSize: '0.75rem', color: '#4caf50', marginTop: '0.25rem', display: 'flex', alignItems: 'center', gap: '0.25rem' }}>
                <FaCheckCircle size={12} /> Valid email format
              </div>
            )}
          </div>

          <button 
            type="submit" 
            disabled={isLoading}
            style={{
              width: '100%',
              padding: '0.875rem',
              backgroundColor: isLoading ? '#ccc' : deepSightBlue,
              color: 'white',
              border: 'none',
              borderRadius: '50px',
              cursor: isLoading ? 'not-allowed' : 'pointer',
              fontSize: '1rem',
              fontWeight: '600',
              marginBottom: '1rem'
            }}
            onMouseOver={(e) => {
              if (!isLoading) e.target.style.backgroundColor = deepSightBlueDark;
            }}
            onMouseOut={(e) => {
              if (!isLoading) e.target.style.backgroundColor = deepSightBlue;
            }}
          >
            {isLoading ? 'Sending...' : 'Send verification code'}
          </button>
        </form>

        <div style={{ textAlign: 'center' }}>
          <a
            href={signInPath || '/select-role'}
            onClick={handleBackToSignIn}
            style={{
              color: deepSightBlue,
              textDecoration: 'none',
              display: 'inline-flex',
              alignItems: 'center',
              gap: '0.5rem',
              fontSize: '0.9rem',
              cursor: 'pointer',
            }}
          >
            <FaArrowLeft size={12} /> Back to Sign In
          </a>
        </div>
      </div>
    </div>
  );
}
