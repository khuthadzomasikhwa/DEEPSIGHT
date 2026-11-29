import React from 'react';

/** Shown on admin pages when the signed-in admin is a Viewer (read-only). */
export default function AdminReadOnlyBanner({ visible }) {
  if (!visible) return null;
  return (
    <div
      style={{
        backgroundColor: '#fff3cd',
        color: '#856404',
        border: '1px solid #ffeeba',
        borderRadius: '10px',
        padding: '12px 16px',
        marginBottom: '16px',
        fontSize: '14px',
        fontWeight: 600,
      }}
    >
      Viewer mode: you can view records only. Changes are disabled.
    </div>
  );
}
