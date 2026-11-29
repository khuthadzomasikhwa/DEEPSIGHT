import React from 'react';
import { useNavigate } from 'react-router-dom';
import { FaLock } from 'react-icons/fa';
import { useAuth } from '../../contexts/AuthProvider';

const deepSightBlue = '#2c7da0';

const DASHBOARD_BY_ROLE = {
  admin: '/admin-dashboard',
  ophthalmologist: '/ophthalmologist-dashboard',
  patient: '/patient-dashboard',
};

export default function Unauthorized() {
  const navigate = useNavigate();
  const { role } = useAuth();
  const home = DASHBOARD_BY_ROLE[role] || '/welcome';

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
        maxWidth: '460px',
        width: '100%',
        backgroundColor: 'white',
        borderRadius: '16px',
        padding: '2rem',
        boxShadow: '0 10px 30px rgba(0,0,0,0.1)',
        textAlign: 'center',
      }}>
        <div style={{
          width: '60px',
          height: '60px',
          backgroundColor: deepSightBlue,
          borderRadius: '50%',
          display: 'flex',
          alignItems: 'center',
          justifyContent: 'center',
          margin: '0 auto 1rem',
        }}>
          <FaLock size={26} color="white" />
        </div>
        <h2 style={{ color: '#2d3436', marginTop: 0 }}>Access not allowed</h2>
        <p style={{ color: '#636e72' }}>
          Your account does not have permission to open this page.
        </p>
        <button
          type="button"
          onClick={() => navigate(home, { replace: true })}
          style={{
            marginTop: '1rem',
            padding: '0.75rem 1.5rem',
            backgroundColor: deepSightBlue,
            color: 'white',
            border: 'none',
            borderRadius: '50px',
            cursor: 'pointer',
            fontSize: '1rem',
            fontWeight: 600,
          }}
        >
          {role ? 'Back to my dashboard' : 'Go to home page'}
        </button>
      </div>
    </div>
  );
}
