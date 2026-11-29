import React, { useState, useEffect, useRef } from 'react';
import { useLocation, useNavigate } from 'react-router-dom';
import { supabase } from '../../supabase/client';
import { getAppUrl } from '../../utils/authRedirect';
import { FaCheckCircle, FaSignInAlt } from 'react-icons/fa';
import { useToast } from '../common/ToastContainer';
import {
  markCodeSent,
  getResendSecondsLeft,
  RESEND_COOLDOWN_SECONDS,
  peekEmailChangeVerification,
  clearEmailChangeVerification,
} from '../../utils/verificationCooldown';

// Six-digit OTP length must match the Supabase dashboard.
const CODE_PATTERN = /^\d{6}$/;
const CODE_MAX_LENGTH = 6;

const normaliseEmail = (value) => String(value || '').toLowerCase().trim();

const isRateLimited = (err) =>
  err?.status === 429 || /rate limit|too many|security purposes|only request this after/i.test(err?.message || '');

/** Supabase replies "...you can only request this after 42 seconds." when a resend is too soon. */
const getServerWaitSeconds = (err) => {
  const match = /after (\d+) seconds?/i.exec(err?.message || '');
  return match ? Number(match[1]) : 0;
};

function getCodeErrorMessage(err) {
  if (isRateLimited(err)) {
    return 'Too many attempts. Please wait a few minutes and try again.';
  }
  if (/expired|invalid|not found/i.test(err?.message || '')) {
    return 'That code is wrong or has expired. Check you typed the code from the latest email, or tap Resend to get a new one.';
  }
  return 'Could not verify the code. Please try again.';
}

