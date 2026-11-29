import React, { useState } from 'react';
import { supabase } from '../../supabase/client';
import { useNavigate } from 'react-router-dom';
import { Link } from 'react-router-dom';
import { FaEye, FaEyeSlash, FaArrowLeft, FaCheckCircle, FaTimesCircle, FaUserMd } from 'react-icons/fa';
import { useToast } from '../common/ToastContainer';
import { getFriendlyErrorMessage } from '../../utils/friendlyMessages';
import { getAppUrl } from '../../utils/authRedirect';
import { markCodeSent } from '../../utils/verificationCooldown';
import { getEmailValidationError } from '../../utils/emailValidation';
import { getPasswordRequirementsStatus, allPasswordRequirementsMet as passwordsMeetRules } from '../../utils/passwordRules';
import {
  formatRegistrationNumber,
  isValidRegistrationNumber,
  verifyRegistrationCode,
  isStaffIdentifierTaken,
  REGISTRATION_NUMBER_TAKEN_MESSAGE,
  REGISTRATION_UNAVAILABLE_MESSAGE,
} from '../../utils/registration';

// Format names - capitalize first letter of each word, preserve apostrophes and hyphens
const formatName = (name) => {
  if (!name) return '';
  const words = name.split(/[\s-]/);
  const formattedWords = words.map((word) => {
    if (word.length === 0) return word;
    if (word.includes("'")) {
      const parts = word.split("'");
      const formattedParts = parts.map(part => 
        part.charAt(0).toUpperCase() + part.slice(1).toLowerCase()
      );
      return formattedParts.join("'");
    }
    return word.charAt(0).toUpperCase() + word.slice(1).toLowerCase();
  });
  
  let result = '';
  let separatorIndex = 0;
  const separators = name.match(/[\s-]/g) || [];
  for (let i = 0; i < formattedWords.length; i++) {
    result += formattedWords[i];
    if (separators[separatorIndex]) {
      result += separators[separatorIndex];
      separatorIndex++;
    }
  }
  return result;
};

// Format initials - ONLY format when field loses focus (onBlur)
// Convert to uppercase only
const formatInitials = (initials) => {
  if (!initials) return '';
  return initials.toUpperCase();
};

// Validate initials - only letters allowed
const isValidInitials = (initials) => {
  if (!initials) return false;
  const initialsRegex = /^[A-Za-z]+$/;
  return initialsRegex.test(initials);
};

