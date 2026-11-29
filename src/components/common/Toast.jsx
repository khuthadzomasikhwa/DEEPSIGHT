import React, { useEffect } from 'react';
import { FaCheckCircle, FaExclamationTriangle, FaInfoCircle, FaTimes } from 'react-icons/fa';

export default function Toast({ message, type = 'error', onClose, duration = 5000 }) {
  useEffect(() => {
    if (duration > 0) {
      const timer = setTimeout(() => {
        onClose();
      }, duration);
      return () => clearTimeout(timer);
    }
  }, [duration, onClose]);

  const types = {
    success: {
      bg: '#4caf50',
      icon: <FaCheckCircle size={20} color="white" />,
      title: 'Success'
    },
    error: {
      bg: '#f44336',
      icon: <FaExclamationTriangle size={20} color="white" />,
      title: 'Oops'
    },
    warning: {
      bg: '#ff9800',
      icon: <FaInfoCircle size={20} color="white" />,
      title: 'Please note'
    },
    info: {
      bg: '#2196f3',
      icon: <FaInfoCircle size={20} color="white" />,
      title: 'Info'
    }
  };

  const currentType = types[type] || types.error;

  return (
    <div style={{
      backgroundColor: currentType.bg,
      color: 'white',
      borderRadius: '12px',
      padding: '12px 20px',
      minWidth: '300px',
      maxWidth: '400px',
      boxShadow: '0 10px 25px rgba(0,0,0,0.2)',
      display: 'flex',
      alignItems: 'center',
      justifyContent: 'space-between',
      gap: '1rem',
      animation: 'slideDown 0.3s ease-out',
    }}>
      <div style={{ display: 'flex', alignItems: 'center', gap: '0.75rem' }}>
        {currentType.icon}
        <div>
          <strong style={{ fontSize: '0.9rem', display: 'block', marginBottom: '0.25rem' }}>
            {currentType.title}
          </strong>
          <span style={{ fontSize: '0.85rem', opacity: 0.95 }}>{message}</span>
        </div>
      </div>
      <button
        onClick={onClose}
        style={{
          background: 'none',
          border: 'none',
          color: 'white',
          cursor: 'pointer',
          padding: '4px',
          display: 'flex',
          alignItems: 'center',
          opacity: 0.7,
          transition: 'opacity 0.2s',
        }}
        onMouseOver={(e) => e.target.style.opacity = '1'}
        onMouseOut={(e) => e.target.style.opacity = '0.7'}
      >
        <FaTimes size={16} />
      </button>
      <style>
        {`
          @keyframes slideDown {
            from {
              transform: translateY(-100%);
              opacity: 0;
            }
            to {
              transform: translateY(0);
              opacity: 1;
            }
          }
        `}
      </style>
    </div>
  );
}
