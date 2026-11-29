import React, { useState } from 'react';
import { FaTrash, FaEye } from 'react-icons/fa';
import { useToast } from '../common/ToastContainer';
import ConfirmDialog from '../common/ConfirmDialog';
import { getFriendlyErrorMessage } from '../../utils/friendlyMessages';
import { canDiscardScan, isHiddenNotEyeScan } from '../../utils/scanVisibility';
import { discardScan, keepScanAsEye } from './doctorData';

const deepSightBlue = '#2c7da0';
const deepSightRed = '#e74c3c';

const buttonStyle = (bg, disabled) => ({
  padding: '8px 16px',
  backgroundColor: disabled ? '#ccc' : bg,
  color: 'white',
  border: 'none',
  borderRadius: '8px',
  cursor: disabled ? 'not-allowed' : 'pointer',
  display: 'inline-flex',
  alignItems: 'center',
  gap: '0.4rem',
  fontSize: '0.85rem',
  fontWeight: 600,
});

/** Discard a mistaken scan, or keep a not-an-eye AI result as a real eye scan. */
export default function ScanMistakeActions({ scan, onDiscarded, onKept, compact = false }) {
  const { addToast } = useToast();
  const [confirm, setConfirm] = useState(null);
  const [busy, setBusy] = useState(false);

  if (!canDiscardScan(scan)) return null;

  const hiddenNotEye = isHiddenNotEyeScan(scan);

  const runDiscard = async () => {
    if (busy) return;
    setBusy(true);
    try {
      const result = await discardScan(scan);
      setConfirm(null);
      if (result.storageCleanupPending) {
        addToast('Scan discarded, but image cleanup could not be confirmed. Please contact the administrator.', 'error');
      } else {
        addToast('That scan was discarded successfully.', 'success');
      }
      onDiscarded?.(scan.id);
    } catch (err) {
      addToast(getFriendlyErrorMessage(err, 'Could not discard this scan. Please try again.'), 'error');
    } finally {
      setBusy(false);
    }
  };

  const runKeep = async () => {
    if (busy) return;
    setBusy(true);
    try {
      const kept = await keepScanAsEye(scan);
      setConfirm(null);
      addToast('This will be kept as an eye scan. The patient can see it, and you can save a diagnosis.', 'success');
      onKept?.(kept);
    } catch (err) {
      addToast(getFriendlyErrorMessage(err, 'Could not keep this scan. Please try again.'), 'error');
    } finally {
      setBusy(false);
    }
  };

  return (
    <>
      <div style={{ display: 'flex', gap: '0.55rem', flexWrap: 'wrap', marginTop: compact ? 0 : '0.85rem' }}>
        {hiddenNotEye && (
          <button type="button" disabled={busy} onClick={() => setConfirm('keep')} style={buttonStyle(deepSightBlue, busy)}>
            <FaEye size={12} /> Keep as an eye scan
          </button>
        )}
        <button type="button" disabled={busy} onClick={() => setConfirm('discard')} style={buttonStyle(deepSightRed, busy)}>
          <FaTrash size={12} /> Discard scan
        </button>
      </div>
      <ConfirmDialog
        open={confirm === 'discard'}
        title="Discard this scan?"
        cancelLabel="Keep it"
        confirmLabel="Yes, discard"
        confirmColor={deepSightRed}
        busy={busy}
        busyLabel="Discarding..."
        onCancel={() => { if (!busy) setConfirm(null); }}
        onConfirm={runDiscard}
      >
        <p style={{ margin: 0 }}>
          {hiddenNotEye
            ? 'The patient cannot see this picture yet. Discard it so it is not kept on their record.'
            : 'The patient will no longer see this scan. Use this if the wrong image was uploaded.'}
        </p>
      </ConfirmDialog>
      <ConfirmDialog
        open={confirm === 'keep'}
        title="Keep this as an eye scan?"
        cancelLabel="Go back"
        confirmLabel="Yes, keep it"
        confirmColor={deepSightBlue}
        busy={busy}
        busyLabel="Saving..."
        onCancel={() => { if (!busy) setConfirm(null); }}
        onConfirm={runKeep}
      >
        <p style={{ margin: 0 }}>
          The AI marked this as not an eye. Keep it only if you can see that it is a real eye photograph.
          The patient will then see it under My Eye Scans.
        </p>
      </ConfirmDialog>
    </>
  );
}