function getAuthRedirectErrorMessage() {
  const hashParams = new URLSearchParams((window.location.hash || '').replace(/^#/, ''));
  const searchParams = new URLSearchParams(window.location.search);
  const errorCode = hashParams.get('error_code') || searchParams.get('error_code') || '';
  const error = hashParams.get('error') || searchParams.get('error') || '';
  const description =
    hashParams.get('error_description') ||
    searchParams.get('error_description') ||
    '';

  if (!error && !errorCode && !description) return '';

  if (errorCode === 'otp_expired' || /invalid or has expired/i.test(description)) {
    return 'This link is invalid or has expired. Enter the 6-digit code from your latest email instead, or tap Resend to get a new code.';
  }

  return description || 'Verification failed. Please request a new email.';
}

/** Handle Supabase redirects from emailed links (email change, or older sign-up emails). */
async function consumeEmailConfirmRedirect() {
  const params = new URLSearchParams(window.location.search);
  const hashParams = new URLSearchParams((window.location.hash || '').replace(/^#/, ''));

  const code = params.get('code');
  if (code) {
    const { data, error } = await supabase.auth.exchangeCodeForSession(code);
    if (!error && data?.user) {
      const type = params.get('type') || hashParams.get('type');
      return { user: data.user, fromLink: true, type };
    }
  }

  const token_hash = params.get('token_hash') || hashParams.get('token_hash');
  const type = params.get('type') || hashParams.get('type');
  if (token_hash && (type === 'signup' || type === 'email' || type === 'magiclink' || type === 'email_change')) {
    const { data, error } = await supabase.auth.verifyOtp({
      token_hash,
      type,
    });
    if (!error && data?.user) return { user: data.user, fromLink: true, type };
  }

  const access_token = hashParams.get('access_token');
  const refresh_token = hashParams.get('refresh_token');
  if (access_token && refresh_token) {
    const { data, error } = await supabase.auth.setSession({ access_token, refresh_token });
    if (!error && data?.user) {
      const type = params.get('type') || hashParams.get('type');
      return { user: data.user, fromLink: true, type };
    }
  }

  return { user: null, fromLink: false };
}

const pendingEmailChange = (locationState) => {
  if (locationState?.mode === 'email_change' && locationState?.email) {
    return {
      email: normaliseEmail(locationState.email),
      currentEmail: normaliseEmail(locationState.currentEmail),
      returnTo: locationState.returnTo || '/patient/profile',
    };
  }
  return peekEmailChangeVerification();
};

const stripVerifyUrl = () => {
  try {
    window.history.replaceState({}, document.title, '/verify-email');
  } catch (_) {
    // ignore
  }
};

export function VerifyEmail() {
  const location = useLocation();
  const navigate = useNavigate();
  const initialChange = pendingEmailChange(location.state);
  const [emailChange, setEmailChange] = useState(Boolean(initialChange));
  const [returnTo, setReturnTo] = useState(initialChange?.returnTo || '/patient/profile');
  const [email, setEmail] = useState(initialChange?.email || location.state?.email || '');
  const [showEmailInput, setShowEmailInput] = useState(!(initialChange?.email || location.state?.email));
  const [role, setRole] = useState(location.state?.role || 'patient');
  const [code, setCode] = useState('');
  const otpRefs = useRef([]);
  const [message, setMessage] = useState('');
  const [error, setError] = useState('');
  const [resendDisabled, setResendDisabled] = useState(false);
  const [countdown, setCountdown] = useState(0);
  const [isVerifying, setIsVerifying] = useState(false);
  const [currentUser, setCurrentUser] = useState(null);
  const [hasRedirected, setHasRedirected] = useState(false);
  const [successMessage, setSuccessMessage] = useState('');
  const [verified, setVerified] = useState(false);
  const [, setChangeNeedsSecondCode] = useState(false);
  const hasRedirectedRef = useRef(false);
  const verifiedRef = useRef(false);
  const intendedNewEmailRef = useRef(normaliseEmail(initialChange?.email || ''));
  const originalEmailRef = useRef(normaliseEmail(initialChange?.currentEmail || ''));
  const secondCodePromptedRef = useRef(false);
  const secondMailRequestedRef = useRef(false);
  const { addToast } = useToast();

  const goToSignIn = (userRole) => {
    const targetRole = userRole || role || 'patient';
    navigate(`/${targetRole}-signin`, { replace: true });
  };

  const resolveIntendedNew = (user) => {
    const fromRef = normaliseEmail(intendedNewEmailRef.current || email);
    const pending = normaliseEmail(user?.new_email);
    const intended = fromRef || pending;
    if (intended) intendedNewEmailRef.current = intended;
    return intended;
  };

  const accountEmailForChange = (user) =>
    normaliseEmail(user?.email || currentUser?.email || originalEmailRef.current);

  const sendEmailChangeMail = async (user) => {
    const currentEmail = accountEmailForChange(user);
    if (!currentEmail) {
      return { error: new Error('Start the email change again from your profile.') };
    }
    // resend() looks up the signed-in user. The new address is not an account yet,
    // so it must be the current email or nothing is delivered.
    return supabase.auth.resend({
      type: 'email_change',
      email: currentEmail,
      options: { emailRedirectTo: getAppUrl('/verify-email') },
    });
  };

  const promptSecondCode = (user, intendedNew) => {
    const nextEmail = normaliseEmail(intendedNew || user?.new_email || email);
    if (nextEmail) {
      intendedNewEmailRef.current = nextEmail;
      setEmail(nextEmail);
    }
    if (user) setCurrentUser(user);
    setEmailChange(true);
    setShowEmailInput(false);
    setCode('');
    setChangeNeedsSecondCode(true);
    setVerified(false);
    setError('');
    setMessage('');
    setSuccessMessage(
      nextEmail
        ? `Your current email is confirmed. A code is being sent to ${nextEmail}. Check Inbox, Junk, and quarantine.`
        : 'Your current email is confirmed. Enter the code sent to your new address (check Junk / spam).'
    );
    if (!secondCodePromptedRef.current) {
      secondCodePromptedRef.current = true;
      addToast('Current email confirmed. Check your new inbox for the second code.', 'info');
    }
    stripVerifyUrl();
    if (!secondMailRequestedRef.current) {
      secondMailRequestedRef.current = true;
      (async () => {
        const { error: sendError } = await sendEmailChangeMail(user);
        if (sendError) {
          if (isRateLimited(sendError)) {
            const serverWait = getServerWaitSeconds(sendError);
            setResendDisabled(true);
            setCountdown(serverWait || 60);
            setError(
              serverWait
                ? `Please wait ${serverWait} seconds, then tap Resend.`
                : 'Please wait a minute, then tap Resend.'
            );
            return;
          }
          setError('The code could not be sent to the new address. Tap Resend to try again.');
          return;
        }
        markCodeSent(nextEmail || accountEmailForChange(user));
        setResendDisabled(true);
        setCountdown(RESEND_COOLDOWN_SECONDS);
      })();
    }
  };

  const emailChangeIsComplete = (user) => {
    const applied = normaliseEmail(user?.email);
    const pending = normaliseEmail(user?.new_email);
    const intended = resolveIntendedNew(user);
    const original = normaliseEmail(originalEmailRef.current);
    if (!applied || pending) return false;
    if (intended) return applied === intended;
    if (original) return applied !== original;
    return true;
  };

  const finishEmailChange = async (userHint) => {
    const hinted = userHint && typeof userHint === 'object' ? userHint : null;
    const { data: { user: fresh } } = await supabase.auth.getUser();
    const intended = resolveIntendedNew(fresh || hinted);
    const hintedComplete =
      hinted &&
      !hinted.new_email &&
      intended &&
      normaliseEmail(hinted.email) === intended;
    const user = hintedComplete ? hinted : (fresh || hinted);
    if (!emailChangeIsComplete(user)) {
      promptSecondCode(user, resolveIntendedNew(user));
      return;
    }
    if (verifiedRef.current) return;
    verifiedRef.current = true;
    clearEmailChangeVerification();
    const applied = normaliseEmail(user?.email);
    if (applied) setEmail(applied);
    setEmailChange(true);
    setVerified(true);
    setError('');
    setMessage('');
    addToast('Your email address has been updated.', 'success');
    stripVerifyUrl();
  };

  const showVerified = async (userRole, userEmail) => {
    if (verifiedRef.current) return;
    verifiedRef.current = true;
    setRole(userRole || role || 'patient');
    if (userEmail) setEmail(userEmail);
    setVerified(true);
    setError('');
    setMessage('');
    stripVerifyUrl();
    // Verifying signs the user in; they sign in again properly (staff also need approval first).
    try {
      await supabase.auth.signOut();
    } catch (_) {
      // ignore
    }
    setCurrentUser(null);
  };

  useEffect(() => {
    let cancelled = false;

    const bootstrap = async () => {
      const redirectError = getAuthRedirectErrorMessage();
      if (redirectError) {
        setError(redirectError);
        try {
          window.history.replaceState({}, document.title, '/verify-email');
        } catch (_) {
          // ignore
        }
        return;
      }

      const { user: linkUser, fromLink, type: linkType } = await consumeEmailConfirmRedirect();
      if (cancelled) return;

      const isEmailChange =
        linkType === 'email_change' ||
        window.location.search.includes('type=email_change') ||
        (window.location.hash || '').includes('type=email_change');

      if (fromLink && linkUser && isEmailChange) {
        setReturnTo(
          (linkUser.user_metadata?.role || role) === 'patient'
            ? '/patient/profile'
            : `/${linkUser.user_metadata?.role || role}-dashboard`
        );
        await finishEmailChange(linkUser);
        return;
      }

      if (fromLink && linkUser) {
        await showVerified(linkUser.user_metadata?.role || role, linkUser.email);
        return;
      }

      const { data: { user } } = await supabase.auth.getUser();
      if (cancelled) return;

      if (user && emailChange) {
        setCurrentUser(user);
        if (!originalEmailRef.current) originalEmailRef.current = normaliseEmail(user.email);
        if (user.new_email && !intendedNewEmailRef.current) {
          intendedNewEmailRef.current = normaliseEmail(user.new_email);
          setEmail(user.new_email);
        }
        setRole(user.user_metadata?.role || role);
        setShowEmailInput(!email && !user.new_email);
        const targetNew = normaliseEmail(intendedNewEmailRef.current || user.new_email || email);
        setMessage(
          targetNew
            ? `Enter the verification code sent to ${targetNew}.`
            : 'Enter the verification code sent to your new email.'
        );
        return;
      }

      if (user) {
        setCurrentUser(user);
        setEmail(user.email || email);
        setShowEmailInput(false);
        setRole(user.user_metadata?.role || role);
        if (user.email_confirmed_at) {
          setMessage(`Your email (${user.email}) is already verified. You can sign in.`);
          return;
        }
        setMessage(`We sent a 6-digit code to ${user.email}. Enter it below.`);
      } else if (location.state?.email) {
        setMessage(`We sent a 6-digit code to ${location.state.email}. Enter it below.`);
      } else {
        setMessage('Enter the email you signed up with and the 6-digit code we sent to it.');
      }
    };

    bootstrap();

    const { data: { subscription } } = supabase.auth.onAuthStateChange((event, session) => {
      setTimeout(async () => {
      if (cancelled || verifiedRef.current) return;
      const hasLinkParams =
        window.location.search.includes('code=') ||
        window.location.search.includes('token_hash=') ||
        (window.location.hash || '').includes('access_token');
      if (
        session?.user &&
        (event === 'SIGNED_IN' || event === 'USER_UPDATED') &&
        hasLinkParams
      ) {
        const linkIsEmailChange =
          emailChange ||
          window.location.search.includes('type=email_change') ||
          (window.location.hash || '').includes('type=email_change') ||
          Boolean(peekEmailChangeVerification());
        if (linkIsEmailChange) {
          await finishEmailChange(session.user);
        } else {
          await showVerified(session.user.user_metadata?.role || role, session.user.email);
        }
      }
      }, 0);
    });

    return () => {
      cancelled = true;
      subscription.unsubscribe();
    };
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, []);

  useEffect(() => {
    let timer;
    if (countdown > 0) {
      timer = setInterval(() => {
        setCountdown((prev) => {
          if (prev <= 1) {
            clearInterval(timer);
            setResendDisabled(false);
            return 0;
          }
          return prev - 1;
        });
      }, 1000);
    }
    return () => {
      if (timer) clearInterval(timer);
    };
  }, [countdown]);

  useEffect(() => {
    const secondsLeft = getResendSecondsLeft(email);
    if (secondsLeft > 0) {
      setResendDisabled(true);
      setCountdown(secondsLeft);
    }
  }, [email]);

  const handleVerifyCode = async (e) => {
    e?.preventDefault();
    if (isVerifying || hasRedirectedRef.current) return;

    setError('');
    setSuccessMessage('');

    const targetEmail = emailChange
      ? normaliseEmail(intendedNewEmailRef.current || email)
      : normaliseEmail(email || currentUser?.email);
    if (!targetEmail) {
      setError(emailChange ? 'Start the email change again from your profile.' : 'Enter the email address you signed up with.');
      return;
    }
    if (!CODE_PATTERN.test(code)) {
      setError('Enter the 6-digit code from your email.');
      return;
    }

    setIsVerifying(true);
    try {
      let result;
      if (emailChange) {
        const intendedNew = normaliseEmail(intendedNewEmailRef.current || email);
        const currentEmail = normaliseEmail(currentUser?.email);
        const tryEmails = [...new Set([intendedNew, currentEmail].filter(Boolean))];
        result = { error: new Error('Could not verify the code.') };
        for (const address of tryEmails) {
          const attempt = await supabase.auth.verifyOtp({
            email: address,
            token: code,
            type: 'email_change',
          });
          if (!attempt.error) {
            result = attempt;
            break;
          }
          result = attempt;
          if (isRateLimited(attempt.error)) break;
        }
      } else {
        result = await supabase.auth.verifyOtp({ email: targetEmail, token: code, type: 'email' });
        if (result.error && !isRateLimited(result.error)) {
          result = await supabase.auth.verifyOtp({ email: targetEmail, token: code, type: 'signup' });
        }
      }
      if (result.error) throw result.error;

      if (emailChange) {
        await finishEmailChange(result.data?.user);
      } else {
        const { data: { user: freshUser } } = await supabase.auth.getUser();
        const verifiedUser = freshUser || result.data?.user;
        addToast('Email verified successfully.', 'success');
        await showVerified(verifiedUser?.user_metadata?.role || role, verifiedUser?.email || targetEmail);
      }
    } catch (err) {
      setError(getCodeErrorMessage(err));
    } finally {
      setIsVerifying(false);
    }
  };

  const handleResend = async () => {
    setError('');
    setSuccessMessage('');

    const signupEmail = normaliseEmail(email || currentUser?.email);
    const newEmail = normaliseEmail(intendedNewEmailRef.current || email);
    const cooldownEmail = emailChange ? (newEmail || accountEmailForChange()) : signupEmail;
    if (emailChange ? !accountEmailForChange() : !signupEmail) {
      setError(emailChange ? 'Start the email change again from your profile.' : 'Enter the email address you signed up with.');
      return;
    }

    const secondsLeft = Math.max(countdown, getResendSecondsLeft(cooldownEmail));
    if (resendDisabled || secondsLeft > 0) {
      setError(`Please wait ${secondsLeft || countdown} seconds before requesting another code.`);
      return;
    }

    try {
      setResendDisabled(true);
      setCountdown(RESEND_COOLDOWN_SECONDS);

      if (emailChange) {
        const { error: resendError } = await sendEmailChangeMail();
        if (resendError) throw resendError;
        markCodeSent(cooldownEmail);
        setCode('');
        setSuccessMessage(
          newEmail
            ? `A new code was sent to ${newEmail}. Check Inbox, Junk, and quarantine. Only the newest code works.`
            : `A new code was sent. Only the newest code works.`
        );
        return;
      }

      const { error: resendError } = await supabase.auth.resend({
        type: 'signup',
        email: signupEmail,
        options: {
          emailRedirectTo: getAppUrl('/verify-email'),
        },
      });

      if (resendError) throw resendError;
      markCodeSent(signupEmail);
      setCode('');
      setSuccessMessage(`A new code was sent to ${signupEmail}. Only the newest code works.`);
    } catch (err) {
      if (isRateLimited(err)) {
        const serverWait = getServerWaitSeconds(err);
        setError(
          serverWait
            ? `Please wait ${serverWait} seconds before requesting another code.`
            : 'Too many verification requests. Please wait a few minutes before trying again.'
        );
        setCountdown(serverWait || 120);
      } else {
        setError('Failed to resend the verification code. Please try again later.');
        setResendDisabled(false);
        setCountdown(0);
      }
    }
  };

  const handleCancel = async () => {
    if (hasRedirectedRef.current) return;
    hasRedirectedRef.current = true;
    setHasRedirected(true);
    if (emailChange) {
      clearEmailChangeVerification();
      navigate(returnTo || '/patient/profile', { replace: true });
      return;
    }
    await supabase.auth.signOut();
    goToSignIn(role);
  };


  if (verified) {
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
          maxWidth: '480px',
          width: '100%',
          backgroundColor: 'white',
          borderRadius: '24px',
          padding: '2.5rem',
          boxShadow: '0 20px 40px rgba(0,0,0,0.1)',
          textAlign: 'center'
        }}>
          <div style={{
            width: '80px',
            height: '80px',
            backgroundColor: '#27ae60',
            borderRadius: '50%',
            display: 'flex',
            alignItems: 'center',
            justifyContent: 'center',
            margin: '0 auto 1.5rem'
          }}>
            <FaCheckCircle size={40} color="white" />
          </div>
          <h2 style={{ color: '#2d3436', fontSize: '1.75rem', marginBottom: '0.75rem', fontWeight: 600 }}>
            {emailChange ? 'Email updated successfully' : 'Email verified successfully'}
          </h2>
          <p style={{ color: '#636e72', marginBottom: '1.5rem', lineHeight: 1.5 }}>
            {emailChange
              ? 'Your account now uses this email. Use it the next time you sign in.'
              : role === 'patient'
                ? 'Your email is verified. Sign in with the same email and password you used to register.'
                : 'Your email is verified. A DeepSight administrator must approve your account before you can sign in.'}
          </p>
          {email && (
            <p style={{ marginBottom: '1.5rem', color: '#2c7da0', fontSize: '0.9rem' }}>{email}</p>
          )}
          <button
            type="button"
            onClick={() => {
              if (!emailChange) {
                goToSignIn(role);
                return;
              }
              const applied = encodeURIComponent(email || intendedNewEmailRef.current || '');
              const sep = returnTo.includes('?') ? '&' : '?';
              navigate(`${returnTo}${sep}email_changed=1${applied ? `&to=${applied}` : ''}`, { replace: true });
            }}
            style={{
              width: '100%',
              padding: '0.875rem',
              backgroundColor: '#2c7da0',
              color: 'white',
              border: 'none',
              borderRadius: '50px',
              cursor: 'pointer',
              fontSize: '1rem',
              fontWeight: '600',
              display: 'flex',
              alignItems: 'center',
              justifyContent: 'center',
              gap: '0.5rem',
            }}
          >
            {emailChange ? (
              'Continue to profile'
            ) : (
              <>
                <FaSignInAlt /> Sign in
              </>
            )}
          </button>
        </div>
      </div>
    );
  }

  const verifyDisabled =
    isVerifying || hasRedirected ||
    !CODE_PATTERN.test(code) || !email;

  const resendUnavailable =
    resendDisabled || hasRedirected || isVerifying ||
    (emailChange
      ? !(currentUser?.email || originalEmailRef.current)
      : !email);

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
          color: '#2c7da0',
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
          color: '#2c7da0',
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
            <rect x="2" y="4" width="20" height="16" rx="3" />
            <path d="m2 7 10 6 10-6" />
          </svg>
        </div>

        <h2 style={{
          color: '#263238',
          fontSize: '1.5rem',
          fontWeight: 700,
          margin: '0 0 12px',
        }}>
          {emailChange
            ? 'Verify your email change'
            : 'Verify your email'}
        </h2>

        <p style={{
          color: '#636e72',
          fontSize: '0.9rem',
          lineHeight: 1.6,
          margin: '0 0 12px',
        }}>
          Enter the 6-digit verification code sent to
          {emailChange
            ? ' your current or new email address.'
            : ' your email address.'}
        </p>

        {!showEmailInput && (
          <p style={{
            color: '#263238',
            fontSize: '0.9rem',
            fontWeight: 600,
            overflowWrap: 'anywhere',
            margin: '0 0 8px',
          }}>
            {email}
          </p>
        )}

        <form onSubmit={handleVerifyCode} noValidate>
          {showEmailInput && (
            <input
              type="email"
              value={email}
              onChange={(e) => setEmail(e.target.value)}
              placeholder="Email address"
              autoComplete="email"
              aria-label="Email address"
              disabled={isVerifying || hasRedirected}
              style={{
                width: '100%',
                boxSizing: 'border-box',
                padding: '12px',
                border: '2px solid #dce5eb',
                borderRadius: '12px',
                fontSize: '1rem',
                marginTop: '12px',
              }}
            />
          )}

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
      aria-invalid={Boolean(error)}
      value={code[index]?.trim() || ''}
      disabled={(isVerifying || hasRedirected)}
      placeholder="–"
      onFocus={(e) => {
        e.target.select();
        e.target.style.borderColor = '#2c7da0';
        e.target.style.boxShadow = '0 0 0 3px rgba(44,125,160,0.15)';
      }}
      onBlur={(e) => {
        e.target.style.borderColor = error
          ? '#e74c3c'
          : code[index] ? '#2c7da0' : '#dce5eb';
        e.target.style.boxShadow = 'none';
      }}
      onChange={(e) => {
        const value = e.target.value.replace(/\D/g, '');

        if (value.length === CODE_MAX_LENGTH) {
          setCode(value);
          setError('');
          otpRefs.current[5]?.focus();
          return;
        }

        const digits = code.padEnd(6, ' ').split('');
        digits[index] = value.slice(-1) || ' ';
        setCode(digits.join('').trimEnd());
        setError('');

        if (value && index < 5) {
          otpRefs.current[index + 1]?.focus();
        }
      }}
      onKeyDown={(e) => {
        if (e.key === 'Backspace' && !code[index]?.trim() && index > 0) {
          e.preventDefault();
          const digits = code.padEnd(6, ' ').split('');
          digits[index - 1] = ' ';
          setCode(digits.join('').trimEnd());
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
          setCode(pasted);
          otpRefs.current[5]?.focus();
        } else {
          const digits = code.padEnd(6, ' ').split('');
          pasted.split('').forEach((digit, offset) => {
            if (index + offset < 6) {
              digits[index + offset] = digit;
            }
          });
          setCode(digits.join('').trimEnd());
          otpRefs.current[Math.min(index + pasted.length, 5)]?.focus();
        }

        setError('');
      }}
      style={{
        width: '100%',
        minWidth: 0,
        height: 'clamp(44px, 12vw, 58px)',
        boxSizing: 'border-box',
        border: `2px solid ${
          error ? '#e74c3c'
            : code[index]?.trim() ? '#2c7da0'
            : '#dce5eb'
        }`,
        borderRadius: '12px',
        backgroundColor: '#f7fafc',
        color: '#1d5d7e',
        fontSize: '1.5rem',
        fontWeight: 700,
        textAlign: 'center',
        outline: 'none',
        transition: 'border-color 0.2s, box-shadow 0.2s',
      }}
    />
  ))}
