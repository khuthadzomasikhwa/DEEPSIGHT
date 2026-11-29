import { useNavigate } from 'react-router-dom';
import { useAuth } from '../../contexts/AuthProvider';
import { useEffect } from 'react';
import { FaEye, FaUserMd, FaUserCog, FaUser } from 'react-icons/fa';

export default function RoleSelection() {
  const navigate = useNavigate();
  const { user: currentUser, role } = useAuth();

  // Redirect if user is already logged in
  useEffect(() => {
    if (currentUser && role) {
      switch (role) {
        case 'patient':
          navigate('/patient-dashboard', { replace: true });
          break;
        case 'ophthalmologist':
          navigate('/ophthalmologist-dashboard', { replace: true });
          break;
        case 'admin':
          navigate('/admin-dashboard', { replace: true });
          break;
        default:
          break;
      }
    }
  }, [currentUser, role, navigate]);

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
        maxWidth: '1000px',
        width: '100%',
        textAlign: 'center',
      }}>
        <div style={{ marginBottom: '2rem' }}>
          <FaEye size={64} color="#2c7da0" />
          <h1 style={{ fontSize: '2.5rem', color: '#2d3436', marginTop: '1rem', marginBottom: '0.5rem' }}>
            Select Your Role
          </h1>
          <p style={{ fontSize: '1.1rem', color: '#636e72' }}>
            Choose how you'll be using DeepSight
          </p>
        </div>
        
        <div style={{
          display: 'grid',
          gridTemplateColumns: 'repeat(auto-fit, minmax(250px, 1fr))',
          gap: '2rem',
          marginBottom: '2rem',
        }}>
          {/* Patient Card */}
          <div 
            onClick={() => navigate('/patient-signin')}
            style={{
              backgroundColor: 'white',
              borderRadius: '12px',
              padding: '2rem',
              cursor: 'pointer',
              transition: 'all 0.3s ease',
              boxShadow: '0 4px 12px rgba(0,0,0,0.1)',
              textAlign: 'center',
              border: '1px solid #e1e8ed',
            }}
            onMouseOver={(e) => {
              e.currentTarget.style.transform = 'translateY(-5px)';
              e.currentTarget.style.boxShadow = '0 8px 20px rgba(44,125,160,0.15)';
              e.currentTarget.style.borderColor = '#2c7da0';
            }}
            onMouseOut={(e) => {
              e.currentTarget.style.transform = 'translateY(0)';
              e.currentTarget.style.boxShadow = '0 4px 12px rgba(0,0,0,0.1)';
              e.currentTarget.style.borderColor = '#e1e8ed';
            }}
          >
            <div style={{ marginBottom: '1rem' }}>
              <FaUser size={48} color="#2c7da0" />
            </div>
            <h3 style={{ color: '#2d3436', marginBottom: '0.75rem', fontSize: '1.5rem' }}>Patient</h3>
            <p style={{ color: '#636e72', margin: 0, fontSize: '0.95rem' }}>I want to receive eye care and view my reports</p>
          </div>
          
          {/* Ophthalmologist Card */}
          <div 
            onClick={() => navigate('/ophthalmologist-signin')}
            style={{
              backgroundColor: 'white',
              borderRadius: '12px',
              padding: '2rem',
              cursor: 'pointer',
              transition: 'all 0.3s ease',
              boxShadow: '0 4px 12px rgba(0,0,0,0.1)',
              textAlign: 'center',
              border: '1px solid #e1e8ed',
            }}
            onMouseOver={(e) => {
              e.currentTarget.style.transform = 'translateY(-5px)';
              e.currentTarget.style.boxShadow = '0 8px 20px rgba(44,125,160,0.15)';
              e.currentTarget.style.borderColor = '#2c7da0';
            }}
            onMouseOut={(e) => {
              e.currentTarget.style.transform = 'translateY(0)';
              e.currentTarget.style.boxShadow = '0 4px 12px rgba(0,0,0,0.1)';
              e.currentTarget.style.borderColor = '#e1e8ed';
            }}
          >
            <div style={{ marginBottom: '1rem' }}>
              <FaUserMd size={48} color="#2c7da0" />
            </div>
            <h3 style={{ color: '#2d3436', marginBottom: '0.75rem', fontSize: '1.5rem' }}>Ophthalmologist</h3>
            <p style={{ color: '#636e72', margin: 0, fontSize: '0.95rem' }}>I provide eye care and diagnose patients</p>
          </div>

          {/* Admin Card */}
          <div 
            onClick={() => navigate('/admin-signin')}
            style={{
              backgroundColor: 'white',
              borderRadius: '12px',
              padding: '2rem',
              cursor: 'pointer',
              transition: 'all 0.3s ease',
              boxShadow: '0 4px 12px rgba(0,0,0,0.1)',
              textAlign: 'center',
              border: '1px solid #e1e8ed',
            }}
            onMouseOver={(e) => {
              e.currentTarget.style.transform = 'translateY(-5px)';
              e.currentTarget.style.boxShadow = '0 8px 20px rgba(44,125,160,0.15)';
              e.currentTarget.style.borderColor = '#2c7da0';
            }}
            onMouseOut={(e) => {
              e.currentTarget.style.transform = 'translateY(0)';
              e.currentTarget.style.boxShadow = '0 4px 12px rgba(0,0,0,0.1)';
              e.currentTarget.style.borderColor = '#e1e8ed';
            }}
          >
            <div style={{ marginBottom: '1rem' }}>
              <FaUserCog size={48} color="#2c7da0" />
            </div>
            <h3 style={{ color: '#2d3436', marginBottom: '0.75rem', fontSize: '1.5rem' }}>Administrator</h3>
            <p style={{ color: '#636e72', margin: 0, fontSize: '0.95rem' }}>I manage the system and users</p>
          </div>
        </div>

        {/* Back Button */}
        <div>
          <button 
            onClick={() => navigate('/welcome')}
            style={{
              padding: '0.8rem 2rem',
              fontSize: '1rem',
              backgroundColor: 'transparent',
              color: '#2c7da0',
              border: '2px solid #2c7da0',
              borderRadius: '50px',
              cursor: 'pointer',
              transition: 'all 0.3s ease',
            }}
            onMouseOver={(e) => {
              e.target.style.backgroundColor = '#2c7da0';
              e.target.style.color = 'white';
            }}
            onMouseOut={(e) => {
              e.target.style.backgroundColor = 'transparent';
              e.target.style.color = '#2c7da0';
            }}
          >
            ← Back
          </button>
        </div>
      </div>
    </div>
  );
}
