import React, { useState } from 'react';
import { FaFileImage, FaExpand } from 'react-icons/fa';

/** Scan thumbnail that opens full size. `url` is a signed link from getScanImageUrl. */
export default function ScanImage({ url, alt = 'Eye scan', size = 140, loading = false }) {
  const [open, setOpen] = useState(false);
  const [failed, setFailed] = useState(false);

  const box = {
    width: size,
    height: size,
    borderRadius: '12px',
    backgroundColor: '#f0f4f8',
    border: '1px solid #e2e8f0',
    display: 'flex',
    alignItems: 'center',
    justifyContent: 'center',
    overflow: 'hidden',
    flexShrink: 0,
  };

  if (loading) {
    return <div style={{ ...box, color: '#94a3b8', fontSize: '0.8rem' }}>Loading…</div>;
  }

  if (!url || failed) {
    return (
      <div style={{ ...box, flexDirection: 'column', color: '#94a3b8', fontSize: '0.75rem', textAlign: 'center', padding: '0.5rem' }}>
        <FaFileImage size={28} />
        <span style={{ marginTop: '0.35rem' }}>Image unavailable</span>
      </div>
    );
  }

  return (
    <>
      <button
        type="button"
        onClick={(e) => {
          e.stopPropagation();
          setOpen(true);
        }}
        title="View full size"
        style={{ ...box, padding: 0, cursor: 'zoom-in', position: 'relative' }}
      >
        <img
          src={url}
          alt={alt}
          onError={() => setFailed(true)}
          style={{ width: '100%', height: '100%', objectFit: 'cover' }}
        />
        <span
          style={{
            position: 'absolute',
            right: 6,
            bottom: 6,
            backgroundColor: 'rgba(15,23,42,0.6)',
            color: 'white',
            borderRadius: 6,
            padding: '3px 5px',
            display: 'inline-flex',
          }}
        >
          <FaExpand size={10} />
        </span>
      </button>
      {open && (
        <div
          role="dialog"
          aria-modal="true"
          onClick={(e) => {
            e.stopPropagation();
            setOpen(false);
          }}
          style={{
            position: 'fixed',
            inset: 0,
            backgroundColor: 'rgba(0,0,0,0.85)',
            display: 'flex',
            alignItems: 'center',
            justifyContent: 'center',
            zIndex: 3000,
            cursor: 'zoom-out',
            padding: '1rem',
          }}
        >
          <img src={url} alt={alt} style={{ maxWidth: '95%', maxHeight: '92vh', borderRadius: '8px' }} />
        </div>
      )}
    </>
  );
}
