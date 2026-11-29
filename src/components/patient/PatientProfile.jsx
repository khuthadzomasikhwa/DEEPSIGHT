import React, { useState, useEffect, useCallback } from 'react';
import { useNavigate } from 'react-router-dom';
import { useAuth } from '../../contexts/AuthProvider';
import { supabase } from '../../supabase/client';
import {
  FaUser,
  FaHospital,
  FaUsers,
  FaEdit,
  FaSave,
  FaList,
  FaTrash,
  FaPlus,
  FaEnvelope,
  FaKey,
  FaEye,
  FaEyeSlash,
  FaCheckCircle,
  FaTimesCircle,
  FaArrowLeft,
} from 'react-icons/fa';
import { getPasswordRequirementsStatus, allPasswordRequirementsMet } from '../../utils/passwordRules';
import { getEmailValidationError } from '../../utils/emailValidation';
import { getFriendlyErrorMessage } from '../../utils/friendlyMessages';
import { getAppUrl } from '../../utils/authRedirect';
import { markCodeSent, startEmailChangeVerification } from '../../utils/verificationCooldown';
import { isActiveBeneficiary, deactivateBeneficiary, beneficiaryDisplayName } from '../../utils/beneficiaries';
import { buildPatientDisplayName } from '../../utils/formatDisplayName';
import { useToast } from '../common/ToastContainer';
import ConfirmDialog from '../common/ConfirmDialog';

const RELATIONSHIP_OPTIONS = [
  'Spouse', 'Child', 'Parent', 'Sibling',
  'Grandparent', 'Other Relative', 'Custom...'
];

const emptyMedicalForm = {
  knownEyeConditions: '',
  diabetes: '',
  allergies: '',
  currentMedications: '',
  familyEyeHistory: '',
  insuranceProvider: '',
  insuranceNumber: '',
};

const medicalFormFromPatient = (person) => {
  if (!person) return { ...emptyMedicalForm };
  const raw = person.medical_history ?? person.medicalHistory;
  let packed = {};
  if (raw && String(raw).trim().startsWith('{')) {
    try {
      packed = JSON.parse(raw) || {};
    } catch (_) {
      packed = {};
    }
  } else if (raw) {
    packed = { knownEyeConditions: String(raw) };
  }
  return {
    ...emptyMedicalForm,
    ...packed,
    allergies: person.allergies ?? packed.allergies ?? '',
    currentMedications: person.current_medications ?? person.currentMedications ?? packed.currentMedications ?? '',
    insuranceProvider: person.insurance_provider ?? person.insuranceProvider ?? packed.insuranceProvider ?? '',
    insuranceNumber: person.insurance_number ?? person.insuranceNumber ?? packed.insuranceNumber ?? '',
  };
};

const medicalDbPayload = (form) => {
  const trimmed = trimMedicalForm(form);
  return {
    trimmed,
    row: {
      medical_history: JSON.stringify(trimmed),
      allergies: trimmed.allergies || null,
      current_medications: trimmed.currentMedications || null,
      insurance_provider: trimmed.insuranceProvider || null,
      insurance_number: trimmed.insuranceNumber || null,
      updated_at: new Date().toISOString(),
    },
  };
};

const personHasMedicalInfo = (person) =>
  Object.values(medicalFormFromPatient(person)).some((value) => String(value || '').trim());

const trimMedicalForm = (form) =>
  Object.fromEntries(
    Object.entries({ ...emptyMedicalForm, ...form }).map(([key, value]) => [key, String(value ?? '').trim()])
  );

const medicalFormsEqual = (a, b) => {
  const left = trimMedicalForm(a);
  const right = trimMedicalForm(b);
  return Object.keys(emptyMedicalForm).every((key) => left[key] === right[key]);
};

const emptyForm = {
  fullName: '',
  surname: '',
  birthYear: '',
  birthMonth: '',
  birthDay: '',
  relation: '',
  customRelation: '',
  contactNumber: '',
};

