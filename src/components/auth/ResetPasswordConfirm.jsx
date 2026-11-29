import React, { useState, useEffect, useRef } from 'react';
import { useNavigate, Link, useLocation } from 'react-router-dom';
import { supabase } from '../../supabase/client';
import { FaEye, FaEyeSlash, FaArrowLeft, FaCheckCircle, FaTimesCircle } from 'react-icons/fa';
import { useToast } from '../common/ToastContainer';
import { getFriendlyErrorMessage } from '../../utils/friendlyMessages';
import {
  getPasswordRequirementsStatus,
  allPasswordRequirementsMet,
} from '../../utils/passwordRules';
import { resetPathForRole, roleFromSearch, signInPathForRole } from '../../utils/authRoutes';
import { getAppUrl } from '../../utils/authRedirect';
import {
  markCodeSent,
  getResendSecondsLeft,
  RESEND_COOLDOWN_SECONDS,
  peekPasswordRecovery,
  clearPasswordRecovery,
} from '../../utils/verificationCooldown';

const CODE_PATTERN = /^\d{6}$/;
const CODE_MAX_LENGTH = 6;

const isRateLimited = (err) =>
  err?.status === 429 || /rate limit|too many|security purposes|only request this after/i.test(err?.message || '');

const getServerWaitSeconds = (err) => {
  const match = /after (\d+) seconds?/i.exec(err?.message || '');
  return match ? Number(match[1]) : 0;
};