</div>

          {error && (
            <p role="alert" style={{
              color: '#c0392b',
              fontSize: '0.85rem',
              lineHeight: 1.5,
              marginBottom: '16px',
            }}>
              {error}
            </p>
          )}

          {(successMessage || message) && !error && (
            <p role="status" style={{
              color: '#28765b',
              fontSize: '0.85rem',
              lineHeight: 1.5,
              marginBottom: '16px',
            }}>
              {successMessage || message}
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
                ? '#94b9ca' : '#2c7da0',
              color: '#ffffff',
              border: 'none',
              borderRadius: '12px',
              fontSize: '0.95rem',
              fontWeight: 600,
              cursor: verifyDisabled
                ? 'not-allowed' : 'pointer',
              display: 'flex',
              alignItems: 'center',
              justifyContent: 'center',
              gap: '10px',
            }}
          >
            {isVerifying ? 'Verifying...' : 'Verify email'}
            {!isVerifying && (
              <span aria-hidden="true">&rarr;</span>
            )}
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
            disabled={resendUnavailable}
            style={{
              background: 'transparent',
              border: 'none',
              padding: '6px',
              color: resendUnavailable
                ? '#8496a3' : '#2c7da0',
              fontSize: '0.9rem',
              fontWeight: 600,
              cursor: resendUnavailable
                ? 'not-allowed' : 'pointer',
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
          <button
            type="button"
            onClick={handleCancel}
            disabled={hasRedirected}
            style={{
              background: 'transparent',
              border: 'none',
              color: '#2c7da0',
              fontSize: '0.9rem',
              fontWeight: 500,
              cursor: hasRedirected
                ? 'not-allowed' : 'pointer',
            }}
          >
            &larr; {emailChange
              ? 'Back to profile'
              : 'Back to sign in'}
          </button>
        </div>
      </div>

      <p style={{
        color: '#718391',
        fontSize: '0.8rem',
        marginTop: '20px',
        textAlign: 'center',
      }}>
        DeepSight &bull; Secure email verification
      </p>
    </div>
  );
}