const NAME_REGEX = /^[A-Za-z][A-Za-z\s'-]*$/;
const SA_PHONE_REGEX = /^0[6-8][0-9]{8}$/;

const getNameFieldError = (value) => {
  if (!value) return '';
  if (/\d/.test(value)) return 'Numbers are not allowed in names.';
  if (!NAME_REGEX.test(value.trim())) {
    return 'Must start with a letter. Only letters, spaces, apostrophes, and hyphens allowed.';
  }
  if (value.trim().length < 2) return 'Must be at least 2 characters.';
  return '';
};

const capToTenDigits = (value) => {
  let digitCount = 0;
  return String(value || '')
    .split('')
    .filter((ch) => {
      if (/\d/.test(ch)) {
        if (digitCount >= 10) return false;
        digitCount += 1;
      }
      return true;
    })
    .join('');
};

const getPhoneFieldError = (value) => {
  if (!value) return '';
  if (/[A-Za-z]/.test(value)) {
    return 'Letters are not allowed. Enter a South African number (e.g. 0712345678).';
  }
  if (/\D/.test(value)) {
    return 'Only digits are allowed. Enter a South African number (e.g. 0712345678).';
  }
  const digits = String(value).replace(/\D/g, '');
  if (digits.length !== 10 || !SA_PHONE_REGEX.test(digits)) {
    return 'Enter a valid SA number (10 digits, e.g. 0712345678).';
  }
  return '';
};

const fieldHintStyle = {
  display: 'block',
  marginTop: '6px',
  fontSize: '0.75rem',
  color: '#e74c3c',
};

const inlineErrorStyle = {
  fontSize: '0.7rem',
  color: '#f44336',
  marginTop: '0.25rem',
  display: 'flex',
  alignItems: 'center',
  gap: '0.25rem',
};

const inlineOkStyle = {
  fontSize: '0.7rem',
  color: '#4caf50',
  marginTop: '0.25rem',
  display: 'flex',
  alignItems: 'center',
  gap: '0.25rem',
};

const FieldStatus = ({ error, ok }) => {
  if (error) {
    return (
      <div style={inlineErrorStyle}>
        <FaTimesCircle size={12} /> {error}
      </div>
    );
  }
  if (ok) {
    return (
      <div style={inlineOkStyle}>
        <FaCheckCircle size={12} /> {ok}
      </div>
    );
  }
  return null;
};

const phoneBorderColor = (value, error) => {
  if (error) return '#f44336';
  if (value && SA_PHONE_REGEX.test(value)) return '#4caf50';
  return '#e9ecef';
};

const digitsOnly = (value, maxLen) => String(value || '').replace(/\D/g, '').slice(0, maxLen);

const pad2 = (value) => {
  if (!value) return '';
  return value.length === 1 ? `0${value}` : value;
};

const getDateOfBirthError = (year, month, day, { requireComplete = true } = {}) => {
  const yRaw = String(year || '').trim();
  const mRaw = String(month || '').trim();
  const dRaw = String(day || '').trim();

  if (!yRaw || !mRaw || !dRaw) {
    return requireComplete ? 'Please enter a complete date of birth.' : '';
  }

  const y = Number(yRaw);
  const m = Number(mRaw);
  const d = Number(dRaw);
  const issues = [];

  if (!/^\d{4}$/.test(yRaw) || Number.isNaN(y)) {
    issues.push('Please enter a valid year.');
  }
  if (Number.isNaN(m) || m < 1 || m > 12) {
    issues.push('Please enter a valid month (01–12).');
  }
  if (Number.isNaN(d) || d < 1 || d > 31) {
    issues.push('Please enter a valid day (01–31).');
  }

  const today = new Date();
  today.setHours(23, 59, 59, 999);

  const monthValid = !Number.isNaN(m) && m >= 1 && m <= 12;
  const dayValid = !Number.isNaN(d) && d >= 1 && d <= 31;
  const yearValid = /^\d{4}$/.test(yRaw) && !Number.isNaN(y);

  if (yearValid && monthValid && dayValid) {
    const date = new Date(y, m - 1, d);
    if (date.getFullYear() !== y || date.getMonth() !== m - 1 || date.getDate() !== d) {
      issues.push('That date does not exist. Please enter a valid calendar date.');
    } else if (date > today) {
      issues.push('Date of birth cannot be in the future.');
    }
  } else if (yearValid && y > today.getFullYear()) {
    issues.push('Date of birth cannot be in the future.');
  }

  return issues.join(' ');
};

const composeDateOfBirth = (year, month, day) =>
  year.length === 4 && month.length === 2 && day.length === 2
    ? `${year}-${month}-${day}`
    : '';

const parseDobParts = (iso) => {
  if (!iso) return { birthYear: '', birthMonth: '', birthDay: '' };
  const [y = '', m = '', d = ''] = String(iso).slice(0, 10).split('-');
  return { birthYear: y, birthMonth: m, birthDay: d };
};

const formFromBeneficiary = (beneficiary) => {
  if (!beneficiary) return { ...emptyForm };
  const isCustom = !RELATIONSHIP_OPTIONS.includes(beneficiary.relation);
  return {
    fullName: beneficiary.fullName || '',
    surname: beneficiary.surname || '',
    ...parseDobParts(beneficiary.dateOfBirth),
    relation: isCustom ? 'Custom...' : (beneficiary.relation || ''),
    customRelation: isCustom ? (beneficiary.relation || '') : '',
    contactNumber: digitsOnly(beneficiary.contactNumber || '', 10),
  };
};

const beneficiaryFormsEqual = (a, b) => {
  const keys = ['fullName', 'surname', 'birthYear', 'birthMonth', 'birthDay', 'relation', 'customRelation', 'contactNumber'];
  return keys.every((key) => String(a?.[key] ?? '').trim() === String(b?.[key] ?? '').trim());
};

// Same name formatting as patient signup
const formatName = (name) => {
  if (!name) return '';
  const words = name.split(/[\s-]/);
  const formattedWords = words.map((word) => {
    if (word.length === 0) return word;
    if (word.includes("'")) {
      const parts = word.split("'");
      return parts
        .map((part) => part.charAt(0).toUpperCase() + part.slice(1).toLowerCase())
        .join("'");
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

const formatEachWord = (name) => formatName(name);

export default function PatientProfile() {
  const { currentUser, refreshUserData } = useAuth();
  const { addToast } = useToast();
  const navigate = useNavigate();
  const [patientData, setPatientData] = useState(null);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState('');
  const [editMode, setEditMode] = useState(false);
  const [formData, setFormData] = useState({});
  const [medicalForm, setMedicalForm] = useState(emptyMedicalForm);
  const [medicalFor, setMedicalFor] = useState('self');
  const [savingMedical, setSavingMedical] = useState(false);
  const [profilePhoneError, setProfilePhoneError] = useState('');
  const [updating, setUpdating] = useState(false);
  const [activeTab, setActiveTab] = useState('profile');
  const [beneficiaries, setBeneficiaries] = useState([]);
  const [beneficiariesLoading, setBeneficiariesLoading] = useState(false);
  const [deletingId, setDeletingId] = useState(null);

  const [beneficiaryForm, setBeneficiaryForm] = useState(emptyForm);
  const [showCustom, setShowCustom] = useState(false);
  const [isSubmittingBeneficiary, setIsSubmittingBeneficiary] = useState(false);
  const [beneficiarySuccess, setBeneficiarySuccess] = useState('');
  const [editBeneficiaryId, setEditBeneficiaryId] = useState(null);
  const [editBeneficiaryForm, setEditBeneficiaryForm] = useState(emptyForm);
  const [showCustomEdit, setShowCustomEdit] = useState(false);
  const [beneficiaryFieldErrors, setBeneficiaryFieldErrors] = useState({});
  const [editBeneficiaryFieldErrors, setEditBeneficiaryFieldErrors] = useState({});

  const [newEmail, setNewEmail] = useState('');
  const [confirmEmail, setConfirmEmail] = useState('');
  const [emailPassword, setEmailPassword] = useState('');
  const [showEmailPassword, setShowEmailPassword] = useState(false);
  const [emailBusy, setEmailBusy] = useState(false);
  const [emailMessage, setEmailMessage] = useState('');
  const [emailError, setEmailError] = useState('');

  const [oldPassword, setOldPassword] = useState('');
  const [newPassword, setNewPassword] = useState('');
  const [confirmNewPassword, setConfirmNewPassword] = useState('');
  const [showOldPassword, setShowOldPassword] = useState(false);
  const [showNewPassword, setShowNewPassword] = useState(false);
  const [showConfirmNewPassword, setShowConfirmNewPassword] = useState(false);
  const [passwordBusy, setPasswordBusy] = useState(false);
  const [passwordMessage, setPasswordMessage] = useState('');
  const [passwordError, setPasswordError] = useState('');
  const [showEmailForm, setShowEmailForm] = useState(false);
  const [showPasswordForm, setShowPasswordForm] = useState(false);
  const [confirmAction, setConfirmAction] = useState(null);

  const deepSightBlue = '#2c7da0';
  const deepSightBlueDark = '#1d5d7e';
  const deepSightRed = '#e74c3c';
  const deepSightOrange = '#f39c12';

  // Fetch patient profile
  useEffect(() => {
    const fetchProfile = async () => {
      try {
        if (!currentUser?.id) return;
        
        const { data: patientData, error: patientError } = await supabase
          .from('patients')
          .select('*')
          .eq('id', currentUser.id)
          .maybeSingle();

        if (!patientError && patientData) {
          setPatientData(patientData);
          setFormData(patientData);
          setMedicalForm(medicalFormFromPatient(patientData));
        } else {
          const { data: profileData, error: profileError } = await supabase
            .from('profiles')
            .select('*')
            .eq('id', currentUser.id)
            .maybeSingle();

          if (!profileError && profileData) {
            setPatientData(profileData);
            setFormData(profileData);
          } else {
            setError('We could not find your profile. Please sign out and sign in again.');
            addToast('We could not find your profile. Please sign out and sign in again.', 'error');
          }
        }
      } catch (err) {
        console.error(err);
        setError('Failed to load profile. Please try again later.');
        addToast('Failed to load profile. Please try again later.', 'error');
      } finally {
        setLoading(false);
      }
    };
    fetchProfile();
  }, [currentUser, addToast]);

  useEffect(() => {
    if (!currentUser) return;
    const params = new URLSearchParams(window.location.search);
    const claimedChange = params.get('email_changed') === '1';
    const expected = String(params.get('to') || '').toLowerCase().trim();
    const actual = String(currentUser.email || '').toLowerCase().trim();
    const pendingNew = String(currentUser.new_email || '').toLowerCase().trim();

    if (claimedChange) {
      try {
        window.history.replaceState({}, document.title, '/patient/profile');
      } catch (_) {
        // ignore
      }
    }

    if (pendingNew || (claimedChange && expected && actual !== expected)) {
      setShowEmailForm(true);
      setEmailMessage('');
      setEmailError(
        pendingNew
          ? `Your email is not updated yet. Enter the code sent to ${pendingNew}.`
          : 'Your email is not updated yet. Enter the code sent to your new address.'
      );
      if (claimedChange) {
        addToast('Email not updated yet. Confirm the code sent to your new address.', 'info');
      }
      return;
    }

    if (!claimedChange) return;
    if (expected && actual === expected) {
      addToast('Your email has been verified and updated.', 'success');
      setEmailMessage('Your email has been verified and updated.');
      setEmailError('');
      setNewEmail('');
      setConfirmEmail('');
      setEmailPassword('');
      setShowEmailForm(false);
      if (refreshUserData) {
        refreshUserData();
      }
    }
  }, [currentUser, refreshUserData, addToast]);

  const fetchBeneficiaries = useCallback(async () => {
    if (!currentUser) return;
    setBeneficiariesLoading(true);
    setError('');
    try {
      const { data, error } = await supabase
        .from('beneficiaries')
        .select('*')
        .eq('uid', currentUser.id)
        .order('full_name', { ascending: true });

      if (error) throw error;

      // DB columns are snake_case; map to the camelCase shape the UI expects
      const mapped = (data || [])
        .filter(isActiveBeneficiary)
        .map((b) => ({
        id: b.id,
        uid: b.uid,
        fullName: b.full_name,
        surname: b.surname,
        dateOfBirth: b.date_of_birth,
        relation: b.relation,
        gender: b.gender,
        address: b.address,
        medicalHistory: b.medical_history,
        allergies: b.allergies,
        currentMedications: b.current_medications,
        insuranceProvider: b.insurance_provider,
        insuranceNumber: b.insurance_number,
        contactNumber: b.contact_number,
        createdAt: b.created_at,
        updatedAt: b.updated_at,
      }));
      setBeneficiaries(mapped);
    } catch (err) {
      console.error('Error fetching beneficiaries:', err);
      setError('Failed to load beneficiaries.');
      addToast('Failed to load beneficiaries.', 'error');
    } finally {
      setBeneficiariesLoading(false);
    }
  }, [currentUser, addToast]);

  useEffect(() => {
    fetchBeneficiaries();
  }, [fetchBeneficiaries]);

  useEffect(() => {
    if (medicalFor === 'self') return;
    const stillThere = beneficiaries.some((b) => String(b.id) === String(medicalFor));
    if (!stillThere) {
      setMedicalFor('self');
      setMedicalForm(medicalFormFromPatient(patientData));
    }
  }, [beneficiaries, medicalFor, patientData]);

  const restoreProfileForm = () => {
    if (!patientData) return;
    const phone = digitsOnly(patientData.phone, 10);
    setFormData({
      ...patientData,
      phone,
      address: patientData.address || '',
    });
    setProfilePhoneError(getPhoneFieldError(phone));
  };

  const currentMedicalPerson = () => {
    if (medicalFor === 'self') return patientData;
    return beneficiaries.find((b) => String(b.id) === String(medicalFor)) || null;
  };

  const restoreMedicalForm = () => {
    setMedicalForm(medicalFormFromPatient(currentMedicalPerson()));
  };

  const selectMedicalPerson = (nextId, { openTab = false } = {}) => {
    const next = String(nextId || 'self');
    if (next !== String(medicalFor)) {
      if (!medicalFormsEqual(medicalForm, medicalFormFromPatient(currentMedicalPerson()))) {
        addToast('Save or cancel medical changes first.', 'error');
        return;
      }
      const nextPerson = next === 'self'
        ? patientData
        : beneficiaries.find((b) => String(b.id) === next) || null;
      if (next !== 'self' && !nextPerson) {
        addToast('That beneficiary could not be found.', 'error');
        return;
      }
      setMedicalFor(next);
      setMedicalForm(medicalFormFromPatient(nextPerson));
    }
    if (openTab) setActiveTab('medical');
  };

  const handleChange = (e) => {
    const { name, value } = e.target;
    if (name !== 'phone' && name !== 'address') return;
    if (name === 'phone') {
      const nextValue = digitsOnly(value, 10);
      setFormData((prev) => ({ ...prev, phone: nextValue }));
      setProfilePhoneError(getPhoneFieldError(nextValue));
      return;
    }
    setFormData((prev) => ({ ...prev, address: value }));
  };

  const handleBeneficiaryChange = (e, isEdit = false) => {
    const { name, value } = e.target;
    setError('');
    const showCustomRel = value === 'Custom...';

    const applyUpdate = (updater) => {
      if (isEdit) setEditBeneficiaryForm(updater);
      else setBeneficiaryForm(updater);
    };

    if (name === 'relation') {
      if (isEdit) setShowCustomEdit(showCustomRel);
      else setShowCustom(showCustomRel);
      applyUpdate((prev) => ({
        ...prev,
        relation: showCustomRel ? '' : value,
      }));
      return;
    }

    if (name === 'fullName' || name === 'surname') {
      const nextValue = /\d/.test(value) ? value : formatName(value);
      applyUpdate((prev) => ({ ...prev, [name]: nextValue }));
      const setter = isEdit ? setEditBeneficiaryFieldErrors : setBeneficiaryFieldErrors;
      setter((prev) => ({ ...prev, [name]: getNameFieldError(nextValue) }));
      return;
    }

    if (name === 'contactNumber') {
      const nextValue = capToTenDigits(value);
      applyUpdate((prev) => ({ ...prev, contactNumber: nextValue }));
      const setter = isEdit ? setEditBeneficiaryFieldErrors : setBeneficiaryFieldErrors;
      setter((prev) => ({
        ...prev,
        contactNumber: getPhoneFieldError(nextValue),
      }));
      return;
    }

    if (name === 'birthYear' || name === 'birthMonth' || name === 'birthDay') {
      const nextPart = digitsOnly(value, name === 'birthYear' ? 4 : 2);
      applyUpdate((prev) => {
        const next = { ...prev, [name]: nextPart };
        const setter = isEdit ? setEditBeneficiaryFieldErrors : setBeneficiaryFieldErrors;
        setter((errs) => ({
          ...errs,
          dob: getDateOfBirthError(next.birthYear, next.birthMonth, next.birthDay, { requireComplete: false }),
        }));
        return next;
      });
      return;
    }

    applyUpdate((prev) => ({ ...prev, [name]: value }));
  };

  const handleBeneficiaryDateBlur = (field, isEdit = false) => {
    const pad = (prev) => {
      const next = {
        ...prev,
        [field]: prev[field] ? pad2(prev[field]) : prev[field],
      };
      const setter = isEdit ? setEditBeneficiaryFieldErrors : setBeneficiaryFieldErrors;
      setter((errs) => ({
        ...errs,
        dob: getDateOfBirthError(next.birthYear, next.birthMonth, next.birthDay, { requireComplete: false }),
      }));
      return next;
    };
    if (isEdit) setEditBeneficiaryForm(pad);
    else setBeneficiaryForm(pad);
  };

  const validateBeneficiaryForm = ({
    fullName,
    surname,
    birthYear,
    birthMonth,
    birthDay,
    relation,
    customRelation,
    contactNumber,
  }, isEdit = false) => {
    const setter = isEdit ? setEditBeneficiaryFieldErrors : setBeneficiaryFieldErrors;
    const nameErrors = {
      fullName: getNameFieldError(fullName) || (!fullName.trim() ? 'First names are required.' : ''),
      surname: getNameFieldError(surname) || (!surname.trim() ? 'Last name is required.' : ''),
    };
    if (!fullName.trim()) nameErrors.fullName = 'First names are required.';
    if (!surname.trim()) nameErrors.surname = 'Last name is required.';
    setter((prev) => ({
      ...prev,
      fullName: nameErrors.fullName,
      surname: nameErrors.surname,
      contactNumber: contactNumber ? getPhoneFieldError(contactNumber) : '',
      dob: getDateOfBirthError(birthYear, birthMonth, birthDay),
    }));

    if (!fullName.trim() || !surname.trim()) {
      addToast('Please fill in First Names and Last Name.', 'error');
      return false;
    }
    if (nameErrors.fullName) {
      addToast(nameErrors.fullName, 'error');
      return false;
    }
    if (nameErrors.surname) {
      addToast(nameErrors.surname, 'error');
      return false;
    }
    const dobError = getDateOfBirthError(birthYear, birthMonth, birthDay);
    if (dobError) {
      addToast(dobError, 'error');
      return false;
    }
    if ((!relation && !customRelation.trim()) || (relation === 'Custom...' && !customRelation.trim())) {
      addToast('Please specify the relationship.', 'error');
      return false;
    }
    if (contactNumber && !SA_PHONE_REGEX.test(contactNumber)) {
      addToast('Please enter a valid South African phone number (e.g., 0712345678).', 'error');
      return false;
    }
    return true;
  };

  const resetBeneficiaryForm = (isEdit = false) => {
    if (isEdit) {
      setEditBeneficiaryId(null);
      setEditBeneficiaryForm(emptyForm);
      setShowCustomEdit(false);
    } else {
      setBeneficiaryForm(emptyForm);
      setShowCustom(false);
    }
  };

  const submitBeneficiary = async (data, isEdit = false) => {
    if (!currentUser) {
      addToast('You must be logged in to add a beneficiary.', 'error');
      return;
    }
    if (!validateBeneficiaryForm(data, isEdit)) return;

    setIsSubmittingBeneficiary(true);
    setError('');
    try {
      const formattedFullName = formatEachWord(data.fullName);
      const formattedSurname = formatEachWord(data.surname);
      
      // Payload sent to Supabase must match the DB's snake_case column names
      const beneficiaryData = {
        uid: currentUser.id,
        full_name: formattedFullName,
        surname: formattedSurname,
        date_of_birth: composeDateOfBirth(data.birthYear, data.birthMonth, data.birthDay),
        relation: (isEdit ? (showCustomEdit ? data.customRelation : data.relation) : (showCustom ? data.customRelation : data.relation)).trim(),
        contact_number: digitsOnly(data.contactNumber, 10) || '',
        updated_at: new Date().toISOString()
      };

      if (isEdit) {
        const { data: updatedRow, error } = await supabase
          .from('beneficiaries')
          .update(beneficiaryData)
          .eq('id', editBeneficiaryId)
          .eq('uid', currentUser.id)
          .select('id')
          .maybeSingle();

        if (error) throw error;
        if (!updatedRow) throw new Error('Beneficiary not found for this account.');
        resetBeneficiaryForm(true);
      } else {
        beneficiaryData.created_at = new Date().toISOString();
        const { error } = await supabase
          .from('beneficiaries')
          .insert(beneficiaryData);

        if (error) throw error;
        resetBeneficiaryForm();
      }
      setBeneficiarySuccess(`Beneficiary ${isEdit ? 'updated' : 'added'} successfully!`);
      addToast(`Beneficiary ${isEdit ? 'updated' : 'added'} successfully!`, 'success');
      setConfirmAction(null);
      await fetchBeneficiaries();
      setTimeout(() => setBeneficiarySuccess(''), 3000);
    } catch (err) {
      console.error(err);
      setConfirmAction(null);
      const message = getFriendlyErrorMessage(err, `Failed to ${isEdit ? 'update' : 'add'} beneficiary. Please try again.`);
      setError(message);
      addToast(message, 'error');
    } finally {
      setIsSubmittingBeneficiary(false);
    }
  };

  const handleBeneficiarySubmit = (e) => {
    e.preventDefault();
    if (!validateBeneficiaryForm(beneficiaryForm)) return;
    setConfirmAction({ type: 'addBeneficiary' });
  };

  const closeConfirmDialog = () => {
    if (updating || emailBusy || passwordBusy || isSubmittingBeneficiary || deletingId || savingMedical) return;
    setConfirmAction(null);
  };

  const requestMedicalSave = () => {
    const forBeneficiary = medicalFor !== 'self';
    if (!String(medicalForm.diabetes || '').trim()) {
      addToast(
        forBeneficiary
          ? 'Please select whether this person has diabetes.'
          : 'Please select whether you have diabetes.',
        'error'
      );
      return;
    }
    if (medicalFormsEqual(medicalForm, medicalFormFromPatient(currentMedicalPerson()))) {
      addToast('Change the medical information before saving.', 'error');
      return;
    }
    setConfirmAction({ type: 'medical' });
  };

  const saveMedical = async () => {
    if (!currentUser || savingMedical) return;
    const forBeneficiary = medicalFor !== 'self';
    const person = currentMedicalPerson();
    if (!String(medicalForm.diabetes || '').trim()) {
      addToast(
        forBeneficiary
          ? 'Please select whether this person has diabetes.'
          : 'Please select whether you have diabetes.',
        'error'
      );
      return;
    }
    if (medicalFormsEqual(medicalForm, medicalFormFromPatient(person))) {
      addToast('Change the medical information before saving.', 'error');
      setConfirmAction(null);
      return;
    }
    if (forBeneficiary && !person?.id) {
      addToast('That beneficiary could not be found.', 'error');
      setConfirmAction(null);
      return;
    }
    setSavingMedical(true);
    setError('');
    const { trimmed, row } = medicalDbPayload(medicalForm);
    try {
      if (forBeneficiary) {
        const saveBeneficiaryMedical = (payload) =>
          supabase
            .from('beneficiaries')
            .update(payload)
            .eq('id', person.id)
            .eq('uid', currentUser.id)
            .select('id')
            .maybeSingle();
        let { data, error } = await saveBeneficiaryMedical(row);
        if (error && /insurance_/i.test(String(error.message || ''))) {
          const withoutInsurance = { ...row };
          delete withoutInsurance.insurance_provider;
          delete withoutInsurance.insurance_number;
          ({ data, error } = await saveBeneficiaryMedical(withoutInsurance));
        }
        if (error) throw error;
        if (!data) throw new Error('Beneficiary not found for this account.');
        setBeneficiaries((prev) =>
          prev.map((b) =>
            String(b.id) === String(person.id)
              ? {
                  ...b,
                  medicalHistory: row.medical_history,
                  allergies: row.allergies,
                  currentMedications: row.current_medications,
                  insuranceProvider: row.insurance_provider,
                  insuranceNumber: row.insurance_number,
                }
              : b
          )
        );
      } else {
        const { data, error } = await supabase
          .from('patients')
          .update(row)
          .eq('id', currentUser.id)
          .select('id')
          .maybeSingle();
        if (error) throw error;
        if (!data) throw new Error('Patient record not found.');
        setPatientData((prev) => ({ ...prev, ...row }));
      }
      setMedicalForm(trimmed);
      setConfirmAction(null);
      addToast(
        forBeneficiary
          ? 'Medical information saved. Your ophthalmologist will see it on this beneficiary\'s card.'
          : 'Medical information saved. Your ophthalmologist can now see it.',
        'success'
      );
    } catch (err) {
      console.error(err);
      const message = getFriendlyErrorMessage(err, 'Failed to save medical information. Please try again.');
      setError(message);
      addToast(message, 'error');
    } finally {
      setSavingMedical(false);
    }
  };

  const saveProfile = async () => {
    setUpdating(true);
    setError('');
    try {
      const updatedData = {
        phone: digitsOnly(formData.phone, 10),
        address: formData.address,
        updated_at: new Date().toISOString()
      };

      const { error: patientError } = await supabase
        .from('patients')
        .update(updatedData)
        .eq('id', currentUser.id);

      if (patientError) throw patientError;

      setPatientData(prev => ({ ...prev, ...updatedData }));
      setFormData(prev => ({ ...prev, ...updatedData }));
      setEditMode(false);
      setConfirmAction(null);
      
      if (refreshUserData) {
        await refreshUserData();
      }
      
      addToast('Profile updated successfully!', 'success', 3000);
    } catch (err) {
      console.error(err);
      setError('Failed to update profile. Please try again.');
      addToast('Failed to update profile. Please try again.', 'error');
    } finally {
      setUpdating(false);
    }
  };

  const sendEmailChange = async () => {
    const nextEmail = String(newEmail || '').trim().toLowerCase();
    setEmailBusy(true);
    try {
      const { error: verifyError } = await supabase.auth.signInWithPassword({
        email: currentUser.email,
        password: emailPassword,
      });
      if (verifyError) {
        setEmailError('Current password is incorrect.');
        addToast('Current password is incorrect.', 'error');
        setConfirmAction(null);
        return;
      }

      const { error } = await supabase.auth.updateUser(
        { email: nextEmail },
        { emailRedirectTo: getAppUrl('/verify-email') }
      );
      if (error) throw error;
      markCodeSent(nextEmail);
      startEmailChangeVerification(nextEmail, '/patient/profile', currentUser?.email);
      setConfirmAction(null);
      setEmailPassword('');
      addToast(`A verification code was sent to ${nextEmail}.`, 'success');
      navigate('/verify-email', {
        replace: true,
        state: {
          email: nextEmail,
          currentEmail: currentUser?.email,
          role: 'patient',
          mode: 'email_change',
          returnTo: '/patient/profile',
        },
      });
      return;
    } catch (err) {
      setEmailError(getFriendlyErrorMessage(err, 'Unable to start the email change. Please try again.'));
      addToast(getFriendlyErrorMessage(err, 'Unable to start the email change. Please try again.'), 'error');
      setConfirmAction(null);
    } finally {
      setEmailBusy(false);
    }
  };

  const applyPasswordChange = async () => {
    setPasswordBusy(true);
    try {
      const { error: verifyError } = await supabase.auth.signInWithPassword({
        email: currentUser.email,
        password: oldPassword,
      });
      if (verifyError) {
        setPasswordError('Current password is incorrect.');
        addToast('Current password is incorrect.', 'error');
        setConfirmAction(null);
        return;
      }

      const { error } = await supabase.auth.updateUser({ password: newPassword });
      if (error) throw error;

      setPasswordMessage('Password changed successfully.');
      addToast('Password changed successfully.', 'success');
      setOldPassword('');
      setNewPassword('');
      setConfirmNewPassword('');
      setConfirmAction(null);
    } catch (err) {
      setPasswordError(getFriendlyErrorMessage(err, 'Unable to change password. Please try again.'));
      addToast(getFriendlyErrorMessage(err, 'Unable to change password. Please try again.'), 'error');
      setConfirmAction(null);
    } finally {
      setPasswordBusy(false);
    }
  };

  const handleDeleteBeneficiary = async () => {
    const target = confirmAction?.beneficiary;
    if (!target?.id) return;

    const id = target.id;
    setDeletingId(id);
    setError('');
    try {
      const { data, error } = await deactivateBeneficiary(id, currentUser.id);

      if (error) throw error;
      if (!data) throw new Error('Beneficiary not found for this account.');
      if (editBeneficiaryId === id) resetBeneficiaryForm(true);
      setConfirmAction(null);
      await fetchBeneficiaries();
      setBeneficiarySuccess('Beneficiary deactivated. Existing records have been kept.');
      addToast('Beneficiary deactivated. Existing records have been kept.', 'success');
      setTimeout(() => setBeneficiarySuccess(''), 3000);
    } catch (err) {
      console.error('Error deactivating beneficiary:', err);
      setConfirmAction(null);
      const message = getFriendlyErrorMessage(err, 'We could not remove this beneficiary right now. Please try again later.');
      setError(message);
      addToast(message, 'error');
    } finally {
      setDeletingId(null);
    }
  };

  const handleSubmit = (e) => {
    e.preventDefault();
    setError('');
    const phone = digitsOnly(formData.phone, 10);
    const phoneError = phone
      ? getPhoneFieldError(phone)
      : 'Phone number is required.';
    setFormData((prev) => ({ ...prev, phone }));
    setProfilePhoneError(phoneError);
    if (phoneError) {
      addToast(phoneError === 'Phone number is required.'
        ? 'Please enter a valid South African phone number (e.g., 0712345678).'
        : phoneError, 'error');
      return;
    }
    if (!profileHasChanges) {
      addToast('Change your phone number or address before saving.', 'error');
      return;
    }
    setConfirmAction({ type: 'profile' });
  };

  const handleEmailChange = (e) => {
    e.preventDefault();
    setEmailError('');
    setEmailMessage('');

    const nextEmail = String(newEmail || '').trim().toLowerCase();
    const nextConfirm = String(confirmEmail || '').trim().toLowerCase();
    const currentEmail = String(currentUser?.email || '').trim().toLowerCase();

    const formatError = getEmailValidationError(nextEmail);
    if (formatError) {
      addToast(formatError, 'error');
      return;
    }
    if (nextEmail === currentEmail) {
      addToast('That is already your current email address.', 'error');
      return;
    }
    if (nextEmail !== nextConfirm) {
      addToast('New email and confirmation do not match.', 'error');
      return;
    }
    if (!emailPassword) {
      addToast('Enter your current password to confirm this change.', 'error');
      return;
    }

    setConfirmAction({ type: 'email' });
  };

  const handlePasswordChange = (e) => {
    e.preventDefault();
    setPasswordError('');
    setPasswordMessage('');

    if (!oldPassword) {
      addToast('Please enter your current password.', 'error');
      return;
    }
    if (!allPasswordRequirementsMet(newPassword)) {
      addToast('New password does not meet all the requirements.', 'error');
      return;
    }
    if (newPassword === oldPassword) {
      addToast('New password must be different from your current password.', 'error');
      return;
    }
    if (!confirmNewPassword) {
      addToast('Please confirm your new password.', 'error');
      return;
    }
    if (newPassword !== confirmNewPassword) {
      addToast('New password and confirmation do not match.', 'error');
      return;
    }

    setConfirmAction({ type: 'password' });
  };

  const runConfirmedAction = () => {
    switch (confirmAction?.type) {
      case 'profile':
        return saveProfile();
      case 'email':
        return sendEmailChange();
      case 'password':
        return applyPasswordChange();
      case 'medical':
        return saveMedical();
      case 'addBeneficiary':
        return submitBeneficiary(beneficiaryForm, false);
      case 'editBeneficiary':
        return submitBeneficiary(editBeneficiaryForm, true);
      case 'deactivate':
        return handleDeleteBeneficiary();
      default:
        return null;
    }
  };

  const formatDate = (dateString) => {
    if (!dateString) return 'Not specified';
    const options = { year: 'numeric', month: 'long', day: 'numeric' };
    return new Date(dateString).toLocaleDateString(undefined, options);
  };

  const calculateAge = (dateOfBirth) => {
    if (!dateOfBirth) return 'N/A';
    const birthDate = new Date(dateOfBirth);
    const today = new Date();
    let age = today.getFullYear() - birthDate.getFullYear();
    const monthDiff = today.getMonth() - birthDate.getMonth();
    if (monthDiff < 0 || (monthDiff === 0 && today.getDate() < birthDate.getDate())) age--;
    return age;
  };

  if (loading)
    return (
      <div style={{
        minHeight: '100vh',
        background: `linear-gradient(135deg, ${deepSightBlue} 0%, ${deepSightBlueDark} 100%)`,
        padding: '20px',
        display: 'flex',
        alignItems: 'center',
        justifyContent: 'center'
      }}>
        <div style={{ textAlign: 'center', color: 'white' }}>
          <div style={{ 
            width: '50px', 
            height: '50px', 
            border: '5px solid #fff', 
            borderTopColor: 'transparent', 
            borderRadius: '50%', 
            animation: 'spin 1s linear infinite', 
            margin: '0 auto 20px' 
          }}></div>
          <p style={{ fontSize: '18px', fontWeight: '600' }}>Loading your profile...</p>
        </div>
        <style>{`
          @keyframes spin {
            0% { transform: rotate(0deg); }
            100% { transform: rotate(360deg); }
          }
        `}</style>
      </div>
    );

  const containerStyle = {
    minHeight: '100vh',
    background: '#f0f4f8',
    padding: '20px'
  };
  
  const pageWrapStyle = {
    maxWidth: '1200px',
    margin: '0 auto',
  };

  const mainCardStyle = {
    backgroundColor: 'white',
    borderRadius: '16px',
    boxShadow: '0 8px 30px rgba(0,0,0,0.08)',
    overflow: 'hidden'
  };

  const backButtonStyle = {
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
  };

  const headerStyle = {
    background: `linear-gradient(135deg, ${deepSightBlue} 0%, ${deepSightBlueDark} 100%)`,
    color: 'white',
    padding: '30px',
    textAlign: 'center'
  };

  const tabsStyle = {
    display: 'flex',
    backgroundColor: '#f8f9fa',
    borderBottom: '1px solid #dee2e6',
    overflowX: 'auto'
  };

  const tabStyle = (isActive) => ({
    flex: '1',
    padding: '15px 20px',
    border: 'none',
    backgroundColor: isActive ? 'white' : 'transparent',
    color: isActive ? deepSightBlue : '#6c757d',
    fontWeight: isActive ? '600' : '400',
    cursor: 'pointer',
    borderBottom: isActive ? `3px solid ${deepSightBlue}` : '3px solid transparent',
    transition: 'all 0.3s ease',
    minWidth: '120px'
  });

  const contentStyle = {
    padding: '30px'
  };

  const cardStyle = {
    backgroundColor: 'white',
    borderRadius: '12px',
    padding: '25px',
    marginBottom: '20px',
    boxShadow: '0 2px 10px rgba(0,0,0,0.05)',
    border: '1px solid #e9ecef'
  };

  const sectionTitleStyle = {
    fontSize: '20px',
    fontWeight: '600',
    color: '#2c3e50',
    marginBottom: '20px',
    display: 'flex',
    alignItems: 'center',
    gap: '10px'
  };

  const inputStyle = {
    width: '100%',
    padding: '12px 16px',
    border: '2px solid #e9ecef',
    borderRadius: '8px',
    fontSize: '14px',
    transition: 'all 0.3s ease',
    boxSizing: 'border-box'
  };

  const lockedInputStyle = {
    ...inputStyle,
    backgroundColor: '#e9ecef',
    cursor: 'not-allowed',
    color: '#6c757d',
  };

  const buttonStyle = {
    padding: '12px 24px',
    backgroundColor: deepSightBlue,
    color: 'white',
    border: 'none',
    borderRadius: '8px',
    cursor: 'pointer',
    fontSize: '14px',
    fontWeight: '500',
    transition: 'all 0.3s ease',
    marginRight: '10px'
  };

  const secondaryButtonStyle = {
    padding: '12px 24px',
    backgroundColor: 'transparent',
    color: deepSightBlue,
    border: `2px solid ${deepSightBlue}`,
    borderRadius: '8px',
    cursor: 'pointer',
    fontSize: '14px',
    fontWeight: '500',
    transition: 'all 0.3s ease',
    marginRight: '10px'
  };

  const errorMessageStyle = {
    backgroundColor: '#f8d7da',
    color: '#721c24',
    padding: '12px 20px',
    borderRadius: '8px',
    marginBottom: '20px',
    border: '1px solid #f5c6cb'
  };

  const beneficiaryCardStyle = {
    padding: '20px',
    border: '1px solid #e9ecef',
    borderRadius: '12px',
    backgroundColor: '#f8f9fa',
    transition: 'all 0.3s ease'
  };

  const emptyStateStyle = {
    textAlign: 'center',
    padding: '40px 20px',
    color: '#6c757d',
    backgroundColor: '#f8f9fa',
    borderRadius: '12px',
    border: '2px dashed #dee2e6'
  };

  const successMessageStyle = {
    backgroundColor: '#d4edda',
    color: '#155724',
    padding: '12px 20px',
    borderRadius: '8px',
    marginBottom: '20px',
    border: '1px solid #c3e6cb'
  };

  const confirmBusy = updating || emailBusy || passwordBusy || isSubmittingBeneficiary || !!deletingId || savingMedical;
  const savedPhone = digitsOnly(patientData?.phone, 10);
  const currentPhone = digitsOnly(formData.phone, 10);
  const savedAddress = String(patientData?.address || '').trim();
  const currentAddress = String(formData.address || '').trim();
  const profileHasChanges = currentPhone !== savedPhone || currentAddress !== savedAddress;
  const emailFormReady =
    !!newEmail.trim() &&
    !!confirmEmail.trim() &&
    !!emailPassword &&
    !getEmailValidationError(newEmail) &&
    confirmEmail.trim().toLowerCase() === newEmail.trim().toLowerCase() &&
    newEmail.trim().toLowerCase() !== String(currentUser?.email || '').trim().toLowerCase();
  const passwordFormReady =
    !!oldPassword &&
    allPasswordRequirementsMet(newPassword) &&
    confirmNewPassword === newPassword &&
    newPassword !== oldPassword;
  const selectedMedicalPerson = currentMedicalPerson();
  const savedMedicalForm = medicalFormFromPatient(selectedMedicalPerson);
  const medicalHasChanges = !medicalFormsEqual(medicalForm, savedMedicalForm);
  const medicalDiabetesChosen = String(medicalForm.diabetes || '').trim() !== '';
  const canSaveMedical = medicalDiabetesChosen && medicalHasChanges && !savingMedical;
  const medicalIsBeneficiary = medicalFor !== 'self';
  const accountHolderName = buildPatientDisplayName(patientData) || 'You';
  const medicalPersonName = medicalIsBeneficiary
    ? beneficiaryDisplayName(selectedMedicalPerson, 'this beneficiary')
    : accountHolderName;
  const editingBeneficiary = beneficiaries.find((b) => String(b.id) === String(editBeneficiaryId));
  const beneficiaryHasChanges =
    !!editBeneficiaryId && !beneficiaryFormsEqual(editBeneficiaryForm, formFromBeneficiary(editingBeneficiary));
  const identitySupportNote = (
    <p style={{
      margin: '0 0 20px 0',
      padding: '12px 14px',
      backgroundColor: '#eef7fb',
      border: '1px solid #c5e4f1',
      borderRadius: '8px',
      color: '#1d5d7e',
      fontSize: '14px',
      lineHeight: 1.5,
    }}>
      To correct your title, names, initials, date of birth or gender, please contact DeepSight support at{' '}
      <a href="mailto:deepsight.support@gmail.com" style={{ color: deepSightBlue, fontWeight: 700 }}>
        deepsight.support@gmail.com
      </a>
      . You can update your phone number and address here.
    </p>
  );
  const pendingEmail = String(newEmail || '').trim().toLowerCase();
  const addName = `${formatEachWord(beneficiaryForm.fullName)} ${formatEachWord(beneficiaryForm.surname)}`.trim();
  const editName = `${formatEachWord(editBeneficiaryForm.fullName)} ${formatEachWord(editBeneficiaryForm.surname)}`.trim();
  const deactivateTarget = confirmAction?.beneficiary;
  const deactivateName = deactivateTarget
    ? `${formatEachWord(deactivateTarget.fullName)} ${formatEachWord(deactivateTarget.surname)}`.trim()
    : '';

  const confirmCopy = {
    profile: {
      title: 'Save profile changes?',
      body: (
        <p style={{ margin: 0 }}>Please confirm that you want to update your phone number and address.</p>
      ),
      confirmLabel: 'Save changes',
      confirmColor: deepSightBlue,
      busyLabel: 'Saving...',
    },
    email: {
      title: 'Confirm email change?',
      body: (
        <>
          <p style={{ margin: '0 0 12px 0' }}>
            A verification code will be sent to <strong>{pendingEmail || 'the new address'}</strong>.
          </p>
          <p style={{ margin: 0, color: '#6c757d', fontSize: '14px' }}>
            Enter that one code to finish. If it does not arrive, check Junk or email{' '}
            <a href="mailto:deepsight.support@gmail.com" style={{ color: deepSightBlue, fontWeight: 700 }}>
              deepsight.support@gmail.com
            </a>
            .
          </p>
        </>
      ),
      confirmLabel: 'Send verification code',
      confirmColor: deepSightBlue,
      busyLabel: 'Sending...',
    },
    password: {
      title: 'Confirm password change?',
      body: (
        <>
          <p style={{ margin: '0 0 12px 0' }}>Your password will be updated immediately after you confirm.</p>
          <p style={{ margin: 0, color: '#6c757d', fontSize: '14px' }}>
            Use the new password the next time you sign in.
          </p>
        </>
      ),
      confirmLabel: 'Update password',
      confirmColor: deepSightBlue,
      busyLabel: 'Updating...',
    },
    medical: {
      title: 'Save medical information?',
      body: (
        <>
          <p style={{ margin: '0 0 12px 0' }}>
            Please confirm that you want to save this medical information
            {medicalPersonName ? <> for <strong>{medicalPersonName}</strong></> : ''}.
          </p>
          <p style={{ margin: 0, color: '#6c757d', fontSize: '14px' }}>
            {medicalIsBeneficiary
              ? 'Your ophthalmologist will see this on this beneficiary\'s card, not on your own.'
              : 'Your ophthalmologist will see this on your patient card.'}
          </p>
        </>
      ),
      confirmLabel: 'Save medical information',
      confirmColor: deepSightBlue,
      busyLabel: 'Saving...',
    },
    addBeneficiary: {
      title: 'Add this beneficiary?',
      body: (
        <>
          <p style={{ margin: '0 0 12px 0' }}>
            Please confirm that you want to add{addName ? <> <strong>{addName}</strong></> : ' this person'} as a beneficiary.
          </p>
          <p style={{ margin: 0, color: '#6c757d', fontSize: '14px' }}>
            You will be able to book appointments on their behalf.
          </p>
        </>
      ),
      confirmLabel: 'Add beneficiary',
      confirmColor: deepSightBlue,
      busyLabel: 'Adding...',
    },
    editBeneficiary: {
      title: 'Save beneficiary changes?',
      body: (
        <>
          <p style={{ margin: '0 0 12px 0' }}>
            Please confirm that you want to update the details{editName ? <> for <strong>{editName}</strong></> : ''}.
          </p>
          <p style={{ margin: 0, color: '#6c757d', fontSize: '14px' }}>
            Existing appointments will keep their original booking history.
          </p>
        </>
      ),
      confirmLabel: 'Save changes',
      confirmColor: deepSightBlue,
      busyLabel: 'Saving...',
    },
    deactivate: {
      title: 'Confirm deactivation',
      body: (
        <>
          <p style={{ margin: '0 0 12px 0' }}>
            You are about to deactivate{' '}
            <strong>{deactivateName || 'this beneficiary'}</strong>
            {deactivateTarget?.relation ? ` (${deactivateTarget.relation})` : ''}.
          </p>
          <p style={{ margin: 0, color: '#6c757d', fontSize: '14px' }}>
            They will no longer appear when you book an appointment. Existing appointments and related records will remain on file.
          </p>
        </>
      ),
      confirmLabel: 'Confirm deactivation',
      confirmColor: deepSightRed,
      busyLabel: 'Deactivating...',
    },
  }[confirmAction?.type] || null;

  return (
    <div style={containerStyle}>
      <div style={pageWrapStyle}>
        <button
          type="button"
          onClick={() => navigate('/patient-dashboard')}
          style={backButtonStyle}
        >
          <FaArrowLeft /> Back to Dashboard
        </button>
        <div style={mainCardStyle}>
        <div style={headerStyle}>
          <h1 style={{ margin: '0 0 10px 0', fontSize: '28px' }}>Patient Profile</h1>
          <p style={{ margin: 0, opacity: 0.9 }}>Manage your personal information and beneficiaries</p>
        </div>

        <div style={tabsStyle}>
          {['profile', 'medical', 'beneficiaries'].map((tab) => (
            <button
              key={tab}
              style={tabStyle(activeTab === tab)}
              onClick={() => setActiveTab(tab)}
            >
              {tab === 'profile' && (
                <span style={{ display: 'inline-flex', alignItems: 'center', gap: '6px' }}>
                  <FaUser size={14} /> Profile
                </span>
              )}
              {tab === 'medical' && (
                <span style={{ display: 'inline-flex', alignItems: 'center', gap: '6px' }}>
                  <FaHospital size={14} /> Medical
                </span>
              )}
              {tab === 'beneficiaries' && (
                <span style={{ display: 'inline-flex', alignItems: 'center', gap: '6px' }}>
                  <FaUsers size={14} /> Beneficiaries ({beneficiaries.length})
                </span>
              )}
            </button>
          ))}
        </div>

        <div style={contentStyle}>
          {error && <div style={errorMessageStyle}>{error}</div>}
          {beneficiarySuccess && <div style={successMessageStyle}>{beneficiarySuccess}</div>}

          {activeTab === 'profile' && (
            <>
            <div style={cardStyle}>
              <h2 style={sectionTitleStyle}>
                <FaUser size={18} /> Personal Information
              </h2>

              {!editMode ? (
                <div>
                  <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center', marginBottom: '25px' }}>
                    <h3 style={{ color: '#2c3e50', fontSize: '18px', fontWeight: '600', margin: 0 }}>
                      Profile Details
                    </h3>
                    <button
                      style={buttonStyle}
                      onClick={() => {
                        restoreProfileForm();
                        setEditMode(true);
                      }}
                    >
                      <FaEdit size={14} style={{ marginRight: '6px' }} /> Edit Profile
                    </button>
                  </div>

                  <div style={{ display: 'grid', gridTemplateColumns: 'repeat(auto-fit, minmax(250px, 1fr))', gap: '20px' }}>
                    <div style={beneficiaryCardStyle}>
                      <div style={{ fontSize: '14px', color: '#6c757d', fontWeight: '600', marginBottom: '8px' }}>Title</div>
                      <div style={{ fontSize: '16px', color: '#2c3e50', fontWeight: '600' }}>{patientData?.title || 'Not specified'}</div>
                    </div>
                    <div style={beneficiaryCardStyle}>
                      <div style={{ fontSize: '14px', color: '#6c757d', fontWeight: '600', marginBottom: '8px' }}>First Names</div>
                      <div style={{ fontSize: '16px', color: '#2c3e50', fontWeight: '600' }}>{patientData?.first_name || 'Not specified'}</div>
                    </div>
                    <div style={beneficiaryCardStyle}>
                      <div style={{ fontSize: '14px', color: '#6c757d', fontWeight: '600', marginBottom: '8px' }}>Last Name</div>
                      <div style={{ fontSize: '16px', color: '#2c3e50', fontWeight: '600' }}>{patientData?.last_name || 'Not specified'}</div>
                    </div>
                    <div style={beneficiaryCardStyle}>
                      <div style={{ fontSize: '14px', color: '#6c757d', fontWeight: '600', marginBottom: '8px' }}>Initials</div>
                      <div style={{ fontSize: '16px', color: '#2c3e50', fontWeight: '600' }}>{patientData?.initials || 'Not specified'}</div>
                    </div>
                    <div style={beneficiaryCardStyle}>
                      <div style={{ fontSize: '14px', color: '#6c757d', fontWeight: '600', marginBottom: '8px' }}>Email</div>
                      <div style={{ fontSize: '16px', color: '#2c3e50', fontWeight: '600' }}>{currentUser?.email || 'Not specified'}</div>
                    </div>
                    <div style={beneficiaryCardStyle}>
                      <div style={{ fontSize: '14px', color: '#6c757d', fontWeight: '600', marginBottom: '8px' }}>Phone</div>
                      <div style={{ fontSize: '16px', color: '#2c3e50', fontWeight: '600' }}>{patientData?.phone || 'Not specified'}</div>
                    </div>
                    <div style={beneficiaryCardStyle}>
                      <div style={{ fontSize: '14px', color: '#6c757d', fontWeight: '600', marginBottom: '8px' }}>Date of Birth</div>
                      <div style={{ fontSize: '16px', color: '#2c3e50', fontWeight: '600' }}>{formatDate(patientData?.date_of_birth)}</div>
                    </div>
                    <div style={beneficiaryCardStyle}>
                      <div style={{ fontSize: '14px', color: '#6c757d', fontWeight: '600', marginBottom: '8px' }}>Age</div>
                      <div style={{ fontSize: '16px', color: '#2c3e50', fontWeight: '600' }}>{calculateAge(patientData?.date_of_birth)} years</div>
                    </div>
                    <div style={beneficiaryCardStyle}>
                      <div style={{ fontSize: '14px', color: '#6c757d', fontWeight: '600', marginBottom: '8px' }}>Gender</div>
                      <div style={{ fontSize: '16px', color: '#2c3e50', fontWeight: '600' }}>{patientData?.gender || 'Not specified'}</div>
                    </div>
                    <div style={beneficiaryCardStyle}>
                      <div style={{ fontSize: '14px', color: '#6c757d', fontWeight: '600', marginBottom: '8px' }}>Address</div>
                      <div style={{ fontSize: '16px', color: '#2c3e50', fontWeight: '600' }}>{patientData?.address || 'Not specified'}</div>
                    </div>
                  </div>
                </div>
              ) : (
                <form onSubmit={handleSubmit}>
                  {identitySupportNote}
                  <div style={{ display: 'grid', gridTemplateColumns: '1fr 1fr', gap: '20px', marginBottom: '20px' }}>
                    <div>
                      <label style={{ display: 'block', marginBottom: '8px', fontWeight: '600', color: '#495057' }}>Title</label>
                      <input type="text" value={formData.title || ''} disabled readOnly tabIndex={-1} style={lockedInputStyle} />
                    </div>
                    <div>
                      <label style={{ display: 'block', marginBottom: '8px', fontWeight: '600', color: '#495057' }}>First Names</label>
                      <input type="text" value={formData.first_name || ''} disabled readOnly tabIndex={-1} style={lockedInputStyle} />
                    </div>
                    <div>
                      <label style={{ display: 'block', marginBottom: '8px', fontWeight: '600', color: '#495057' }}>Last Name</label>
                      <input type="text" value={formData.last_name || ''} disabled readOnly tabIndex={-1} style={lockedInputStyle} />
                    </div>
                    <div>
                      <label style={{ display: 'block', marginBottom: '8px', fontWeight: '600', color: '#495057' }}>Initials</label>
                      <input type="text" value={formData.initials || ''} disabled readOnly tabIndex={-1} style={lockedInputStyle} />
                    </div>
                    <div>
                      <label style={{ display: 'block', marginBottom: '8px', fontWeight: '600', color: '#495057' }}>Date of Birth</label>
                      <input type="text" value={formatDate(formData.date_of_birth)} disabled readOnly tabIndex={-1} style={lockedInputStyle} />
                    </div>
                    <div>
                      <label style={{ display: 'block', marginBottom: '8px', fontWeight: '600', color: '#495057' }}>Gender</label>
                      <input type="text" value={formData.gender || ''} disabled readOnly tabIndex={-1} style={lockedInputStyle} />
                    </div>
                    <div>
                      <label style={{ display: 'block', marginBottom: '8px', fontWeight: '600', color: '#495057' }}>Phone</label>
                      <input
                        type="tel"
                        inputMode="numeric"
                        name="phone"
                        value={formData.phone || ''}
                        onChange={handleChange}
                        placeholder="0712345678"
                        maxLength={10}
                        style={{
                          ...inputStyle,
                          borderColor: phoneBorderColor(formData.phone, profilePhoneError),
                        }}
                      />
                      <FieldStatus
                        error={profilePhoneError}
                        ok={
                          formData.phone &&
                          !profilePhoneError &&
                          SA_PHONE_REGEX.test(formData.phone)
                            ? 'Valid phone number!'
                            : ''
                        }
                      />
                    </div>
                  </div>

                  <div style={{ marginBottom: '20px' }}>
                    <label style={{ display: 'block', marginBottom: '8px', fontWeight: '600', color: '#495057' }}>Address</label>
                    <textarea
                      name="address"
                      value={formData.address || ''}
                      onChange={handleChange}
                      rows="4"
                      style={{ ...inputStyle, resize: 'vertical' }}
                      placeholder="Enter your address"
                    />
                  </div>

                  <div style={{ display: 'flex', gap: '10px', justifyContent: 'flex-end' }}>
                    <button
                      type="button"
                      onClick={() => {
                        restoreProfileForm();
                        setEditMode(false);
                      }}
                      style={secondaryButtonStyle}
                    >
                      Cancel
                    </button>
                    <button
                      type="submit"
                      disabled={updating || !profileHasChanges}
                      style={{
                        ...buttonStyle,
                        backgroundColor: updating || !profileHasChanges ? '#6c757d' : deepSightBlue,
                        cursor: updating || !profileHasChanges ? 'not-allowed' : 'pointer',
                        opacity: updating || !profileHasChanges ? 0.7 : 1,
                      }}
                    >
                      {updating ? 'Updating...' : (
                        <span style={{ display: 'inline-flex', alignItems: 'center', gap: '6px' }}>
                          <FaSave size={14} /> Save Changes
                        </span>
                      )}
                    </button>
                  </div>
                </form>
              )}
            </div>

            <div style={{ ...cardStyle, marginTop: '20px' }}>
              <h2 style={sectionTitleStyle}>
                <FaEnvelope size={18} /> Change Email
              </h2>
              <p style={{ color: '#6c757d', fontSize: '13px', marginTop: 0, marginBottom: showEmailForm ? '12px' : '16px' }}>
                Current email: <strong>{currentUser?.email || 'Not specified'}</strong>
              </p>
              {emailMessage && !showEmailForm && (
                <div style={successMessageStyle}>{emailMessage}</div>
              )}
              {currentUser?.new_email && (
                <div style={{ marginBottom: '12px' }}>
                  <button
                    type="button"
                    onClick={() => {
                      startEmailChangeVerification(
                        currentUser.new_email,
                        '/patient/profile',
                        currentUser.email
                      );
                      navigate('/verify-email', {
                        replace: true,
                        state: {
                          email: currentUser.new_email,
                          currentEmail: currentUser.email,
                          role: 'patient',
                          mode: 'email_change',
                          returnTo: '/patient/profile',
                        },
                      });
                    }}
                    style={buttonStyle}
                  >
                    Continue verification
                  </button>
                </div>
              )}
              {!showEmailForm ? (
                <button
                  type="button"
                  onClick={() => {
                    setEmailError('');
                    setEmailMessage('');
                    setShowEmailForm(true);
                  }}
                  style={buttonStyle}
                >
                  <span style={{ display: 'inline-flex', alignItems: 'center', gap: '8px' }}>
                    <FaEnvelope size={14} /> Change Email
                  </span>
                </button>
              ) : (
                <>
              <p style={{ color: '#6c757d', fontSize: '13px' }}>
                Confirm with your current password. One code is sent to the new email. If it does not arrive, contact{' '}
                <a href="mailto:deepsight.support@gmail.com" style={{ color: deepSightBlue, fontWeight: 700 }}>
                  deepsight.support@gmail.com
                </a>
                .
              </p>
              {emailError && <div style={errorMessageStyle}>{emailError}</div>}
              {emailMessage && <div style={successMessageStyle}>{emailMessage}</div>}
              <form onSubmit={handleEmailChange} autoComplete="off">
                <div style={{ display: 'grid', gridTemplateColumns: '1fr 1fr', gap: '20px', marginBottom: '16px' }}>
                  <div>
                    <label style={{ display: 'block', marginBottom: '8px', fontWeight: '600', color: '#495057' }}>New email *</label>
                    <input
                      type="email"
                      name="deepsight-new-email"
                      value={newEmail}
                      onChange={(e) => setNewEmail(e.target.value)}
                      placeholder="e.g., john123@gmail.com"
                      autoComplete="off"
                      data-lpignore="true"
                      data-1p-ignore="true"
                      data-form-type="other"
                      style={{
                        ...inputStyle,
                        borderColor: newEmail && getEmailValidationError(newEmail) ? '#f44336' : '#e9ecef',
                      }}
                      required
                    />
                    {newEmail && getEmailValidationError(newEmail) && (
                      <div style={inlineErrorStyle}>
                        <FaTimesCircle size={12} /> {getEmailValidationError(newEmail)}
                      </div>
                    )}
                  </div>
                  <div>
                    <label style={{ display: 'block', marginBottom: '8px', fontWeight: '600', color: '#495057' }}>Confirm new email *</label>
                    <input
                      type="email"
                      name="deepsight-confirm-email"
                      value={confirmEmail}
                      onChange={(e) => setConfirmEmail(e.target.value)}
                      placeholder="Re-enter new email"
                      autoComplete="off"
                      data-lpignore="true"
                      data-1p-ignore="true"
                      data-form-type="other"
                      style={{
                        ...inputStyle,
                        borderColor:
                          confirmEmail && confirmEmail.trim().toLowerCase() !== newEmail.trim().toLowerCase()
                            ? '#f44336'
                            : confirmEmail && newEmail && !getEmailValidationError(newEmail) && confirmEmail.trim().toLowerCase() === newEmail.trim().toLowerCase()
                              ? '#4caf50'
                              : '#e9ecef',
                      }}
                      required
                    />
                    {confirmEmail && confirmEmail.trim().toLowerCase() !== newEmail.trim().toLowerCase() && (
                      <div style={inlineErrorStyle}>
                        <FaTimesCircle size={12} /> Emails do not match
                      </div>
                    )}
                    {confirmEmail && newEmail && !getEmailValidationError(newEmail) && confirmEmail.trim().toLowerCase() === newEmail.trim().toLowerCase() && (
                      <div style={inlineOkStyle}>
                        <FaCheckCircle size={12} /> Emails match!
                      </div>
                    )}
                  </div>
                </div>
                <div style={{ marginBottom: '16px' }}>
                  <label style={{ display: 'block', marginBottom: '8px', fontWeight: '600', color: '#495057' }}>Current password *</label>
                  <div style={{ position: 'relative' }}>
                    <input
                      type={showEmailPassword ? 'text' : 'password'}
                      name="deepsight-email-change-password"
                      value={emailPassword}
                      onChange={(e) => setEmailPassword(e.target.value)}
                      autoComplete="new-password"
                      data-lpignore="true"
                      data-1p-ignore="true"
                      data-form-type="other"
                      style={{ ...inputStyle, paddingRight: '44px' }}
                      required
                    />
                    <button
                      type="button"
                      onClick={() => setShowEmailPassword((v) => !v)}
                      style={{ position: 'absolute', right: '12px', top: '50%', transform: 'translateY(-50%)', background: 'none', border: 'none', cursor: 'pointer', color: '#666' }}
                    >
                      {showEmailPassword ? <FaEyeSlash /> : <FaEye />}
                    </button>
                  </div>
                </div>
                <div style={{ display: 'flex', gap: '10px', flexWrap: 'wrap' }}>
                <button
                  type="submit"
                  disabled={emailBusy || !emailFormReady}
                  style={{
                    ...buttonStyle,
                    backgroundColor: emailBusy || !emailFormReady ? '#6c757d' : deepSightBlue,
                    cursor: emailBusy || !emailFormReady ? 'not-allowed' : 'pointer',
                    opacity: emailBusy || !emailFormReady ? 0.7 : 1,
                  }}
                >
                  {emailBusy ? 'Sending...' : 'Send verification code'}
                </button>
                <button
                  type="button"
                  onClick={() => {
                    if (emailBusy) return;
                    setShowEmailForm(false);
                    setNewEmail('');
                    setConfirmEmail('');
                    setEmailPassword('');
                    setEmailError('');
                  }}
                  style={secondaryButtonStyle}
                >
                  Cancel
                </button>
                </div>
              </form>
                </>
              )}
            </div>

            <div style={{ ...cardStyle, marginTop: '20px' }}>
              <h2 style={sectionTitleStyle}>
                <FaKey size={18} /> Change Password
              </h2>
              {!showPasswordForm ? (
                <button
                  type="button"
                  onClick={() => {
                    setPasswordError('');
                    setShowPasswordForm(true);
                  }}
                  style={buttonStyle}
                >
                  <span style={{ display: 'inline-flex', alignItems: 'center', gap: '8px' }}>
                    <FaKey size={14} /> Change Password
                  </span>
                </button>
              ) : (
                <>
              {passwordError && <div style={errorMessageStyle}>{passwordError}</div>}
              {passwordMessage && <div style={successMessageStyle}>{passwordMessage}</div>}
              <form onSubmit={handlePasswordChange}>
                <div style={{ marginBottom: '16px' }}>
                  <label style={{ display: 'block', marginBottom: '8px', fontWeight: '600', color: '#495057' }}>Current password *</label>
                  <div style={{ position: 'relative' }}>
                    <input
                      type={showOldPassword ? 'text' : 'password'}
                      value={oldPassword}
                      onChange={(e) => setOldPassword(e.target.value)}
                      autoComplete="current-password"
                      style={{ ...inputStyle, paddingRight: '44px' }}
                      required
                    />
                    <button
                      type="button"
                      onClick={() => setShowOldPassword((v) => !v)}
                      style={{ position: 'absolute', right: '12px', top: '50%', transform: 'translateY(-50%)', background: 'none', border: 'none', cursor: 'pointer', color: '#666' }}
                    >
                      {showOldPassword ? <FaEyeSlash /> : <FaEye />}
                    </button>
                  </div>
                </div>
                <div style={{ marginBottom: '16px' }}>
                  <label style={{ display: 'block', marginBottom: '8px', fontWeight: '600', color: '#495057' }}>New password *</label>
                  <div style={{ position: 'relative' }}>
                    <input
                      type={showNewPassword ? 'text' : 'password'}
                      value={newPassword}
                      onChange={(e) => setNewPassword(e.target.value)}
                      autoComplete="new-password"
                      style={{
                        ...inputStyle,
                        paddingRight: '44px',
                        borderColor: allPasswordRequirementsMet(newPassword) && newPassword ? '#4caf50' : '#e9ecef',
                      }}
                      required
                    />
                    <button
                      type="button"
                      onClick={() => setShowNewPassword((v) => !v)}
                      style={{ position: 'absolute', right: '12px', top: '50%', transform: 'translateY(-50%)', background: 'none', border: 'none', cursor: 'pointer', color: '#666' }}
                    >
                      {showNewPassword ? <FaEyeSlash /> : <FaEye />}
                    </button>
                  </div>
                  {newPassword && (
                    <div style={{ marginTop: '8px', padding: '8px', backgroundColor: '#f8f9fa', borderRadius: '8px' }}>
                      <div style={{ fontSize: '0.75rem', fontWeight: '600', marginBottom: '6px', color: '#2d3436' }}>Password requirements:</div>
                      {getPasswordRequirementsStatus(newPassword).map((req) => (
                        <div key={req.label} style={{ fontSize: '0.7rem', color: req.met ? '#4caf50' : '#999', marginBottom: '4px', display: 'flex', alignItems: 'center', gap: '6px' }}>
                          {req.met ? <FaCheckCircle size={10} /> : <span style={{ width: '10px', display: 'inline-block' }}>○</span>} {req.label}
                        </div>
                      ))}
                    </div>
                  )}
                </div>
                <div style={{ marginBottom: '16px' }}>
                  <label style={{ display: 'block', marginBottom: '8px', fontWeight: '600', color: '#495057' }}>Confirm new password *</label>
                  <div style={{ position: 'relative' }}>
                    <input
                      type={showConfirmNewPassword ? 'text' : 'password'}
                      value={confirmNewPassword}
                      onChange={(e) => setConfirmNewPassword(e.target.value)}
                      autoComplete="new-password"
                      style={{
                        ...inputStyle,
                        paddingRight: '44px',
                        borderColor:
                          confirmNewPassword && confirmNewPassword !== newPassword
                            ? deepSightRed
                            : confirmNewPassword && confirmNewPassword === newPassword
                              ? '#4caf50'
                              : '#e9ecef',
                      }}
                      required
                    />
                    <button
                      type="button"
                      onClick={() => setShowConfirmNewPassword((v) => !v)}
                      style={{ position: 'absolute', right: '12px', top: '50%', transform: 'translateY(-50%)', background: 'none', border: 'none', cursor: 'pointer', color: '#666' }}
                    >
                      {showConfirmNewPassword ? <FaEyeSlash /> : <FaEye />}
                    </button>
                  </div>
                  {confirmNewPassword && confirmNewPassword !== newPassword && (
                    <div style={inlineErrorStyle}>
                      <FaTimesCircle size={12} /> Passwords do not match
                    </div>
                  )}
                  {confirmNewPassword && confirmNewPassword === newPassword && allPasswordRequirementsMet(newPassword) && (
                    <div style={inlineOkStyle}>
                      <FaCheckCircle size={12} /> Passwords match!
                    </div>
                  )}
                  {confirmNewPassword && confirmNewPassword === newPassword && newPassword && !allPasswordRequirementsMet(newPassword) && (
                    <div style={inlineErrorStyle}>
                      <FaTimesCircle size={12} /> Please meet all password requirements
                    </div>
                  )}
                </div>
                <div style={{ display: 'flex', gap: '10px', flexWrap: 'wrap' }}>
                <button
                  type="submit"
                  disabled={passwordBusy || !passwordFormReady}
                  style={{
                    ...buttonStyle,
                    backgroundColor: passwordBusy || !passwordFormReady ? '#6c757d' : deepSightBlue,
                    cursor: passwordBusy || !passwordFormReady ? 'not-allowed' : 'pointer',
                    opacity: passwordBusy || !passwordFormReady ? 0.7 : 1,
                  }}
                >
                  {passwordBusy ? 'Updating...' : 'Update password'}
                </button>
                <button
                  type="button"
                  onClick={() => {
                    if (passwordBusy) return;
                    setShowPasswordForm(false);
                    setOldPassword('');
                    setNewPassword('');
                    setConfirmNewPassword('');
                    setPasswordError('');
                  }}
                  style={secondaryButtonStyle}
                >
                  Cancel
                </button>
                </div>
              </form>
                </>
              )}
            </div>
            </>
          )}

          {activeTab === 'beneficiaries' && (
            <div>
              {/* Add Beneficiary Form */}
              <div style={cardStyle}>
                <h2 style={sectionTitleStyle}>
                  <FaUsers size={18} /> Add New Beneficiary
                </h2>
                <form onSubmit={handleBeneficiarySubmit}>
                  <div style={{ display: 'grid', gridTemplateColumns: '1fr 1fr', gap: '20px', marginBottom: '20px' }}>
                    <div>
                      <label style={{ display: 'block', marginBottom: '8px', fontWeight: '600', color: '#495057' }}>First Names *</label>
                      <input
                        type="text"
                        name="fullName"
                        value={beneficiaryForm.fullName}
                        onChange={(e) => handleBeneficiaryChange(e)}
                        required
                        style={{
                          ...inputStyle,
                          borderColor: beneficiaryFieldErrors.fullName ? deepSightRed : '#e9ecef',
                        }}
                        placeholder="e.g., John Michael"
                      />
                      {beneficiaryFieldErrors.fullName && (
                        <small style={fieldHintStyle}>{beneficiaryFieldErrors.fullName}</small>
                      )}
                    </div>
                    <div>
                      <label style={{ display: 'block', marginBottom: '8px', fontWeight: '600', color: '#495057' }}>Last Name *</label>
                      <input
                        type="text"
                        name="surname"
                        value={beneficiaryForm.surname}
                        onChange={(e) => handleBeneficiaryChange(e)}
                        required
                        style={{
                          ...inputStyle,
                          borderColor: beneficiaryFieldErrors.surname ? deepSightRed : '#e9ecef',
                        }}
                        placeholder="e.g., Doe"
                      />
                      {beneficiaryFieldErrors.surname && (
                        <small style={fieldHintStyle}>{beneficiaryFieldErrors.surname}</small>
                      )}
                    </div>
                  </div>

                  <div style={{ display: 'grid', gridTemplateColumns: '1fr 1fr', gap: '20px', marginBottom: '20px' }}>
                    <div>
                      <label style={{ display: 'block', marginBottom: '8px', fontWeight: '600', color: '#495057' }}>Date of Birth * (YYYY / MM / DD)</label>
                      <div style={{ display: 'grid', gridTemplateColumns: '1.4fr 0.8fr 0.8fr', gap: '10px' }}>
                        <input
                          type="text"
                          inputMode="numeric"
                          name="birthYear"
                          value={beneficiaryForm.birthYear}
                          onChange={(e) => handleBeneficiaryChange(e)}
                          placeholder="YYYY"
                          maxLength={4}
                          required
                          style={{
                            ...inputStyle,
                            borderColor: beneficiaryFieldErrors.dob ? '#f44336' : '#e9ecef',
                          }}
                          aria-label="Year (4 digits)"
                        />
                        <input
                          type="text"
                          inputMode="numeric"
                          name="birthMonth"
                          value={beneficiaryForm.birthMonth}
                          onChange={(e) => handleBeneficiaryChange(e)}
                          onBlur={() => handleBeneficiaryDateBlur('birthMonth')}
                          placeholder="MM"
                          maxLength={2}
                          required
                          style={{
                            ...inputStyle,
                            borderColor: beneficiaryFieldErrors.dob ? '#f44336' : '#e9ecef',
                          }}
                          aria-label="Month (2 digits)"
                        />
                        <input
                          type="text"
                          inputMode="numeric"
                          name="birthDay"
                          value={beneficiaryForm.birthDay}
                          onChange={(e) => handleBeneficiaryChange(e)}
                          onBlur={() => handleBeneficiaryDateBlur('birthDay')}
                          placeholder="DD"
                          maxLength={2}
                          required
                          style={{
                            ...inputStyle,
                            borderColor: beneficiaryFieldErrors.dob ? '#f44336' : '#e9ecef',
                          }}
                          aria-label="Day (2 digits)"
                        />
                      </div>
                      <FieldStatus error={beneficiaryFieldErrors.dob} />
                    </div>
                    <div>
                      <label style={{ display: 'block', marginBottom: '8px', fontWeight: '600', color: '#495057' }}>Contact Number (optional)</label>
                      <input
                        type="tel"
                        inputMode="numeric"
                        name="contactNumber"
                        value={beneficiaryForm.contactNumber}
                        onChange={(e) => handleBeneficiaryChange(e)}
                        placeholder="0712345678"
                        style={{
                          ...inputStyle,
                          borderColor: phoneBorderColor(
                            beneficiaryForm.contactNumber,
                            beneficiaryFieldErrors.contactNumber
                          ),
                        }}
                      />
                      <FieldStatus
                        error={beneficiaryFieldErrors.contactNumber}
                        ok={
                          beneficiaryForm.contactNumber &&
                          !beneficiaryFieldErrors.contactNumber &&
                          SA_PHONE_REGEX.test(beneficiaryForm.contactNumber)
                            ? 'Valid phone number!'
                            : ''
                        }
                      />
                    </div>
                  </div>

                  <div style={{ display: 'grid', gridTemplateColumns: '1fr 1fr', gap: '20px', marginBottom: '20px' }}>
                    <div>
                      <label style={{ display: 'block', marginBottom: '8px', fontWeight: '600', color: '#495057' }}>Relationship *</label>
                      <select
                        name="relation"
                        value={beneficiaryForm.relation}
                        onChange={(e) => handleBeneficiaryChange(e)}
                        required
                        style={inputStyle}
                      >
                        <option value="">Select relationship</option>
                        {RELATIONSHIP_OPTIONS.map(option => (
                          <option key={option} value={option}>{option}</option>
                        ))}
                      </select>
                    </div>

                    {showCustom && (
                      <div>
                        <label style={{ display: 'block', marginBottom: '8px', fontWeight: '600', color: '#495057' }}>Specify Relationship *</label>
                        <input
                          type="text"
                          name="customRelation"
                          value={beneficiaryForm.customRelation}
                          onChange={(e) => handleBeneficiaryChange(e)}
                          required
                          style={inputStyle}
                          placeholder="Enter custom relationship"
                        />
                      </div>
                    )}
                  </div>

                  <button 
                    type="submit" 
                    disabled={isSubmittingBeneficiary}
                    style={{
                      ...buttonStyle,
                      backgroundColor: isSubmittingBeneficiary ? '#6c757d' : deepSightBlue,
                      width: '100%',
                      marginTop: '10px'
                    }}
                  >
                    {isSubmittingBeneficiary ? 'Adding...' : (
                      <span style={{ display: 'inline-flex', alignItems: 'center', gap: '6px' }}>
                        <FaPlus size={14} /> Add Beneficiary
                      </span>
                    )}
                  </button>
                </form>
              </div>

              {/* Beneficiaries List with Edit Form */}
              <div style={cardStyle}>
                <h2 style={sectionTitleStyle}>
                  <FaList size={18} /> Beneficiaries List ({beneficiaries.length})
                </h2>

                {beneficiariesLoading ? (
                  <div style={{ textAlign: 'center', padding: '40px', color: '#6c757d' }}>
                    <div style={{ 
                      width: '40px', 
                      height: '40px', 
                      border: `4px solid #e9ecef`, 
                      borderTop: `4px solid ${deepSightBlue}`, 
                      borderRadius: '50%', 
                      animation: 'spin 1s linear infinite', 
                      margin: '0 auto 15px' 
                    }}></div>
                    <p>Loading beneficiaries...</p>
                  </div>
                ) : beneficiaries.length === 0 ? (
                  <div style={emptyStateStyle}>
                    <div style={{ fontSize: '48px', marginBottom: '15px', color: deepSightBlue }}>
                      <FaUsers />
                    </div>
                    <h3 style={{ color: '#6c757d', marginBottom: '10px' }}>No beneficiaries added yet</h3>
                    <p style={{ color: '#6c757d', margin: 0 }}>Add your first beneficiary using the form above.</p>
                  </div>
                ) : (
                  <div>
                    {/* Edit Beneficiary Form - Shows when editing */}
                    {editBeneficiaryId && (
                      <div style={{
                        ...beneficiaryCardStyle,
                        marginBottom: '20px',
                        border: `2px solid ${deepSightBlue}`,
                        backgroundColor: '#e8f4f8'
                      }}>
                        <h3 style={{ margin: '0 0 15px 0', color: deepSightBlue, display: 'flex', alignItems: 'center', gap: '8px' }}>
                          <FaEdit size={16} /> Edit Beneficiary
                        </h3>
                        <div style={{ display: 'grid', gridTemplateColumns: '1fr 1fr', gap: '20px', marginBottom: '20px' }}>
                          <div>
                            <label style={{ display: 'block', marginBottom: '8px', fontWeight: '600', color: '#495057' }}>First Names *</label>
                            <input
                              type="text"
                              name="fullName"
                              value={editBeneficiaryForm.fullName}
                              onChange={(e) => handleBeneficiaryChange(e, true)}
                              required
                              style={inputStyle}
                            />
                          </div>
                          <div>
                            <label style={{ display: 'block', marginBottom: '8px', fontWeight: '600', color: '#495057' }}>Last Name *</label>
                            <input
                              type="text"
                              name="surname"
                              value={editBeneficiaryForm.surname}
                              onChange={(e) => handleBeneficiaryChange(e, true)}
                              required
                              style={inputStyle}
                            />
                          </div>
                        </div>

                        <div style={{ display: 'grid', gridTemplateColumns: '1fr 1fr', gap: '20px', marginBottom: '20px' }}>
                          <div>
                            <label style={{ display: 'block', marginBottom: '8px', fontWeight: '600', color: '#495057' }}>Date of Birth * (YYYY / MM / DD)</label>
                            <div style={{ display: 'grid', gridTemplateColumns: '1.4fr 0.8fr 0.8fr', gap: '10px' }}>
                              <input
                                type="text"
                                inputMode="numeric"
                                name="birthYear"
                                value={editBeneficiaryForm.birthYear}
                                onChange={(e) => handleBeneficiaryChange(e, true)}
                                placeholder="YYYY"
                                maxLength={4}
                                required
                                style={{
                                  ...inputStyle,
                                  borderColor: editBeneficiaryFieldErrors.dob ? '#f44336' : '#e9ecef',
                                }}
                                aria-label="Year (4 digits)"
                              />
                              <input
                                type="text"
                                inputMode="numeric"
                                name="birthMonth"
                                value={editBeneficiaryForm.birthMonth}
                                onChange={(e) => handleBeneficiaryChange(e, true)}
                                onBlur={() => handleBeneficiaryDateBlur('birthMonth', true)}
                                placeholder="MM"
                                maxLength={2}
                                required
                                style={{
                                  ...inputStyle,
                                  borderColor: editBeneficiaryFieldErrors.dob ? '#f44336' : '#e9ecef',
                                }}
                                aria-label="Month (2 digits)"
                              />
                              <input
                                type="text"
                                inputMode="numeric"
                                name="birthDay"
                                value={editBeneficiaryForm.birthDay}
                                onChange={(e) => handleBeneficiaryChange(e, true)}
                                onBlur={() => handleBeneficiaryDateBlur('birthDay', true)}
                                placeholder="DD"
                                maxLength={2}
                                required
                                style={{
                                  ...inputStyle,
                                  borderColor: editBeneficiaryFieldErrors.dob ? '#f44336' : '#e9ecef',
                                }}
                                aria-label="Day (2 digits)"
                              />
                            </div>
                            <FieldStatus error={editBeneficiaryFieldErrors.dob} />
                          </div>
                          <div>
                            <label style={{ display: 'block', marginBottom: '8px', fontWeight: '600', color: '#495057' }}>Contact Number (optional)</label>
                            <input
                              type="tel"
                              inputMode="numeric"
                              name="contactNumber"
                              value={editBeneficiaryForm.contactNumber}
                              onChange={(e) => handleBeneficiaryChange(e, true)}
                              placeholder="0712345678"
                              style={{
                                ...inputStyle,
                                borderColor: phoneBorderColor(
                                  editBeneficiaryForm.contactNumber,
                                  editBeneficiaryFieldErrors.contactNumber
                                ),
                              }}
                            />
                            <FieldStatus
                              error={editBeneficiaryFieldErrors.contactNumber}
                              ok={
                                editBeneficiaryForm.contactNumber &&
                                !editBeneficiaryFieldErrors.contactNumber &&
                                SA_PHONE_REGEX.test(editBeneficiaryForm.contactNumber)
                                  ? 'Valid phone number!'
                                  : ''
                              }
                            />
                          </div>
                        </div>

                        <div style={{ display: 'grid', gridTemplateColumns: '1fr 1fr', gap: '20px', marginBottom: '20px' }}>
                          <div>
                            <label style={{ display: 'block', marginBottom: '8px', fontWeight: '600', color: '#495057' }}>Relationship *</label>
                            <select
                              name="relation"
                              value={editBeneficiaryForm.relation}
                              onChange={(e) => handleBeneficiaryChange(e, true)}
                              required
                              style={inputStyle}
                            >
                              <option value="">Select relationship</option>
                              {RELATIONSHIP_OPTIONS.map(option => (
                                <option key={option} value={option}>{option}</option>
                              ))}
                            </select>
                          </div>

                          {showCustomEdit && (
                            <div>
                              <label style={{ display: 'block', marginBottom: '8px', fontWeight: '600', color: '#495057' }}>Specify Relationship *</label>
                              <input
                                type="text"
                                name="customRelation"
                                value={editBeneficiaryForm.customRelation}
                                onChange={(e) => handleBeneficiaryChange(e, true)}
                                required
                                style={inputStyle}
                              />
                            </div>
                          )}
                        </div>

                        <div style={{ display: 'flex', gap: '10px', justifyContent: 'flex-end' }}>
                          <button
                            type="button"
                            onClick={() => {
                              setEditBeneficiaryId(null);
                              setEditBeneficiaryForm(emptyForm);
                              setShowCustomEdit(false);
                            }}
                            style={secondaryButtonStyle}
                          >
                            Cancel
                          </button>
                          <button
                            type="button"
                            onClick={() => {
                              if (!validateBeneficiaryForm(editBeneficiaryForm)) return;
                              if (!beneficiaryHasChanges) return;
                              setConfirmAction({ type: 'editBeneficiary' });
                            }}
                            disabled={isSubmittingBeneficiary || !beneficiaryHasChanges}
                            style={{
                              ...buttonStyle,
                              backgroundColor: isSubmittingBeneficiary || !beneficiaryHasChanges ? '#6c757d' : deepSightBlue,
                              cursor: isSubmittingBeneficiary || !beneficiaryHasChanges ? 'not-allowed' : 'pointer',
                              opacity: isSubmittingBeneficiary || !beneficiaryHasChanges ? 0.7 : 1,
                            }}
                          >
                            {isSubmittingBeneficiary ? 'Saving...' : (
                              <span style={{ display: 'inline-flex', alignItems: 'center', gap: '6px' }}>
                                <FaSave size={14} /> Save Changes
                              </span>
                            )}
                          </button>
                        </div>
                      </div>
                    )}

                    {/* Beneficiary Cards */}
                    <div style={{ display: 'grid', gridTemplateColumns: 'repeat(auto-fill, minmax(350px, 1fr))', gap: '20px' }}>
                      {beneficiaries.map((beneficiary) => (
                        <div
                          key={beneficiary.id}
                          style={beneficiaryCardStyle}
                        >
                          <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'flex-start', marginBottom: '15px' }}>
                            <div>
                              <h4 style={{ margin: '0 0 5px 0', color: '#2c3e50', fontSize: '18px' }}>
                                {formatEachWord(beneficiary.fullName)} {formatEachWord(beneficiary.surname)}
                              </h4>
                              <span style={{
                                backgroundColor: deepSightBlue,
                                color: 'white',
                                padding: '4px 12px',
                                borderRadius: '15px',
                                fontSize: '12px',
                                fontWeight: '500'
                              }}>
                                {beneficiary.relation}
                              </span>
                            </div>
                            <div style={{ display: 'flex', gap: '5px' }}>
                              <button
                                onClick={() => {
                                  setEditBeneficiaryId(beneficiary.id);
                                  setEditBeneficiaryForm(formFromBeneficiary(beneficiary));
                                  setShowCustomEdit(!RELATIONSHIP_OPTIONS.includes(beneficiary.relation));
                                }}
                                style={{
                                  ...buttonStyle,
                                  padding: '8px 12px',
                                  fontSize: '12px',
                                  backgroundColor: deepSightOrange
                                }}
                              >
                                <FaEdit size={12} style={{ marginRight: '4px' }} /> Edit
                              </button>
                              <button
                                type="button"
                                onClick={() => setConfirmAction({ type: 'deactivate', beneficiary })}
                                disabled={deletingId === beneficiary.id}
                                style={{
                                  ...buttonStyle,
                                  padding: '8px 12px',
                                  fontSize: '12px',
                                  backgroundColor: deepSightRed
                                }}
                              >
                                {deletingId === beneficiary.id ? '...' : (
                                  <span style={{ display: 'inline-flex', alignItems: 'center', gap: '4px' }}>
                                    <FaTrash size={12} /> Deactivate
                                  </span>
                                )}
                              </button>
                            </div>
                          </div>
                          <div style={{ fontSize: '14px', color: '#6c757d' }}>
                            <div style={{ marginBottom: '5px' }}>
                              <strong>Date of Birth:</strong> {formatDate(beneficiary.dateOfBirth)}
                            </div>
                            <div style={{ marginBottom: '5px' }}>
                              <strong>Age:</strong> {calculateAge(beneficiary.dateOfBirth)} years
                            </div>
                            {beneficiary.contactNumber && (
                              <div>
                                <strong>Contact:</strong> {beneficiary.contactNumber}
                              </div>
                            )}
                            <div style={{ marginTop: '8px' }}>
                              <strong>Medical information:</strong>{' '}
                              {personHasMedicalInfo(beneficiary) ? 'Added' : 'Not added yet'}
                            </div>
                            <button
                              type="button"
                              onClick={() => selectMedicalPerson(beneficiary.id, { openTab: true })}
                              style={{
                                marginTop: '12px',
                                background: 'transparent',
                                border: `1px solid ${deepSightBlue}`,
                                color: deepSightBlue,
                                borderRadius: '8px',
                                padding: '8px 12px',
                                cursor: 'pointer',
                                fontWeight: 600,
                                fontSize: '13px',
                                display: 'inline-flex',
                                alignItems: 'center',
                                gap: '6px',
                              }}
                            >
                              <FaHospital size={12} />
                              {personHasMedicalInfo(beneficiary) ? 'Edit medical information' : 'Add medical information'}
                            </button>
                          </div>
                        </div>
                      ))}
                    </div>
                  </div>
                )}
              </div>
            </div>
          )}

          {activeTab === 'medical' && (
            <div style={cardStyle}>
              <h2 style={sectionTitleStyle}>
                <FaHospital size={18} /> Medical Information
              </h2>
              <p style={{ color: '#6c757d', marginTop: 0, marginBottom: '16px' }}>
                This is what your ophthalmologist should know before a scan. It is not a diagnosis.
                {beneficiaries.length > 0
                  ? ' Choose whose information you are filling in. It is shown on that person\'s card only.'
                  : ''}
              </p>
              {beneficiaries.length > 0 && (
                <div style={{ marginBottom: '20px' }}>
                  <label style={{ display: 'block', marginBottom: '6px', fontWeight: 600 }}>Whose medical information? *</label>
                  <select
                    value={medicalFor}
                    onChange={(e) => selectMedicalPerson(e.target.value)}
                    style={inputStyle}
                  >
                    <option value="self">You ({accountHolderName})</option>
                    {beneficiaries.map((b) => (
                      <option key={b.id} value={b.id}>
                        {beneficiaryDisplayName(b)}
                        {b.relation ? ` (${b.relation})` : ''}
                      </option>
                    ))}
                  </select>
                  <p style={{ margin: '8px 0 0', color: '#1d5d7e', fontSize: '13px' }}>
                    Saving here updates {medicalIsBeneficiary ? `${medicalPersonName}'s` : 'your'} card for the ophthalmologist.
                  </p>
                </div>
              )}
              <div style={{ display: 'grid', gap: '16px' }}>
                <div>
                  <label style={{ display: 'block', marginBottom: '6px', fontWeight: 600 }}>Known eye conditions</label>
                  <textarea
                    value={medicalForm.knownEyeConditions}
                    onChange={(e) => setMedicalForm((prev) => ({ ...prev, knownEyeConditions: e.target.value }))}
                    rows={3}
                    placeholder="For example: cataract, glaucoma, none"
                    style={{ ...inputStyle, resize: 'vertical' }}
                  />
                </div>
                <div>
                  <label style={{ display: 'block', marginBottom: '6px', fontWeight: 600 }}>Diabetes *</label>
                  <select
                    value={medicalForm.diabetes}
                    onChange={(e) => setMedicalForm((prev) => ({ ...prev, diabetes: e.target.value }))}
                    style={{
                      ...inputStyle,
                      borderColor: medicalDiabetesChosen ? '#e9ecef' : '#f5c6cb',
                    }}
                  >
                    <option value="">Select</option>
                    <option value="No">No</option>
                    <option value="Yes">Yes</option>
                    <option value="Not sure">Not sure</option>
                  </select>
                  {!medicalDiabetesChosen && (
                    <div style={inlineErrorStyle}>
                      <FaTimesCircle size={12} /> Please select Yes, No, or Not sure.
                    </div>
                  )}
                </div>
                <div>
                  <label style={{ display: 'block', marginBottom: '6px', fontWeight: 600 }}>Allergies</label>
                  <textarea
                    value={medicalForm.allergies}
                    onChange={(e) => setMedicalForm((prev) => ({ ...prev, allergies: e.target.value }))}
                    rows={2}
                    placeholder={
                      medicalIsBeneficiary
                        ? 'Especially eye-drop or medicine allergies. Write none if they have none.'
                        : 'Especially eye-drop or medicine allergies. Write none if you have none.'
                    }
                    style={{ ...inputStyle, resize: 'vertical' }}
                  />
                </div>
                <div>
                  <label style={{ display: 'block', marginBottom: '6px', fontWeight: 600 }}>Current medicines or eye drops</label>
                  <textarea
                    value={medicalForm.currentMedications}
                    onChange={(e) => setMedicalForm((prev) => ({ ...prev, currentMedications: e.target.value }))}
                    rows={2}
                    placeholder={
                      medicalIsBeneficiary
                        ? 'Name the medicines or drops they use now'
                        : 'Name the medicines or drops you use now'
                    }
                    style={{ ...inputStyle, resize: 'vertical' }}
                  />
                </div>
                <div>
                  <label style={{ display: 'block', marginBottom: '6px', fontWeight: 600 }}>Family history of eye disease</label>
                  <textarea
                    value={medicalForm.familyEyeHistory}
                    onChange={(e) => setMedicalForm((prev) => ({ ...prev, familyEyeHistory: e.target.value }))}
                    rows={2}
                    placeholder="For example: parent with glaucoma. Write none if unknown."
                    style={{ ...inputStyle, resize: 'vertical' }}
                  />
                </div>
                <div>
                  <label style={{ display: 'block', marginBottom: '6px', fontWeight: 600 }}>Medical aid name</label>
                  <input
                    type="text"
                    value={medicalForm.insuranceProvider}
                    onChange={(e) => setMedicalForm((prev) => ({ ...prev, insuranceProvider: e.target.value }))}
                    placeholder="Medical scheme or aid"
                    style={inputStyle}
                  />
                </div>
                <div>
                  <label style={{ display: 'block', marginBottom: '6px', fontWeight: 600 }}>Medical aid number</label>
                  <input
                    type="text"
                    value={medicalForm.insuranceNumber}
                    onChange={(e) => setMedicalForm((prev) => ({ ...prev, insuranceNumber: e.target.value }))}
                    placeholder="Membership number"
                    style={inputStyle}
                  />
                </div>
                <div style={{ display: 'flex', gap: '10px', justifyContent: 'flex-end' }}>
                  <button
                    type="button"
                    onClick={restoreMedicalForm}
                    disabled={savingMedical || !medicalHasChanges}
                    style={{
                      ...secondaryButtonStyle,
                      cursor: savingMedical || !medicalHasChanges ? 'not-allowed' : 'pointer',
                      opacity: savingMedical || !medicalHasChanges ? 0.7 : 1,
                    }}
                  >
                    Cancel
                  </button>
                  <button
                    type="button"
                    onClick={requestMedicalSave}
                    disabled={!canSaveMedical}
                    style={{
                      ...buttonStyle,
                      backgroundColor: canSaveMedical ? deepSightBlue : '#6c757d',
                      cursor: canSaveMedical ? 'pointer' : 'not-allowed',
                      opacity: canSaveMedical ? 1 : 0.7,
                      marginRight: 0,
                      display: 'inline-flex',
                      alignItems: 'center',
                      gap: '6px',
                    }}
                  >
                    <FaSave /> {savingMedical ? 'Saving...' : 'Save medical information'}
                  </button>
                </div>
              </div>
            </div>
          )}
        </div>
        </div>
      </div>

      <ConfirmDialog
        open={!!confirmAction}
        title={confirmCopy?.title || 'Please confirm'}
        confirmLabel={confirmCopy?.confirmLabel || 'Confirm'}
        confirmColor={confirmCopy?.confirmColor || deepSightBlue}
        busy={confirmBusy}
        busyLabel={confirmCopy?.busyLabel}
        onCancel={closeConfirmDialog}
        onConfirm={runConfirmedAction}
      >
        {confirmCopy?.body}
      </ConfirmDialog>
    </div>
  );
}
