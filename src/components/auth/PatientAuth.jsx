import React from 'react';
import { useNavigate } from 'react-router-dom';
import { FaEye, FaKey, FaFileAlt } from 'react-icons/fa';

export function PatientAuth() {
  const navigate = useNavigate();

  return (
    <div className="role-selection-container patient-portal-bg">
      <div className="role-selection-content">
        <div className="role-icon"><FaEye size={48} /></div>
        <h1 className="role-selection-title">Patient Portal</h1>
        <p className="role-selection-subtitle">Access your eye care dashboard</p>
        
        <div className="auth-options">
          <div className="auth-card" onClick={() => navigate('/patient-signin')}>
            <div className="auth-icon"><FaKey size={32} /></div>
            <h3>Sign In</h3>
            <p>Already have a patient account?</p>
          </div>
          
          <div className="auth-card" onClick={() => navigate('/patient-signup')}>
            <div className="auth-icon"><FaFileAlt size={32} /></div>
            <h3>Sign Up</h3>
            <p>Create a new patient account</p>
          </div>
        </div>

        <div className="role-selection-footer">
          <button 
            className="btn btn-outline-secondary"
            onClick={() => navigate('/select-role')}
          >
            ← Back to Role Selection
          </button>
        </div>
      </div>
    </div>
  );
}
