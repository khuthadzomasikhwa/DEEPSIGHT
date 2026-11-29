import React from 'react';

const overlayStyle = {
  position: 'fixed',
  top: 0,
  left: 0,
  right: 0,
  bottom: 0,
  backgroundColor: 'rgba(15, 23, 32, 0.55)',
  display: 'flex',
  alignItems: 'center',
  justifyContent: 'center',
  zIndex: 2000,
  padding: '20px',
};

const panelStyle = {
  backgroundColor: 'white',
  borderRadius: '16px',
  maxWidth: '480px',
  width: '100%',
  padding: '28px',
  boxShadow: '0 20px 50px rgba(0, 0, 0, 0.2)',
};

export default function ConfirmDialog({
  open,
  title,
  children,
  cancelLabel = 'Cancel',
  confirmLabel = 'Confirm',
  confirmColor = '#2c7da0',
  busy = false,
  busyLabel,
  onCancel,
  onConfirm,
}) {
  if (!open) return null;

  return (
    <div onClick={() => { if (!busy) onCancel?.(); }} style={overlayStyle}>
      <div
        onClick={(e) => e.stopPropagation()}
        role="dialog"
        aria-modal="true"
        aria-labelledby="confirm-dialog-title"
        style={panelStyle}
      >
        <h2
          id="confirm-dialog-title"
          style={{ margin: '0 0 12px 0', color: '#2c3e50', fontSize: '1.35rem', fontWeight: 600 }}
        >
          {title}
        </h2>
        <div style={{ margin: '0 0 24px 0', color: '#495057', lineHeight: 1.55, fontSize: '15px' }}>
          {children}
        </div>
        <div style={{ display: 'flex', justifyContent: 'flex-end', gap: '10px', flexWrap: 'wrap' }}>
          <button
            type="button"
            onClick={onCancel}
            disabled={busy}
            style={{
              padding: '12px 24px',
              backgroundColor: 'transparent',
              color: '#2c7da0',
              border: '2px solid #2c7da0',
              borderRadius: '8px',
              cursor: busy ? 'not-allowed' : 'pointer',
              fontSize: '14px',
              fontWeight: 500,
              opacity: busy ? 0.6 : 1,
            }}
          >
            {cancelLabel}
          </button>
          <button
            type="button"
            onClick={onConfirm}
            disabled={busy}
            style={{
              padding: '12px 24px',
              backgroundColor: busy ? '#6c757d' : confirmColor,
              color: 'white',
              border: 'none',
              borderRadius: '8px',
              cursor: busy ? 'not-allowed' : 'pointer',
              fontSize: '14px',
              fontWeight: 500,
            }}
          >
            {busy ? (busyLabel || 'Please wait...') : confirmLabel}
          </button>
        </div>
      </div>
    </div>
  );
}
