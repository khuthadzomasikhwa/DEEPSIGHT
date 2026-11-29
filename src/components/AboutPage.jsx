import React from 'react';
import { useNavigate } from 'react-router-dom';
import { FaEye, FaBrain, FaShieldAlt, FaMicroscope, FaUserMd, FaClock, FaArrowLeft } from 'react-icons/fa';
import { CLINIC_HOURS_TEXT } from '../utils/appointmentTime';

export default function AboutPage() {
  const navigate = useNavigate();

  return (
    <div style={{ 
      minHeight: '100vh', 
      backgroundColor: '#f8f9fa',
      padding: 'clamp(2rem, 6vw, 4rem) clamp(1rem, 4vw, 2rem)',
    }}>
      <div style={{ maxWidth: '1200px', margin: '0 auto' }}>
        <div style={{ textAlign: 'center', marginBottom: '3rem' }}>
          <FaEye size={64} color="#2c7da0" />
          <h1 style={{ fontSize: 'clamp(2rem, 6vw, 3rem)', color: '#2d3436', marginTop: '1rem' }}>About DeepSight</h1>
          <p style={{ fontSize: '1.2rem', color: '#636e72', maxWidth: '700px', margin: '1rem auto 0' }}>
            AI-assisted eye screening, reviewed by an ophthalmologist
          </p>
        </div>

        {/* Our Mission */}
        <div style={{ 
          backgroundColor: 'white', 
          borderRadius: '12px', 
          padding: '2rem', 
          marginBottom: '2rem',
          boxShadow: '0 2px 10px rgba(0,0,0,0.08)'
        }}>
          <h2 style={{ color: '#2c7da0', marginBottom: '1rem', display: 'flex', alignItems: 'center', gap: '0.5rem' }}>
            <FaEye /> Our Mission
          </h2>
          <p style={{ fontSize: '1.1rem', lineHeight: '1.6', color: '#636e72' }}>
            To help ophthalmologists spot signs of eye disease earlier using Artificial Intelligence, making eye care
            easier to access for everyone.
          </p>
        </div>

        {/* Our Team */}
        <div style={{ 
          backgroundColor: 'white', 
          borderRadius: '12px', 
          padding: '2rem', 
          marginBottom: '2rem',
          boxShadow: '0 2px 10px rgba(0,0,0,0.08)'
        }}>
          <h2 style={{ color: '#2c7da0', marginBottom: '1rem', display: 'flex', alignItems: 'center', gap: '0.5rem' }}>
            <FaUserMd /> Our Team
          </h2>
          <p style={{ fontSize: '1.1rem', lineHeight: '1.6', color: '#636e72' }}>
            DeepSight brings together ophthalmologists, the people who build the AI screening tool, and clinic
            support staff, all focused on your eye health and early detection.
          </p>
        </div>

        {/* Our Technology */}
        <div style={{ 
          backgroundColor: 'white', 
          borderRadius: '12px', 
          padding: '2rem', 
          marginBottom: '2rem',
          boxShadow: '0 2px 10px rgba(0,0,0,0.08)'
        }}>
          <h2 style={{ color: '#2c7da0', marginBottom: '1rem', display: 'flex', alignItems: 'center', gap: '0.5rem' }}>
            <FaBrain /> Our Technology
          </h2>
          <ul style={{ listStyle: 'none', padding: 0 }}>
            <li style={{ padding: '0.5rem 0', display: 'flex', alignItems: 'center', gap: '0.5rem', color: '#636e72' }}>
              <span style={{ color: '#2c7da0' }}>✓</span> A convolutional neural network (CNN) trained on eye scan images
            </li>
            <li style={{ padding: '0.5rem 0', display: 'flex', alignItems: 'center', gap: '0.5rem', color: '#636e72' }}>
              <span style={{ color: '#2c7da0' }}>✓</span> Built on the TensorFlow MobileNetV2 architecture
            </li>
            <li style={{ padding: '0.5rem 0', display: 'flex', alignItems: 'center', gap: '0.5rem', color: '#636e72' }}>
              <span style={{ color: '#2c7da0' }}>✓</span> Looks for signs of diabetic retinopathy, glaucoma, cataract and AMD
            </li>
            <li style={{ padding: '0.5rem 0', display: 'flex', alignItems: 'center', gap: '0.5rem', color: '#636e72' }}>
              <span style={{ color: '#2c7da0' }}>✓</span> Every AI result is a preliminary finding that an ophthalmologist reviews
            </li>
          </ul>
        </div>

        {/* Support Hours */}
        <div style={{ 
          backgroundColor: 'white', 
          borderRadius: '12px', 
          padding: '2rem', 
          marginBottom: '2rem',
          boxShadow: '0 2px 10px rgba(0,0,0,0.08)'
        }}>
          <h2 style={{ color: '#2c7da0', marginBottom: '1rem', display: 'flex', alignItems: 'center', gap: '0.5rem' }}>
            <FaClock /> Clinic Hours
          </h2>
          <p style={{ fontSize: '1.1rem', lineHeight: '1.6', color: '#636e72', margin: 0 }}>{CLINIC_HOURS_TEXT}</p>
        </div>

        {/* Highlights Section */}
        <div style={{ 
          display: 'grid', 
          gridTemplateColumns: 'repeat(auto-fit, minmax(min(100%, 220px), 1fr))', 
          gap: '1.5rem',
          marginBottom: '2rem'
        }}>
          <div style={{ backgroundColor: '#e8f4fc', borderRadius: '12px', padding: '1.5rem', textAlign: 'center' }}>
            <FaMicroscope size={32} color="#2c7da0" />
            <h3 style={{ fontSize: '1.3rem', margin: '0.5rem 0', color: '#2c7da0' }}>AI-Assisted</h3>
            <p style={{ color: '#636e72', margin: 0 }}>Screening support from eye scans</p>
          </div>
          <div style={{ backgroundColor: '#e8f4fc', borderRadius: '12px', padding: '1.5rem', textAlign: 'center' }}>
            <FaUserMd size={32} color="#2c7da0" />
            <h3 style={{ fontSize: '1.3rem', margin: '0.5rem 0', color: '#2c7da0' }}>Specialist Reviewed</h3>
            <p style={{ color: '#636e72', margin: 0 }}>An ophthalmologist makes the final diagnosis</p>
          </div>
          <div style={{ backgroundColor: '#e8f4fc', borderRadius: '12px', padding: '1.5rem', textAlign: 'center' }}>
            <FaShieldAlt size={32} color="#2c7da0" />
            <h3 style={{ fontSize: '1.3rem', margin: '0.5rem 0', color: '#2c7da0' }}>Secure Storage</h3>
            <p style={{ color: '#636e72', margin: 0 }}>Your data is stored securely with access controls</p>
          </div>
        </div>

        {/* Buttons - Get Started and Contact Us side by side */}
        <div style={{ display: 'flex', gap: '1rem', justifyContent: 'center', flexWrap: 'wrap', marginBottom: '1.5rem' }}>
          <button
            onClick={() => navigate('/select-role')}
            style={{
              padding: '1rem 2rem',
              fontSize: '1rem',
              backgroundColor: '#2c7da0',
              color: 'white',
              border: 'none',
              borderRadius: '50px',
              cursor: 'pointer',
              display: 'flex',
              alignItems: 'center',
              gap: '0.5rem',
              transition: 'all 0.3s ease',
            }}
            onMouseOver={(e) => {
              e.currentTarget.style.backgroundColor = '#1d5d7e';
              e.currentTarget.style.transform = 'translateY(-2px)';
            }}
            onMouseOut={(e) => {
              e.currentTarget.style.backgroundColor = '#2c7da0';
              e.currentTarget.style.transform = 'translateY(0)';
            }}
          >
            <FaEye /> Get Started
          </button>
          
          <button
            onClick={() => navigate('/contact')}
            style={{
              padding: '1rem 2rem',
              fontSize: '1rem',
              backgroundColor: 'transparent',
              color: '#2c7da0',
              border: '2px solid #2c7da0',
              borderRadius: '50px',
              cursor: 'pointer',
              transition: 'all 0.3s ease',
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
            Contact Us
          </button>
        </div>

        {/* Back to Welcome Button - Styled like Get Started/Contact Us */}
        <div style={{ textAlign: 'center' }}>
          <button
            onClick={() => navigate('/welcome')}
            style={{
              padding: '0.8rem 1.5rem',
              fontSize: '0.9rem',
              backgroundColor: 'transparent',
              color: '#636e72',
              border: '1px solid #ccc',
              borderRadius: '50px',
              cursor: 'pointer',
              display: 'inline-flex',
              alignItems: 'center',
              gap: '0.5rem',
              transition: 'all 0.3s ease',
            }}
            onMouseOver={(e) => {
              e.currentTarget.style.backgroundColor = '#f0f0f0';
              e.currentTarget.style.transform = 'translateY(-2px)';
            }}
            onMouseOut={(e) => {
              e.currentTarget.style.backgroundColor = 'transparent';
              e.currentTarget.style.transform = 'translateY(0)';
            }}
          >
            <FaArrowLeft /> Back to Welcome
          </button>
        </div>
      </div>
    </div>
  );
}
