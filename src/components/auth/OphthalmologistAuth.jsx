import React from 'react';
import { useNavigate } from 'react-router-dom';
import { FaEye, FaUserMd, FaKey, FaFileAlt } from 'react-icons/fa';

export function OphthalmologistAuth() {
  const navigate = useNavigate();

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
        textAlign: 'center',
        backgroundColor: 'white',
        borderRadius: '20px',
        padding: '2rem',
        boxShadow: '0 10px 30px rgba(0,0,0,0.1)',
      }}>
        <FaEye size={48} color="#2c7da0" style={{ marginBottom: '1rem' }} />
        <FaUserMd size={32} color="#2c7da0" style={{ marginBottom: '0.5rem' }} />
        <h1 style={{ fontSize: '2rem', color: '#2d3436', marginBottom: '0.5rem' }}>Ophthalmologist Portal</h1>
        <p style={{ color: '#636e72', marginBottom: '2rem' }}>Access your DeepSight eye care dashboard</p>
        
        <div style={{ display: 'grid', gap: '1rem', marginBottom: '2rem' }}>
          <div 
            onClick={() => navigate('/ophthalmologist-signin')}
            style={{
              padding: '1.5rem',
              borderRadius: '12px',
              cursor: 'pointer',
              transition: 'all 0.3s ease',
              backgroundColor: '#f8f9fa',
              border: '1px solid #e1e8ed',
            }}
            onMouseOver={(e) => {
              e.currentTarget.style.backgroundColor = '#e8f4f8';
              e.currentTarget.style.borderColor = '#2c7da0';
            }}
            onMouseOut={(e) => {
              e.currentTarget.style.backgroundColor = '#f8f9fa';
              e.currentTarget.style.borderColor = '#e1e8ed';
            }}
          >
            <div style={{ fontSize: '2rem', marginBottom: '0.5rem' }}><FaKey size={32} color="#2c7da0" /></div>
            <h3 style={{ color: '#2c7da0', marginBottom: '0.5rem' }}>Sign In</h3>
            <p style={{ color: '#636e72', margin: 0 }}>Already have an ophthalmologist account?</p>
          </div>
          
          <div 
            onClick={() => navigate('/ophthalmologist-signup')}
            style={{
              padding: '1.5rem',
              borderRadius: '12px',
              cursor: 'pointer',
              transition: 'all 0.3s ease',
              backgroundColor: '#f8f9fa',
              border: '1px solid #e1e8ed',
            }}
            onMouseOver={(e) => {
              e.currentTarget.style.backgroundColor = '#e8f4f8';
              e.currentTarget.style.borderColor = '#2c7da0';
            }}
            onMouseOut={(e) => {
              e.currentTarget.style.backgroundColor = '#f8f9fa';
              e.currentTarget.style.borderColor = '#e1e8ed';
            }}
          >
            <div style={{ fontSize: '2rem', marginBottom: '0.5rem' }}><FaFileAlt size={32} color="#2c7da0" /></div>
            <h3 style={{ color: '#2c7da0', marginBottom: '0.5rem' }}>Sign Up</h3>
            <p style={{ color: '#636e72', margin: 0 }}>Create a new ophthalmologist account</p>
          </div>
        </div>

        <button 
          onClick={() => navigate('/select-role')}
          style={{
            padding: '0.8rem 1.5rem',
            backgroundColor: 'transparent',
            color: '#2c7da0',
            border: '2px solid #2c7da0',
            borderRadius: '50px',
            cursor: 'pointer',
          }}
        >
          ← Back to Role Selection
        </button>
      </div>
    </div>
  );
}