export default function OphthalmologistSignUp() {
  const [formData, setFormData] = useState({
    firstNames: '',
    lastName: '',
    initials: '',
    email: '',
    confirmEmail: '',
    password: '',
    confirmPassword: '',
    phone: '',
    registrationCode: '',
    registrationNumber: '',
    specialization: 'general_ophthalmology'
  });
  
  const [isLoading, setIsLoading] = useState(false);
  const [showPassword, setShowPassword] = useState(false);
  const [showConfirmPassword, setShowConfirmPassword] = useState(false);
  const [realTimeErrors, setRealTimeErrors] = useState({});
  const navigate = useNavigate();
  const { addToast } = useToast();

  const deepSightBlue = '#2c7da0';
  const deepSightBlueDark = '#1d5d7e';

  const specializationOptions = [
    { value: 'general_ophthalmology', label: 'General Ophthalmology' },
    { value: 'retina_specialist', label: 'Retina Specialist' },
    { value: 'glaucoma_specialist', label: 'Glaucoma Specialist' },
    { value: 'cornea_specialist', label: 'Cornea Specialist' },
    { value: 'pediatric_ophthalmology', label: 'Pediatric Ophthalmology' },
    { value: 'neuro_ophthalmology', label: 'Neuro-Ophthalmology' }
  ];

  const validatePhoneNumber = (phone) => {
    const phoneRegex = /^0[6-8][0-9]{8}$/;
    if (!phone) {
      setRealTimeErrors(prev => ({ ...prev, phone: 'Phone number is required' }));
      return false;
    }
    if (!phoneRegex.test(phone)) {
      setRealTimeErrors(prev => ({ ...prev, phone: 'Enter a valid SA number (e.g., 0712345678)' }));
      return false;
    }
    setRealTimeErrors(prev => ({ ...prev, phone: '' }));
    return true;
  };

  const validateInitialsField = (initials) => {
    if (!initials) {
      setRealTimeErrors(prev => ({ ...prev, initials: 'Initials are required' }));
      return false;
    }
    if (!isValidInitials(initials)) {
      setRealTimeErrors(prev => ({ ...prev, initials: 'Only letters allowed. No numbers or special characters.' }));
      return false;
    }
    setRealTimeErrors(prev => ({ ...prev, initials: '' }));
    return true;
  };

  const validateRegistrationCode = (code) => {
    if (!code) {
      setRealTimeErrors(prev => ({ ...prev, registrationCode: 'Registration code is required' }));
      return false;
    }
    setRealTimeErrors(prev => ({ ...prev, registrationCode: '' }));
    return true;
  };

  const validateRegistrationNumber = (value) => {
    if (!value) {
      setRealTimeErrors(prev => ({ ...prev, registrationNumber: 'HPCSA registration number is required' }));
      return false;
    }
    if (!isValidRegistrationNumber(value)) {
      setRealTimeErrors(prev => ({ ...prev, registrationNumber: 'Use the format MP 0123456 (2 letters, then 6–7 digits)' }));
      return false;
    }
    setRealTimeErrors(prev => ({ ...prev, registrationNumber: '' }));
    return true;
  };

  const validateEmailMatch = (email, confirmEmail) => {
    if (confirmEmail && email !== confirmEmail) {
      setRealTimeErrors(prev => ({ ...prev, emailMatch: 'Emails do not match' }));
      return false;
    } else if (confirmEmail && email === confirmEmail) {
      setRealTimeErrors(prev => ({ ...prev, emailMatch: '' }));
      return true;
    } else {
      setRealTimeErrors(prev => ({ ...prev, emailMatch: '' }));
      return false;
    }
  };

  const validateEmailFormat = (email) => {
    if (!email) {
      setRealTimeErrors(prev => ({ ...prev, emailFormat: '' }));
      return false;
    }
    
    const error = getEmailValidationError(email);
    if (error) {
      setRealTimeErrors(prev => ({ ...prev, emailFormat: error }));
      return false;
    }
    
    setRealTimeErrors(prev => ({ ...prev, emailFormat: '' }));
    return true;
  };

  const passwordStatus = getPasswordRequirementsStatus(formData.password);
  const allPasswordRequirementsMet = passwordsMeetRules(formData.password);

  const validatePasswordMatch = (password, confirmPassword) => {
    if (confirmPassword && password !== confirmPassword) {
      setRealTimeErrors(prev => ({ ...prev, passwordMatch: 'Passwords do not match' }));
      return false;
    } else if (confirmPassword && password === confirmPassword) {
      setRealTimeErrors(prev => ({ ...prev, passwordMatch: '' }));
      return true;
    } else {
      setRealTimeErrors(prev => ({ ...prev, passwordMatch: '' }));
      return false;
    }
  };

  const validateFirstNames = (names) => {
    if (!names.trim()) {
      setRealTimeErrors(prev => ({ ...prev, firstNames: 'First names are required' }));
      return false;
    }
    const nameRegex = /^[A-Za-z][A-Za-z\s'-]*$/;
    if (!nameRegex.test(names)) {
      setRealTimeErrors(prev => ({ ...prev, firstNames: 'Must start with a letter. Only letters, spaces, apostrophes, and hyphens allowed. No numbers.' }));
      return false;
    }
    if (names.trim().length < 2) {
      setRealTimeErrors(prev => ({ ...prev, firstNames: 'First names must be at least 2 characters' }));
      return false;
    }
    setRealTimeErrors(prev => ({ ...prev, firstNames: '' }));
    return true;
  };

  const validateLastName = (name) => {
    if (!name.trim()) {
      setRealTimeErrors(prev => ({ ...prev, lastName: 'Last name is required' }));
      return false;
    }
    const nameRegex = /^[A-Za-z][A-Za-z\s'-]*$/;
    if (!nameRegex.test(name)) {
      setRealTimeErrors(prev => ({ ...prev, lastName: 'Must start with a letter. Only letters, spaces, apostrophes, and hyphens allowed. No numbers.' }));
      return false;
    }
    if (name.trim().length < 2) {
      setRealTimeErrors(prev => ({ ...prev, lastName: 'Last name must be at least 2 characters' }));
      return false;
    }
    setRealTimeErrors(prev => ({ ...prev, lastName: '' }));
    return true;
  };

  const handleChange = (e) => {
    const { name, value } = e.target;
    
    if (name === 'firstNames') {
      const formattedValue = formatName(value);
      const nameRegex = /^[A-Za-z][A-Za-z\s'-]*$/;
      if (value && !nameRegex.test(value)) {
        setRealTimeErrors(prev => ({ ...prev, firstNames: 'Must start with a letter. Only letters, spaces, apostrophes, and hyphens allowed.' }));
      } else {
        setRealTimeErrors(prev => ({ ...prev, firstNames: '' }));
      }
      setFormData(prev => ({ ...prev, [name]: formattedValue }));
      validateFirstNames(formattedValue);
    } else if (name === 'lastName') {
      const formattedValue = formatName(value);
      const nameRegex = /^[A-Za-z][A-Za-z\s'-]*$/;
      if (value && !nameRegex.test(value)) {
        setRealTimeErrors(prev => ({ ...prev, lastName: 'Must start with a letter. Only letters, spaces, apostrophes, and hyphens allowed.' }));
      } else {
        setRealTimeErrors(prev => ({ ...prev, lastName: '' }));
      }
      setFormData(prev => ({ ...prev, [name]: formattedValue }));
      validateLastName(formattedValue);
    } else if (name === 'initials') {
      setFormData(prev => ({ ...prev, [name]: value }));
      if (value) {
        validateInitialsField(value);
      } else {
        setRealTimeErrors(prev => ({ ...prev, initials: 'Initials are required' }));
      }
    } else if (name === 'registrationCode') {
      setFormData(prev => ({ ...prev, [name]: value }));
      if (value) {
        validateRegistrationCode(value);
      } else {
        setRealTimeErrors(prev => ({ ...prev, registrationCode: 'Registration code is required' }));
      }
    } else if (name === 'registrationNumber') {
      const formattedValue = formatRegistrationNumber(value);
      setFormData(prev => ({ ...prev, [name]: formattedValue }));
      validateRegistrationNumber(formattedValue);
    } else if (name === 'phone') {
      const digitsOnly = value.replace(/\D/g, '');
      if (digitsOnly.length <= 10) {
        setFormData(prev => ({ ...prev, [name]: digitsOnly }));
      }
      validatePhoneNumber(digitsOnly);
    } else {
      setFormData(prev => ({ ...prev, [name]: value }));
      
      if (name === 'email') {
        validateEmailFormat(value);
        validateEmailMatch(value, formData.confirmEmail);
      }
      if (name === 'confirmEmail') {
        validateEmailMatch(formData.email, value);
      }
      if (name === 'password') {
        if (formData.confirmPassword) {
          validatePasswordMatch(value, formData.confirmPassword);
        }
      }
      if (name === 'confirmPassword') {
        validatePasswordMatch(formData.password, value);
      }
    }
  };

  const handleInitialsBlur = () => {
    const formatted = formatInitials(formData.initials);
    if (formatted !== formData.initials) {
      setFormData(prev => ({ ...prev, initials: formatted }));
    }
    validateInitialsField(formatted);
  };

  const validateForm = () => {
    if (!formData.firstNames.trim()) {
      addToast('First names are required', 'error');
      return false;
    }
    if (formData.firstNames.length < 2) {
      addToast('First names must be at least 2 characters', 'error');
      return false;
    }

    if (!formData.lastName.trim()) {
      addToast('Last name is required', 'error');
      return false;
    }
    if (formData.lastName.length < 2) {
      addToast('Last name must be at least 2 characters', 'error');
      return false;
    }

    if (!formData.initials) {
      addToast('Initials are required', 'error');
      return false;
    }
    
    if (!isValidInitials(formData.initials)) {
      addToast('Initials must contain only letters (A-Z). No numbers or special characters.', 'error');
      return false;
    }

    if (!formData.registrationNumber) {
      addToast('HPCSA registration number is required', 'error');
      return false;
    }

    if (!isValidRegistrationNumber(formData.registrationNumber)) {
      addToast('Enter a valid HPCSA registration number (e.g. MP 0123456).', 'error');
      return false;
    }

    if (!formData.registrationCode) {
      addToast('Registration code is required', 'error');
      return false;
    }

    if (!formData.email) {
      addToast('Email address is required', 'error');
      return false;
    }
    
    const emailError = getEmailValidationError(formData.email);
    if (emailError) {
      addToast(emailError, 'error');
      return false;
    }
    
    if (formData.email !== formData.confirmEmail) {
      addToast('Email addresses do not match', 'error');
      return false;
    }

    if (!allPasswordRequirementsMet) {
      addToast('Please meet all password requirements', 'error');
      return false;
    }
    if (formData.password !== formData.confirmPassword) {
      addToast('Passwords do not match', 'error');
      return false;
    }

    const phoneRegex = /^0[6-8][0-9]{8}$/;
    if (!formData.phone) {
      addToast('Phone number is required', 'error');
      return false;
    }
    if (!phoneRegex.test(formData.phone)) {
      addToast('Please enter a valid South African phone number (e.g., 0712345678)', 'error');
      return false;
    }

    return true;
  };

  const handleSubmit = async (e) => {
    e.preventDefault();

    if (!validateForm()) {
      return;
    }

    setIsLoading(true);
    try {
      const codeCheck = await verifyRegistrationCode('ophthalmologist', formData.registrationCode);
      if (codeCheck.unavailable) {
        addToast(REGISTRATION_UNAVAILABLE_MESSAGE, 'error');
        return;
      }
      if (!codeCheck.valid) {
        setRealTimeErrors(prev => ({ ...prev, registrationCode: 'Invalid registration code' }));
        addToast('Invalid registration code. Please enter the code provided by DeepSight.', 'error');
        return;
      }

      const numberCheck = await isStaffIdentifierTaken('ophthalmologist', formData.registrationNumber);
      if (numberCheck.taken) {
        setRealTimeErrors(prev => ({ ...prev, registrationNumber: REGISTRATION_NUMBER_TAKEN_MESSAGE }));
        addToast(REGISTRATION_NUMBER_TAKEN_MESSAGE, 'error');
        return;
      }

      const formattedFirstNames = formatName(formData.firstNames);
      const formattedLastName = formatName(formData.lastName);
      const formattedInitials = formatInitials(formData.initials);
      const displayName = `Dr. ${formattedInitials} ${formattedLastName}`;

      // The database trigger checks the code again, creates profiles + ophthalmologists
      // and marks the account as pending approval.
      const { data: authData, error: authError } = await supabase.auth.signUp({
        email: formData.email,
        password: formData.password,
        options: {
          emailRedirectTo: getAppUrl('/verify-email'),
          data: {
            role: 'ophthalmologist',
            firstNames: formattedFirstNames,
            lastName: formattedLastName,
            initials: formattedInitials,
            displayName: displayName,
            phone: formData.phone,
            specialization: formData.specialization,
            registrationNumber: formData.registrationNumber.trim(),
            registrationCode: formData.registrationCode.trim()
          }
        }
      });

      if (authError) throw authError;

      const user = authData.user;
      if (!user || (Array.isArray(user.identities) && user.identities.length === 0)) {
        throw new Error('This email is already registered. Please sign in instead.');
      }

      if (authData.session) {
        await supabase.auth.signOut();
      }

      markCodeSent(formData.email);
      addToast(
        'Account created! Please verify your email. A DeepSight administrator will then check your registration number and approve your account.',
        'success'
      );
      navigate('/verify-email', { state: { email: formData.email, role: 'ophthalmologist', pendingApproval: true } });
    } catch (err) {
      try {
        await supabase.auth.signOut();
      } catch (_) {
        // ignore
      }
      addToast(getFriendlyErrorMessage(err, 'Unable to create account. Please try again.'), 'error');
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
        maxWidth: '550px',
        width: '100%',
        backgroundColor: 'white',
        borderRadius: '16px',
        padding: '2rem',
        boxShadow: '0 10px 30px rgba(0,0,0,0.1)',
      }}>
        <div style={{ textAlign: 'center', marginBottom: '1.5rem' }}>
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
            <FaUserMd size={30} color="white" />
          </div>
          <h2 style={{ color: '#2d3436', marginTop: '0.5rem' }}>Ophthalmologist Registration</h2>
          <p style={{ color: '#636e72' }}>Join DeepSight as an eye care specialist</p>
        </div>

        <form onSubmit={handleSubmit}>
          <div style={{ display: 'grid', gridTemplateColumns: '1fr 1fr', gap: '1rem', marginBottom: '1rem' }}>
            <div>
              <label style={{ display: 'block', marginBottom: '0.5rem', fontWeight: '600', color: '#2d3436' }}>First Names *</label>
              <input
                type="text"
                name="firstNames"
                value={formData.firstNames}
                onChange={handleChange}
                placeholder="e.g., John Michael"
                style={{ width: '100%', padding: '0.75rem', borderRadius: '8px', border: `1px solid ${realTimeErrors.firstNames ? '#f44336' : '#ddd'}`, fontSize: '1rem', boxSizing: 'border-box' }}
                required
              />
              {realTimeErrors.firstNames && (
                <div style={{ fontSize: '0.7rem', color: '#f44336', marginTop: '0.25rem', display: 'flex', alignItems: 'center', gap: '0.25rem' }}>
                  <FaTimesCircle size={12} /> {realTimeErrors.firstNames}
                </div>
              )}
            </div>
            <div>
              <label style={{ display: 'block', marginBottom: '0.5rem', fontWeight: '600', color: '#2d3436' }}>Last Name *</label>
              <input
                type="text"
                name="lastName"
                value={formData.lastName}
                onChange={handleChange}
                placeholder="e.g., Smith"
                style={{ width: '100%', padding: '0.75rem', borderRadius: '8px', border: `1px solid ${realTimeErrors.lastName ? '#f44336' : '#ddd'}`, fontSize: '1rem', boxSizing: 'border-box' }}
                required
              />
              {realTimeErrors.lastName && (
                <div style={{ fontSize: '0.7rem', color: '#f44336', marginTop: '0.25rem', display: 'flex', alignItems: 'center', gap: '0.25rem' }}>
                  <FaTimesCircle size={12} /> {realTimeErrors.lastName}
                </div>
              )}
            </div>
          </div>

          <div style={{ marginBottom: '1rem' }}>
            <label style={{ display: 'block', marginBottom: '0.5rem', fontWeight: '600', color: '#2d3436' }}>Initials *</label>
            <input
              type="text"
              name="initials"
              value={formData.initials}
              onChange={handleChange}
              onBlur={handleInitialsBlur}
              placeholder="e.g., JMS"
              style={{ 
                width: '100%', 
                padding: '0.75rem', 
                borderRadius: '8px', 
                border: `1px solid ${realTimeErrors.initials ? '#f44336' : '#ddd'}`, 
                fontSize: '1rem', 
                boxSizing: 'border-box' 
              }}
              required
            />
            {realTimeErrors.initials && (
              <div style={{ fontSize: '0.7rem', color: '#f44336', marginTop: '0.25rem', display: 'flex', alignItems: 'center', gap: '0.25rem' }}>
                <FaTimesCircle size={12} /> {realTimeErrors.initials}
              </div>
            )}
          </div>

          <div style={{ marginBottom: '1rem' }}>
            <label style={{ display: 'block', marginBottom: '0.5rem', fontWeight: '600', color: '#2d3436' }}>Email *</label>
            <input
              type="email"
              name="email"
              value={formData.email}
              onChange={handleChange}
              placeholder="e.g., john123@gmail.com"
              style={{ 
                width: '100%', 
                padding: '0.75rem', 
                borderRadius: '8px', 
                border: `1px solid ${realTimeErrors.emailFormat ? '#f44336' : '#ddd'}`, 
                fontSize: '1rem', 
                boxSizing: 'border-box' 
              }}
              required
            />
            {realTimeErrors.emailFormat && (
              <div style={{ fontSize: '0.7rem', color: '#f44336', marginTop: '0.25rem', display: 'flex', alignItems: 'center', gap: '0.25rem' }}>
                <FaTimesCircle size={12} /> {realTimeErrors.emailFormat}
              </div>
            )}
          </div>

          <div style={{ marginBottom: '1rem' }}>
            <label style={{ display: 'block', marginBottom: '0.5rem', fontWeight: '600', color: '#2d3436' }}>Confirm Email *</label>
            <input
              type="email"
              name="confirmEmail"
              value={formData.confirmEmail}
              onChange={handleChange}
              style={{ 
                width: '100%', 
                padding: '0.75rem', 
                borderRadius: '8px', 
                border: `1px solid ${realTimeErrors.emailMatch ? '#f44336' : (formData.confirmEmail && formData.email === formData.confirmEmail ? '#4caf50' : '#ddd')}`,
                fontSize: '1rem', 
                boxSizing: 'border-box' 
              }}
              required
            />
            {realTimeErrors.emailMatch && (
              <div style={{ fontSize: '0.7rem', color: '#f44336', marginTop: '0.25rem', display: 'flex', alignItems: 'center', gap: '0.25rem' }}>
                <FaTimesCircle size={12} /> {realTimeErrors.emailMatch}
              </div>
            )}
            {formData.confirmEmail && !realTimeErrors.emailMatch && formData.email === formData.confirmEmail && (
              <div style={{ fontSize: '0.7rem', color: '#4caf50', marginTop: '0.25rem', display: 'flex', alignItems: 'center', gap: '0.25rem' }}>
                <FaCheckCircle size={12} /> Emails match!
              </div>
            )}
          </div>

          <div style={{ marginBottom: '1rem' }}>
            <label style={{ display: 'block', marginBottom: '0.5rem', fontWeight: '600', color: '#2d3436' }}>Password *</label>
            <div style={{ position: 'relative' }}>
              <input
                type={showPassword ? 'text' : 'password'}
                name="password"
                value={formData.password}
                onChange={handleChange}
                style={{ width: '100%', padding: '0.75rem', borderRadius: '8px', border: `1px solid ${allPasswordRequirementsMet && formData.password ? '#4caf50' : '#ddd'}`, fontSize: '1rem', boxSizing: 'border-box', paddingRight: '40px' }}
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
            {formData.password && (
              <div style={{ marginTop: '0.5rem', padding: '0.5rem', backgroundColor: '#f8f9fa', borderRadius: '8px' }}>
                <div style={{ fontSize: '0.75rem', fontWeight: '600', marginBottom: '0.5rem', color: '#2d3436' }}>Password requirements:</div>
                {passwordStatus.map((req, index) => (
                  <div key={index} style={{ fontSize: '0.7rem', color: req.met ? '#4caf50' : '#999', marginBottom: '0.25rem', display: 'flex', alignItems: 'center', gap: '0.25rem' }}>
                    {req.met ? <FaCheckCircle size={10} /> : <span style={{ width: '10px', display: 'inline-block' }}>○</span>} {req.label}
                  </div>
                ))}
              </div>
            )}
          </div>

          <div style={{ marginBottom: '1rem' }}>
            <label style={{ display: 'block', marginBottom: '0.5rem', fontWeight: '600', color: '#2d3436' }}>Confirm Password *</label>
            <div style={{ position: 'relative' }}>
              <input
                type={showConfirmPassword ? 'text' : 'password'}
                name="confirmPassword"
                value={formData.confirmPassword}
                onChange={handleChange}
                style={{ 
                  width: '100%', 
                  padding: '0.75rem', 
                  borderRadius: '8px', 
                  border: `1px solid ${realTimeErrors.passwordMatch ? '#f44336' : (formData.confirmPassword && !realTimeErrors.passwordMatch && formData.password === formData.confirmPassword ? '#4caf50' : '#ddd')}`,
                  fontSize: '1rem', 
                  boxSizing: 'border-box', 
                  paddingRight: '40px' 
                }}
                required
              />
              <button
                type="button"
                onClick={() => setShowConfirmPassword(!showConfirmPassword)}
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
                {showConfirmPassword ? <FaEyeSlash /> : <FaEye />}
              </button>
            </div>
            {realTimeErrors.passwordMatch && (
              <div style={{ fontSize: '0.7rem', color: '#f44336', marginTop: '0.25rem', display: 'flex', alignItems: 'center', gap: '0.25rem' }}>
                <FaTimesCircle size={12} /> {realTimeErrors.passwordMatch}
              </div>
            )}
            {formData.confirmPassword && !realTimeErrors.passwordMatch && formData.password === formData.confirmPassword && (
              <div style={{ fontSize: '0.7rem', color: '#4caf50', marginTop: '0.25rem', display: 'flex', alignItems: 'center', gap: '0.25rem' }}>
                <FaCheckCircle size={12} /> Passwords match!
              </div>
            )}
          </div>

          <div style={{ marginBottom: '1rem' }}>
            <label style={{ display: 'block', marginBottom: '0.5rem', fontWeight: '600', color: '#2d3436' }}>Phone Number *</label>
            <input
              type="tel"
              name="phone"
              value={formData.phone}
              onChange={handleChange}
              placeholder="0712345678"
              maxLength="10"
              style={{ width: '100%', padding: '0.75rem', borderRadius: '8px', border: `1px solid ${realTimeErrors.phone && formData.phone ? '#f44336' : (formData.phone && !realTimeErrors.phone ? '#4caf50' : '#ddd')}`, fontSize: '1rem', boxSizing: 'border-box' }}
              required
            />
            {realTimeErrors.phone && (
              <div style={{ fontSize: '0.7rem', color: '#f44336', marginTop: '0.25rem', display: 'flex', alignItems: 'center', gap: '0.25rem' }}>
                <FaTimesCircle size={12} /> {realTimeErrors.phone}
              </div>
            )}
            {formData.phone && !realTimeErrors.phone && (
              <div style={{ fontSize: '0.7rem', color: '#4caf50', marginTop: '0.25rem', display: 'flex', alignItems: 'center', gap: '0.25rem' }}>
                <FaCheckCircle size={12} /> Valid phone number!
              </div>
            )}
          </div>

          <div style={{ marginBottom: '1rem' }}>
            <label style={{ display: 'block', marginBottom: '0.5rem', fontWeight: '600', color: '#2d3436' }}>
              HPCSA Registration Number *
            </label>
            <input
              type="text"
              name="registrationNumber"
              value={formData.registrationNumber}
              onChange={handleChange}
              placeholder="e.g., MP 0123456"
              maxLength="10"
              style={{
                width: '100%',
                padding: '0.75rem',
                borderRadius: '8px',
                border: `1px solid ${realTimeErrors.registrationNumber ? '#f44336' : (formData.registrationNumber ? '#4caf50' : '#ddd')}`,
                fontSize: '1rem',
                boxSizing: 'border-box'
              }}
              required
            />
            {realTimeErrors.registrationNumber && (
              <div style={{ fontSize: '0.7rem', color: '#f44336', marginTop: '0.25rem', display: 'flex', alignItems: 'center', gap: '0.25rem' }}>
                <FaTimesCircle size={12} /> {realTimeErrors.registrationNumber}
              </div>
            )}
          </div>

          <div style={{ marginBottom: '1rem' }}>
            <label style={{ display: 'block', marginBottom: '0.5rem', fontWeight: '600', color: '#2d3436' }}>
              🔐 Registration Code *
            </label>
            <input
              type="password"
              name="registrationCode"
              value={formData.registrationCode}
              onChange={handleChange}
              placeholder="Enter your registration code"
              style={{ 
                width: '100%', 
                padding: '0.75rem', 
                borderRadius: '8px', 
                border: `1px solid ${realTimeErrors.registrationCode ? '#f44336' : '#ddd'}`, 
                fontSize: '1rem', 
                boxSizing: 'border-box' 
              }}
              required
            />
            {realTimeErrors.registrationCode && (
              <div style={{ fontSize: '0.7rem', color: '#f44336', marginTop: '0.25rem', display: 'flex', alignItems: 'center', gap: '0.25rem' }}>
                <FaTimesCircle size={12} /> {realTimeErrors.registrationCode}
              </div>
            )}
          </div>

          <div style={{ marginBottom: '1rem' }}>
            <label style={{ display: 'block', marginBottom: '0.5rem', fontWeight: '600', color: '#2d3436' }}>Specialization *</label>
            <select
              name="specialization"
              value={formData.specialization}
              onChange={handleChange}
              style={{ width: '100%', padding: '0.75rem', borderRadius: '8px', border: '1px solid #ddd', fontSize: '1rem', boxSizing: 'border-box' }}
              required
            >
              {specializationOptions.map(option => (
                <option key={option.value} value={option.value}>{option.label}</option>
              ))}
            </select>
          </div>

          <button 
            type="submit" 
            disabled={isLoading}
            style={{
              width: '100%',
              padding: '0.75rem',
              backgroundColor: isLoading ? '#ccc' : deepSightBlue,
              color: 'white',
              border: 'none',
              borderRadius: '50px',
              cursor: isLoading ? 'not-allowed' : 'pointer',
              fontSize: '1rem',
              fontWeight: '600',
              marginTop: '1rem',
              transition: 'all 0.3s ease',
            }}
            onMouseOver={(e) => { if (!isLoading) e.target.style.backgroundColor = deepSightBlueDark; }}
            onMouseOut={(e) => { if (!isLoading) e.target.style.backgroundColor = deepSightBlue; }}
          >
            {isLoading ? 'Registering...' : 'Register as Ophthalmologist'}
          </button>
        </form>

        <div style={{ marginTop: '1rem', textAlign: 'center' }}>
          Already have an account? <Link to="/ophthalmologist-signin" style={{ color: deepSightBlue, textDecoration: 'none' }}>Sign In</Link>
        </div>
        
        <div style={{ marginTop: '1rem', textAlign: 'center' }}>
          <button onClick={() => navigate('/ophthalmologist-signin')} style={{ padding: '0.7rem 1.5rem', fontSize: '0.9rem', backgroundColor: 'transparent', color: deepSightBlue, border: `2px solid ${deepSightBlue}`, borderRadius: '50px', cursor: 'pointer', display: 'inline-flex', alignItems: 'center', gap: '0.5rem', transition: 'all 0.3s ease' }} onMouseOver={(e) => { e.target.style.backgroundColor = deepSightBlue; e.target.style.color = 'white'; }} onMouseOut={(e) => { e.target.style.backgroundColor = 'transparent'; e.target.style.color = deepSightBlue; }}>
            <FaArrowLeft size={12} /> Back to Sign In
          </button>
        </div>
      </div>
    </div>
  );
}
