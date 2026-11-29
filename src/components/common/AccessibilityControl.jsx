import React, { useEffect, useRef, useState } from 'react';
import { useLocation } from 'react-router-dom';
import { FaUniversalAccess, FaTimes, FaVolumeUp, FaStop } from 'react-icons/fa';
import {
  loadAccessibilityPrefs,
  saveAccessibilityPrefs,
} from '../../utils/accessibilityPrefs';

const deepSightBlue = '#2c7da0';

const canSpeak = () =>
  typeof window !== 'undefined' && 'speechSynthesis' in window && typeof window.SpeechSynthesisUtterance === 'function';

function readablePageText() {
  const main = document.getElementById('main-content');
  if (!main) return '';
  const clone = main.cloneNode(true);
  clone.querySelectorAll('script, style, svg, [aria-hidden="true"]').forEach((node) => node.remove());
  return (clone.innerText || clone.textContent || '')
    .replace(/\s+\n/g, '\n')
    .replace(/\n{2,}/g, '\n')
    .trim();
}

export default function AccessibilityControl() {
  const [open, setOpen] = useState(false);
  const [prefs, setPrefs] = useState(() => loadAccessibilityPrefs());
  const [speaking, setSpeaking] = useState(false);
  const panelRef = useRef(null);
  const location = useLocation();

  useEffect(() => {
    loadAccessibilityPrefs();
  }, []);

  useEffect(() => {
    if (!open) return undefined;
    const onKey = (event) => {
      if (event.key === 'Escape') setOpen(false);
    };
    window.addEventListener('keydown', onKey);
    panelRef.current?.focus();
    return () => window.removeEventListener('keydown', onKey);
  }, [open]);

  // Stop reading when the user moves to another page or leaves.
  useEffect(() => {
    if (canSpeak()) window.speechSynthesis.cancel();
    setSpeaking(false);
  }, [location.pathname]);

  useEffect(() => () => {
    if (canSpeak()) window.speechSynthesis.cancel();
  }, []);

  const update = (patch) => {
    setPrefs(saveAccessibilityPrefs({ ...prefs, ...patch }));
  };

  const stopReading = () => {
    if (canSpeak()) window.speechSynthesis.cancel();
    setSpeaking(false);
  };

  const readAloud = () => {
    if (!canSpeak()) return;
    const text = readablePageText();
    if (!text) return;
    window.speechSynthesis.cancel();
    const utterance = new window.SpeechSynthesisUtterance(text);
    utterance.lang = 'en-ZA';
    utterance.rate = 0.95;
    utterance.onend = () => setSpeaking(false);
    utterance.onerror = () => setSpeaking(false);
    setSpeaking(true);
    setOpen(false);
    window.speechSynthesis.speak(utterance);
  };

  const actionButton = {
    display: 'flex',
    alignItems: 'center',
    justifyContent: 'center',
    gap: 8,
    width: '100%',
    padding: '10px 12px',
    borderRadius: 8,
    fontSize: 14,
    fontWeight: 600,
    cursor: 'pointer',
  };

  return (
    <>
      {speaking && (
        <button
          type="button"
          onClick={stopReading}
          aria-label="Stop reading aloud"
          style={{
            position: 'fixed',
            right: 72,
            bottom: 20,
            zIndex: 10040,
            padding: '10px 14px',
            borderRadius: 24,
            border: 'none',
            background: '#c0392b',
            color: '#fff',
            fontWeight: 600,
            fontSize: 14,
            cursor: 'pointer',
            boxShadow: '0 4px 14px rgba(0,0,0,0.18)',
            display: 'flex',
            alignItems: 'center',
            gap: 8,
          }}
        >
          <FaStop aria-hidden="true" /> Stop reading
        </button>
      )}

      <button
        type="button"
        onClick={() => setOpen((v) => !v)}
        aria-expanded={open}
        aria-controls="ds-a11y-panel"
        aria-label="Accessibility options"
        title="Accessibility"
        style={{
          position: 'fixed',
          right: 16,
          bottom: 16,
          zIndex: 10040,
          width: 48,
          height: 48,
          borderRadius: '50%',
          border: `2px solid ${deepSightBlue}`,
          background: '#fff',
          color: deepSightBlue,
          cursor: 'pointer',
          boxShadow: '0 4px 14px rgba(0,0,0,0.18)',
          display: 'flex',
          alignItems: 'center',
          justifyContent: 'center',
        }}
      >
        <FaUniversalAccess size={22} aria-hidden="true" />
      </button>

      {open && (
        <div
          id="ds-a11y-panel"
          ref={panelRef}
          role="dialog"
          aria-modal="true"
          aria-labelledby="ds-a11y-title"
          tabIndex={-1}
          style={{
            position: 'fixed',
            right: 16,
            bottom: 76,
            zIndex: 10041,
            width: 300,
            maxWidth: 'calc(100vw - 32px)',
            background: '#fff',
            border: `1px solid ${deepSightBlue}`,
            borderRadius: 12,
            boxShadow: '0 10px 30px rgba(0,0,0,0.18)',
            padding: '14px 16px 16px',
          }}
        >
          <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center', marginBottom: 10 }}>
            <strong id="ds-a11y-title" style={{ color: '#2d3436', fontSize: 15 }}>Accessibility</strong>
            <button
              type="button"
              onClick={() => setOpen(false)}
              aria-label="Close accessibility options"
              style={{ background: 'none', border: 'none', cursor: 'pointer', color: '#64748b', padding: 4 }}
            >
              <FaTimes aria-hidden="true" />
            </button>
          </div>
          <p style={{ margin: '0 0 12px', color: '#64748b', fontSize: 13, lineHeight: 1.45 }}>
            These options are off by default. Turning them on does not change how the clinic works.
          </p>

          {canSpeak() && (
            <button
              type="button"
              onClick={readAloud}
              style={{
                ...actionButton,
                marginBottom: 12,
                border: 'none',
                background: deepSightBlue,
                color: '#fff',
              }}
            >
              <FaVolumeUp aria-hidden="true" /> Read this page aloud
            </button>
          )}

          <label style={{ display: 'flex', gap: 10, alignItems: 'flex-start', marginBottom: 10, cursor: 'pointer', color: '#2d3436', fontSize: 14 }}>
            <input
              type="checkbox"
              checked={prefs.largeText}
              onChange={(e) => update({ largeText: e.target.checked })}
              style={{ marginTop: 3 }}
            />
            <span>Larger text</span>
          </label>
          <label style={{ display: 'flex', gap: 10, alignItems: 'flex-start', cursor: 'pointer', color: '#2d3436', fontSize: 14 }}>
            <input
              type="checkbox"
              checked={prefs.easierToSee}
              onChange={(e) => update({ easierToSee: e.target.checked })}
              style={{ marginTop: 3 }}
            />
            <span>Easier to see (stronger outlines and underlined links)</span>
          </label>
        </div>
      )}
    </>
  );
}