export function ResetPasswordConfirm() {
  const navigate = useNavigate();
  const location = useLocation();
  const { search, state } = location;
  const { addToast } = useToast();
  const pendingRecovery = (state?.mode === 'recovery' && state?.email)
    ? { email: String(state.email).toLowerCase().trim(), role: state.role || '' }
    : peekPasswordRecovery();
  const role = roleFromSearch(search) || pendingRecovery?.role || '';
  const resetPath = resetPathForRole(role);
  const signInPath = signInPathForRole(role) || '/select-role';

  const [password, setPassword] = useState('');
  const [confirmPassword, setConfirmPassword] = useState('');
  const [showPassword, setShowPassword] = useState(false);
  const [showConfirmPassword, setShowConfirmPassword] = useState(false);
  const [isLoading, setIsLoading] = useState(false);
  const [ready, setReady] = useState(false);
  const [linkError, setLinkError] = useState('');
  const [email, setEmail] = useState(pendingRecovery?.email || '');
  const [otp, setOtp] = useState('');
  const otpRefs = useRef([]);
  const [otpError, setOtpError] = useState('');
  const [resendDisabled, setResendDisabled] = useState(false);
  const [countdown, setCountdown] = useState(0);

  const deepSightBlue = '#2c7da0';
  const deepSightBlueDark = '#1d5d7e';
  const deepSightGreen = '#27ae60';
  const deepSightRed = '#e74c3c';

  useEffect(() => {
    let cancelled = false;
    let timeoutId;

    const markReady = () => {
      if (!cancelled) {
        setReady(true);
        setLinkError('');
      }
    };

    const markInvalid = (message) => {
      if (cancelled) return;
      setLinkError(message);
      setReady(false);
      addToast(message, 'error');
      timeoutId = setTimeout(() => navigate(resetPath), 3500);
    };

    // Supabase recovery links land with hash/query tokens; client establishes a recovery session.
    const { data: { subscription } } = supabase.auth.onAuthStateChange((event, session) => {
      if (event === 'PASSWORD_RECOVERY' && session) {
        markReady();
      }
    });

    (async () => {
      const params = new URLSearchParams(window.location.search);
      const hash = window.location.hash || '';
      const code = params.get('code');
      const tokenHash = params.get('token_hash');
      const cameFromRecoveryLink =
        !!code ||
        !!tokenHash ||
        params.get('type') === 'recovery' ||
        /type=recovery/.test(hash);

      if (!cameFromRecoveryLink) {
        if (pendingRecovery?.email) {
          if (!cancelled) {
            setEmail(pendingRecovery.email);
            setLinkError('');
            setReady(false);
          }
          return;
        }
        markInvalid('Enter the 6-digit code from your email, or request a new one.');
        return;
      }

      if (tokenHash) {
        const { error } = await supabase.auth.verifyOtp({ type: 'recovery', token_hash: tokenHash });
        if (!error) {
          markReady();
          return;
        }
      }

      if (code) {
        const { error } = await supabase.auth.exchangeCodeForSession(code);
        if (!error) {
          markReady();
          return;
        }
      }

      // Only successful recovery verification may unlock password reset.
      markInvalid('Invalid or expired reset link. Please request a new code.');
    })();

    return () => {
      cancelled = true;
      if (timeoutId) clearTimeout(timeoutId);
      subscription.unsubscribe();
    };
  }, [navigate, addToast, pendingRecovery?.email, resetPath]);

  useEffect(() => {
    const secondsLeft = getResendSecondsLeft(email);
    if (secondsLeft > 0) {
      setResendDisabled(true);
      setCountdown(secondsLeft);
    }
  }, [email]);

  useEffect(() => {
    if (countdown <= 0) return undefined;
    const timer = setInterval(() => {
      setCountdown((prev) => {
        if (prev <= 1) {
          clearInterval(timer);
          setResendDisabled(false);
          return 0;
        }
        return prev - 1;
      });
    }, 1000);
    return () => clearInterval(timer);
  }, [countdown]);

  const passwordStatus = getPasswordRequirementsStatus(password);
  const requirementsMet = allPasswordRequirementsMet(password);
  const passwordsMatch = password === confirmPassword && password !== '';

  const handleVerifyCode = async (e) => {
    e?.preventDefault();
    const targetEmail = String(email || '').toLowerCase().trim();
    if (!targetEmail) {
      setOtpError('Enter the email you used to request a reset.');
      return;
    }
    if (!CODE_PATTERN.test(otp)) {
      setOtpError('Enter the 6-digit code from the email.');
      return;
    }
    setIsLoading(true);
    setOtpError('');
    try {
      const { error } = await supabase.auth.verifyOtp({
        email: targetEmail,
        token: otp,
        type: 'recovery',
      });
      if (error) throw error;
      setReady(true);
      setLinkError('');
      addToast('Code verified. Choose a new password.', 'success');
    } catch (err) {
      if (isRateLimited(err)) {
        setOtpError('Too many attempts. Please wait a few minutes and try again.');
      } else if (/expired|invalid|not found/i.test(err?.message || '')) {
        setOtpError('That code is wrong or has expired. Check the latest email, or tap Resend.');
      } else {
        setOtpError(getFriendlyErrorMessage(err, 'Could not verify the code. Please try again.'));
      }
    } finally {
      setIsLoading(false);
    }
  };

  const handleResend = async () => {
    const targetEmail = String(email || '').toLowerCase().trim();
    if (!targetEmail) {
      setOtpError('Enter the email you used to request a reset.');
      return;
    }
    const secondsLeft = Math.max(countdown, getResendSecondsLeft(targetEmail));
    if (resendDisabled || secondsLeft > 0) {
      setOtpError(`Please wait ${secondsLeft || countdown} seconds before requesting another code.`);
      return;
    }
    try {
      setResendDisabled(true);
      setCountdown(RESEND_COOLDOWN_SECONDS);
      setOtpError('');
      const { error } = await supabase.auth.resetPasswordForEmail(targetEmail, {
        redirectTo: getAppUrl(role ? `/reset-password?role=${role}` : '/reset-password'),
      });
      if (error) throw error;
      markCodeSent(targetEmail);
      setOtp('');
      addToast(`A new code was sent to ${targetEmail}.`, 'success');
    } catch (err) {
      if (isRateLimited(err)) {
        const serverWait = getServerWaitSeconds(err);
        setOtpError(
          serverWait
            ? `Please wait ${serverWait} seconds before requesting another code.`
            : 'Too many requests. Please wait a few minutes before trying again.'
        );
        setCountdown(serverWait || 120);
      } else {
        setOtpError(getFriendlyErrorMessage(err, 'Could not resend the code. Please try again.'));
        setResendDisabled(false);
        setCountdown(0);
      }
    }
  };

  const handleSubmit = async (e) => {
    e.preventDefault();

    if (!requirementsMet) {
      addToast('Please meet all password requirements', 'error');
      return;
    }

    if (password !== confirmPassword) {
      addToast('Passwords do not match', 'error');
      return;
    }

    if (!ready) {
      addToast('Verify the 6-digit code before choosing a new password.', 'error');
      return;
    }

    setIsLoading(true);
    try {
      const { error } = await supabase.auth.updateUser({ password });
      if (error) throw error;

      await supabase.auth.signOut();
      clearPasswordRecovery();
      addToast('Password reset successfully. Please sign in with your new password.', 'success');
      setTimeout(() => navigate(signInPath), 2000);
    } catch (err) {
      addToast(getFriendlyErrorMessage(err, 'Failed to reset password. Please try again.'), 'error');
      if (String(err.message || '').toLowerCase().includes('expired')) {
        setTimeout(() => navigate(resetPath), 3000);
      }
    } finally {
      setIsLoading(false);
    }
  };

  if (linkError && !ready) {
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
          maxWidth: '440px',
          width: '100%',
          backgroundColor: 'white',
          borderRadius: '20px',
          padding: '2rem',
          textAlign: 'center',
          boxShadow: '0 10px 30px rgba(0,0,0,0.1)',
        }}>
          <p style={{ color: deepSightRed, marginBottom: '1rem' }}>{linkError}</p>
          <Link to={resetPath} style={{ color: deepSightBlue, display: 'block', marginBottom: '0.75rem' }}>Request a new code</Link>
          <Link to={signInPath} style={{ color: deepSightBlue, display: 'inline-flex', alignItems: 'center', gap: '0.35rem' }}>
            <FaArrowLeft size={12} /> Back to Sign In
          </Link>
        </div>
      </div>
    );
  }

  if (!ready && email) {
    const verifyDisabled = isLoading || !CODE_PATTERN.test(otp);

    return (
      <div style={{
        minHeight: '100vh',
        boxSizing: 'border-box',
        display: 'flex',
        flexDirection: 'column',
        alignItems: 'center',
        justifyContent: 'center',
        background: '#edf3f7',
        padding: '24px 16px',
      }}>
        <div style={{
          width: '100%',
          maxWidth: '420px',
          boxSizing: 'border-box',
          backgroundColor: '#ffffff',
          borderRadius: '24px',
          padding: 'clamp(20px, 5vw, 32px)',
          boxShadow: '0 12px 40px rgba(29,93,126,0.08)',
          textAlign: 'center',
        }}>
          <h1 style={{
            color: deepSightBlue,
            fontSize: '1.75rem',
            fontWeight: 750,
            margin: '0 0 24px',
          }}>
            DeepSight
          </h1>

          <div style={{
            width: '64px',
            height: '64px',
            borderRadius: '50%',
            backgroundColor: '#e7f2f7',
            color: deepSightBlue,
            display: 'flex',
            alignItems: 'center',
            justifyContent: 'center',
            margin: '0 auto 20px',
          }}>
            <svg
              width="32"
              height="32"
              viewBox="0 0 24 24"
              fill="none"
              stroke="currentColor"
              strokeWidth="1.8"
              strokeLinecap="round"
              strokeLinejoin="round"
              aria-hidden="true"
            >
              <path d="M12 22s8-4 8-11V5l-8-3-8 3v6c0 7 8 11 8 11Z" />
              <path d="m9 12 2 2 4-4" />
            </svg>
          </div>

          <h2 style={{
            color: '#263238',
            fontSize: '1.5rem',
            fontWeight: 700,
            margin: '0 0 12px',
          }}>
            Verify your identity
          </h2>

          <p style={{
            color: '#636e72',
            fontSize: '0.9rem',
            lineHeight: 1.6,
            margin: '0 0 12px',
          }}>
            Enter the 6-digit verification code sent to your email address.
          </p>

          <p style={{
            color: '#263238',
            fontSize: '0.9rem',
            fontWeight: 600,
            overflowWrap: 'anywhere',
            margin: '0 0 8px',
          }}>
            {email}
          </p>

          <form onSubmit={handleVerifyCode} noValidate>

            <div
  role="group"
  aria-label="Six-digit verification code"
  style={{
    display: 'grid',
    gridTemplateColumns: 'repeat(6, minmax(0, 1fr))',
    gap: 'clamp(4px, 1.5vw, 10px)',
    margin: '1.5rem 0',
    width: '100%',
  }}
>
  {Array.from({ length: CODE_MAX_LENGTH }, (_, index) => (
    <input
      key={index}
      ref={(element) => {
        otpRefs.current[index] = element;
      }}
      type="text"
      inputMode="numeric"
      autoComplete={index === 0 ? 'one-time-code' : 'off'}
      aria-label={`Digit ${index + 1} of 6`}
      aria-invalid={Boolean(otpError)}
      value={otp[index]?.trim() || ''}
      disabled={isLoading}
      placeholder="–"
      onFocus={(e) => {
        e.target.select();
        e.target.style.borderColor = deepSightBlue;
        e.target.style.boxShadow = '0 0 0 3px rgba(44,125,160,0.15)';
      }}
      onBlur={(e) => {
        e.target.style.borderColor = otpError
          ? deepSightRed
          : otp[index] ? deepSightBlue : '#dce5eb';
        e.target.style.boxShadow = 'none';
      }}
      onChange={(e) => {
        const value = e.target.value.replace(/\D/g, '');

        if (value.length === CODE_MAX_LENGTH) {
          setOtp(value);
          setOtpError('');
          otpRefs.current[5]?.focus();
          return;
        }

        const digits = otp.padEnd(6, ' ').split('');
        digits[index] = value.slice(-1) || ' ';
        setOtp(digits.join('').trimEnd());
        setOtpError('');

        if (value && index < 5) {
          otpRefs.current[index + 1]?.focus();
        }
      }}
      onKeyDown={(e) => {
        if (e.key === 'Backspace' && !otp[index]?.trim() && index > 0) {
          e.preventDefault();
          const digits = otp.padEnd(6, ' ').split('');
          digits[index - 1] = ' ';
          setOtp(digits.join('').trimEnd());
          otpRefs.current[index - 1]?.focus();
        }

        if (e.key === 'ArrowLeft' && index > 0) {
          otpRefs.current[index - 1]?.focus();
        }

        if (e.key === 'ArrowRight' && index < 5) {
          otpRefs.current[index + 1]?.focus();
        }
      }}
      onPaste={(e) => {
        e.preventDefault();
        const pasted = e.clipboardData
          .getData('text')
          .replace(/\D/g, '')
          .slice(0, 6);

        if (!pasted) return;

        if (pasted.length === 6) {
          setOtp(pasted);
          otpRefs.current[5]?.focus();
        } else {
          const digits = otp.padEnd(6, ' ').split('');
          pasted.split('').forEach((digit, offset) => {
            if (index + offset < 6) {
              digits[index + offset] = digit;
            }
          });
          setOtp(digits.join('').trimEnd());
          otpRefs.current[Math.min(index + pasted.length, 5)]?.focus();
        }

        setOtpError('');
      }}
      style={{
        width: '100%',
        minWidth: 0,
        height: 'clamp(44px, 12vw, 58px)',
        boxSizing: 'border-box',
        border: `2px solid ${
          otpError ? deepSightRed
            : otp[index]?.trim() ? deepSightBlue
            : '#dce5eb'
        }`,
        borderRadius: '12px',
        backgroundColor: '#f7fafc',
        color: deepSightBlueDark,
        fontSize: '1.5rem',
        fontWeight: 700,
        textAlign: 'center',
        outline: 'none',
        transition: 'border-color 0.2s, box-shadow 0.2s',
      }}
    />
  ))}
</div>

            {otpError && (
              <p role="alert" style={{
                color: deepSightRed,
                fontSize: '0.85rem',
                textAlign: 'left',
                marginBottom: '16px',
              }}>
                {otpError}
              </p>
            )}

            <button
              type="submit"
              disabled={verifyDisabled}
              style={{
                width: '100%',
                minHeight: '48px',
                padding: '12px 16px',
                backgroundColor: verifyDisabled
                  ? '#94b9ca'
                  : deepSightBlue,
                color: '#ffffff',
                border: 'none',
                borderRadius: '12px',
                fontSize: '0.95rem',
                fontWeight: 600,
                cursor: verifyDisabled
                  ? 'not-allowed'
                  : 'pointer',
                display: 'flex',
                alignItems: 'center',
                justifyContent: 'center',
                gap: '10px',
              }}
            >
              {isLoading ? 'Verifying...' : 'Verify code'}
              {!isLoading && <span aria-hidden="true">&rarr;</span>}
            </button>
          </form>

          <div style={{
            marginTop: '24px',
            marginBottom: '24px',
          }}>
            <p style={{
              color: '#636e72',
              fontSize: '0.85rem',
              margin: '0 0 6px',
            }}>
              Didn't receive the code?
            </p>
            <p style={{
              color: '#718391',
              fontSize: '0.8rem',
              lineHeight: 1.5,
              margin: '0 0 6px',
            }}>
              Check your spam or junk folder.
            </p>

            <button
              type="button"
              onClick={handleResend}
              disabled={resendDisabled || !email || isLoading}
              style={{
                background: 'transparent',
                border: 'none',
                padding: '6px',
                color: resendDisabled ? '#8496a3' : deepSightBlue,
                fontSize: '0.9rem',
                fontWeight: 600,
                cursor: resendDisabled || !email || isLoading
                  ? 'not-allowed'
                  : 'pointer',
              }}
            >
              {resendDisabled && countdown > 0
                ? `Resend code in ${countdown}s`
                : 'Resend code'}
            </button>
          </div>

          <div style={{
            borderTop: '1px solid #e5ebef',
            paddingTop: '20px',
          }}>
            <Link
              to={signInPath}
              style={{
                color: deepSightBlue,
                textDecoration: 'none',
                fontSize: '0.9rem',
                fontWeight: 500,
                display: 'inline-flex',
                alignItems: 'center',
                gap: '8px',
              }}
            >
              <FaArrowLeft size={12} />
              Back to sign in
            </Link>
          </div>
        </div>

        <p style={{
          color: '#718391',
          fontSize: '0.8rem',
          marginTop: '20px',
          textAlign: 'center',
        }}>
          DeepSight &bull; Secure account recovery
        </p>
      </div>
    );
  }

  if (!ready) {
    return (
      <div style={{
        minHeight: '100vh',
        display: 'flex',
        alignItems: 'center',
        justifyContent: 'center',
        background: 'linear-gradient(135deg, #f5f7fa 0%, #c3cfe2 100%)',
      }}>
        <p style={{ color: '#636e72' }}>Checking your reset request...</p>
      </div>
    );
  }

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
        maxWidth: '500px',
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
          <h2 style={{ color: '#2d3436', marginBottom: '0.5rem', fontSize: '1.8rem' }}>Create New Password</h2>
          <p style={{ color: '#636e72', fontSize: '0.9rem' }}>
            Use the same password rules as when you signed up.
          </p>
        </div>

        <form onSubmit={handleSubmit}>
          <div style={{ marginBottom: '1.5rem' }}>
            <label style={{ display: 'block', marginBottom: '0.5rem', fontWeight: '600', color: '#2d3436' }}>
              New Password
            </label>
            <div style={{ position: 'relative' }}>
              <input
                type={showPassword ? 'text' : 'password'}
                value={password}
                onChange={(e) => setPassword(e.target.value)}
                style={{
                  width: '100%',
                  padding: '0.875rem 3rem 0.875rem 1rem',
                  borderRadius: '12px',
                  border: `1px solid ${requirementsMet && password ? '#4caf50' : '#e0e4e8'}`,
                  fontSize: '1rem',
                  boxSizing: 'border-box',
                  outline: 'none',
                }}
                required
              />
              <button
                type="button"
                onClick={() => setShowPassword(!showPassword)}
                style={{
                  position: 'absolute',
                  right: '12px',
                  top: '50%',
                  transform: 'translateY(-50%)',
                  background: 'none',
                  border: 'none',
                  cursor: 'pointer',
                  color: '#636e72',
                }}
              >
                {showPassword ? <FaEyeSlash /> : <FaEye />}
              </button>
            </div>
            {password && (
              <div style={{ marginTop: '0.75rem' }}>
                {passwordStatus.map((req, index) => (
                  <div
                    key={index}
                    style={{
                      display: 'flex',
                      alignItems: 'center',
                      gap: '0.4rem',
                      fontSize: '0.75rem',
                      color: req.met ? deepSightGreen : deepSightRed,
                      marginBottom: '0.25rem',
                    }}
                  >
                    {req.met ? <FaCheckCircle size={12} /> : <FaTimesCircle size={12} />}
                    {req.label}
                  </div>
                ))}
              </div>
            )}
          </div>

          <div style={{ marginBottom: '1.5rem' }}>
            <label style={{ display: 'block', marginBottom: '0.5rem', fontWeight: '600', color: '#2d3436' }}>
              Confirm Password
            </label>
            <div style={{ position: 'relative' }}>
              <input
                type={showConfirmPassword ? 'text' : 'password'}
                value={confirmPassword}
                onChange={(e) => setConfirmPassword(e.target.value)}
                style={{
                  width: '100%',
                  padding: '0.875rem 3rem 0.875rem 1rem',
                  borderRadius: '12px',
                  border: `1px solid ${passwordsMatch && confirmPassword ? '#4caf50' : (confirmPassword && !passwordsMatch ? '#e74c3c' : '#e0e4e8')}`,
                  fontSize: '1rem',
                  boxSizing: 'border-box',
                  outline: 'none',
                }}
                required
              />
              <button
                type="button"
                onClick={() => setShowConfirmPassword(!showConfirmPassword)}
                style={{
                  position: 'absolute',
                  right: '12px',
                  top: '50%',
                  transform: 'translateY(-50%)',
                  background: 'none',
                  border: 'none',
                  cursor: 'pointer',
                  color: '#636e72',
                }}
              >
                {showConfirmPassword ? <FaEyeSlash /> : <FaEye />}
              </button>
            </div>
            {confirmPassword && !passwordsMatch && (
              <div style={{ fontSize: '0.75rem', color: deepSightRed, marginTop: '0.4rem' }}>
                Passwords do not match
              </div>
            )}
          </div>

          <button
            type="submit"
            disabled={isLoading || !requirementsMet || !passwordsMatch}
            style={{
              width: '100%',
              padding: '0.9rem',
              backgroundColor: (isLoading || !requirementsMet || !passwordsMatch) ? '#ccc' : deepSightBlue,
              color: 'white',
              border: 'none',
              borderRadius: '50px',
              fontSize: '1rem',
              fontWeight: 600,
              cursor: (isLoading || !requirementsMet || !passwordsMatch) ? 'not-allowed' : 'pointer',
            }}
            onMouseOver={(e) => {
              if (!isLoading && requirementsMet && passwordsMatch) e.target.style.backgroundColor = deepSightBlueDark;
            }}
            onMouseOut={(e) => {
              if (!isLoading && requirementsMet && passwordsMatch) e.target.style.backgroundColor = deepSightBlue;
            }}
          >
            {isLoading ? 'Updating...' : 'Reset Password'}
          </button>

          <div style={{ textAlign: 'center', marginTop: '1.25rem' }}>
            <Link
              to={signInPath}
              style={{
                color: deepSightBlue,
                textDecoration: 'none',
                fontSize: '0.9rem',
                display: 'inline-flex',
                alignItems: 'center',
                gap: '0.35rem',
              }}
            >
              <FaArrowLeft size={12} /> Back to Sign In
            </Link>
          </div>
        </form>
      </div>
    </div>
  );
}
