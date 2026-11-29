import React, { useState, useEffect } from 'react';
import { Link, useNavigate } from 'react-router-dom';
import { useAuth } from '../../contexts/AuthProvider';
import { FaEye, FaEyeSlash, FaArrowLeft } from 'react-icons/fa';
import { useToast } from '../../components/common/ToastContainer';
import { getEmailValidationError } from '../../utils/emailValidation';
import { getFriendlyErrorMessage } from '../../utils/friendlyMessages';
import { resetPathForRole } from '../../utils/authRoutes';
import { buildWelcomeName, welcomeBackMessage } from '../../utils/formatDisplayName';

export function OphthalmologistSignIn() {
  const [email, setEmail] = useState('');
  const [password, setPassword] = useState('');
  const [loading, setLoading] = useState(false);
  const [showPassword, setShowPassword] = useState(false);
  const [rememberMe, setRememberMe] = useState(false);
  const navigate = useNavigate();
  const { addToast } = useToast();
  const { signin, user, profile } = useAuth();

  // Redirect if already logged in as ophthalmologist
  useEffect(() => {
    if (user && profile?.role === 'ophthalmologist') {
      navigate('/ophthalmologist-dashboard', { replace: true });
    }
  }, [user, profile, navigate]);

  // Load saved email
  useEffect(() => {
    const savedEmail = localStorage.getItem('ophthalmologistEmail');
    const savedRemember = localStorage.getItem('ophthalmologistRememberMe');
    if (savedEmail && savedRemember === 'true') {
      setEmail(savedEmail);
      setRememberMe(true);
    }
  }, []);

  const handleSubmit = async (e) => {
    e.preventDefault();

    if (!email || !password) {
      addToast('Please enter both email and password', 'error');
      return;
    }

    const emailError = getEmailValidationError(email);
    if (emailError) {
      addToast(emailError, 'error');
      return;
    }

    setLoading(true);

    try {
      const auth = await signin(email, password, 'ophthalmologist');

      if (rememberMe) {
        localStorage.setItem('ophthalmologistEmail', email);
        localStorage.setItem('ophthalmologistRememberMe', 'true');
      } else {
        localStorage.removeItem('ophthalmologistEmail');
        localStorage.removeItem('ophthalmologistRememberMe');
      }

      addToast(welcomeBackMessage(buildWelcomeName({
        role: 'ophthalmologist',
        user: auth?.user,
        profile: auth?.profile,
      })), 'success');
      navigate('/ophthalmologist-dashboard', { replace: true });

    } catch (err) {
      if (err?.code === 'EMAIL_NOT_CONFIRMED' || /email not confirmed|verify your email/i.test(err?.message || '')) {
        addToast(err.message || 'Please verify your email before signing in.', 'error');
        navigate('/verify-email', { state: { email, role: 'ophthalmologist' }, replace: true });
        return;
      }
      addToast(getFriendlyErrorMessage(err, 'Incorrect email or password. If you do not have an account yet, please sign up.'), 'error');
    } finally {
      setLoading(false);
    }
  };

  const handleBackToRoleSelection = () => {
    navigate('/select-role', { replace: true });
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
        padding: '2rem',
        boxShadow: '0 10px 30px rgba(0,0,0,0.1)',
      }}>
        <div style={{ textAlign: 'center', marginBottom: '1.5rem' }}>
          <div style={{
            width: '60px',
            height: '60px',
            backgroundColor: '#2c7da0',
            borderRadius: '50%',
            display: 'flex',
            alignItems: 'center',
            justifyContent: 'center',
            margin: '0 auto 1rem'
          }}>
            <FaEye size={30} color="white" />
          </div>
          <h2 style={{ color: '#2d3436', marginTop: '0.5rem' }}>Ophthalmologist Sign In</h2>
          <p style={{ color: '#636e72' }}>Welcome back! Access your DeepSight eye care dashboard</p>
        </div>

        <form onSubmit={handleSubmit}>
          <div style={{ marginBottom: '1rem' }}>
            <label style={{ display: 'block', marginBottom: '0.5rem', fontWeight: '600', color: '#2d3436' }}>Email</label>
            <input
              type="email"
              style={{ 
                width: '100%', 
                padding: '0.75rem', 
                borderRadius: '12px', 
                border: '1px solid #e0e4e8',
                fontSize: '1rem',
                boxSizing: 'border-box'
              }}
              value={email}
              onChange={(e) => setEmail(e.target.value)}
              required
            />
          </div>

          <div style={{ marginBottom: '1rem' }}>
            <label style={{ display: 'block', marginBottom: '0.5rem', fontWeight: '600', color: '#2d3436' }}>Password</label>
            <div style={{ position: 'relative' }}>
              <input
                type={showPassword ? 'text' : 'password'}
                style={{ 
                  width: '100%', 
                  padding: '0.75rem', 
                  borderRadius: '12px', 
                  border: '1px solid #e0e4e8',
                  fontSize: '1rem',
                  boxSizing: 'border-box',
                  paddingRight: '40px'
                }}
                value={password}
                onChange={(e) => setPassword(e.target.value)}
                required
              />
              <button
                type="button"
                onClick={() => setShowPassword(!showPassword)}
                style={{
                  position: 'absolute',
                  right: '10px',
                  top: '50%',
                  transform: 'translateY(-50%)',
                  background: 'none',
                  border: 'none',
                  cursor: 'pointer',
                  color: '#666'
                }}
              >
                {showPassword ? <FaEyeSlash /> : <FaEye />}
              </button>
            </div>
          </div>

          <div style={{ 
            display: 'flex', 
            justifyContent: 'space-between', 
            alignItems: 'center',
            marginBottom: '1.5rem'
          }}>
            <label style={{ display: 'flex', alignItems: 'center', gap: '0.5rem', cursor: 'pointer' }}>
              <input
                type="checkbox"
                checked={rememberMe}
                onChange={(e) => setRememberMe(e.target.checked)}
                style={{ cursor: 'pointer' }}
              />
              <span style={{ color: '#636e72', fontSize: '0.9rem' }}>Remember Me</span>
            </label>
            <Link to={resetPathForRole('ophthalmologist')} style={{ color: '#2c7da0', textDecoration: 'none', fontSize: '0.9rem' }}>
              Forgot password?
            </Link>
          </div>

          <button 
            type="submit" 
            disabled={loading}
            style={{
              width: '100%',
              padding: '0.75rem',
              backgroundColor: loading ? '#ccc' : '#2c7da0',
              color: 'white',
              border: 'none',
              borderRadius: '50px',
              cursor: loading ? 'not-allowed' : 'pointer',
              fontSize: '1rem',
              fontWeight: '600',
              transition: 'all 0.3s ease'
            }}
          >
            {loading ? 'Signing In...' : 'Sign In as Ophthalmologist'}
          </button>
        </form>

        <div style={{ marginTop: '1rem', textAlign: 'center' }}>
          Don't have an account? <Link to="/ophthalmologist-signup" style={{ color: '#2c7da0', textDecoration: 'none' }}>Sign Up</Link>
        </div>
        
        <div style={{ marginTop: '1rem', textAlign: 'center' }}>
          <button
            onClick={handleBackToRoleSelection}
            style={{
              background: 'none',
              border: 'none',
              color: '#2c7da0',
              textDecoration: 'none',
              cursor: 'pointer',
              fontSize: '0.9rem',
              display: 'inline-flex',
              alignItems: 'center',
              gap: '0.5rem'
            }}
          >
            <FaArrowLeft size={12} /> Back to Role Selection
          </button>
        </div>
      </div>
    </div>
  );
}
