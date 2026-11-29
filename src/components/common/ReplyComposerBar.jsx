import React from 'react';
import { FaReply, FaTimes } from 'react-icons/fa';
import { getReplyPreviewText } from '../../utils/chatMessages';

const deepSightBlue = '#2c7da0';

/** Composer banner showing which message is being replied to. */
export default function ReplyComposerBar({ replyTo, currentUserId, onCancel }) {
  if (!replyTo) return null;

  const label = replyTo.sender_id === currentUserId ? 'Replying to yourself' : 'Replying';

  return (
    <div
      style={{
        display: 'flex',
        alignItems: 'center',
        gap: 10,
        padding: '8px 12px',
        marginBottom: 8,
        background: '#eef6fa',
        borderRadius: 10,
        borderLeft: `3px solid ${deepSightBlue}`,
      }}
    >
      <FaReply size={12} color={deepSightBlue} style={{ flexShrink: 0 }} />
      <div style={{ flex: 1, minWidth: 0 }}>
        <div style={{ fontSize: 11, fontWeight: 700, color: deepSightBlue }}>{label}</div>
        <div
          style={{
            fontSize: 12,
            color: '#636e72',
            whiteSpace: 'nowrap',
            overflow: 'hidden',
            textOverflow: 'ellipsis',
          }}
        >
          {getReplyPreviewText(replyTo, 100)}
        </div>
      </div>
      <button
        type="button"
        onClick={onCancel}
        aria-label="Cancel reply"
        style={{
          border: 'none',
          background: 'transparent',
          color: '#95a5a6',
          cursor: 'pointer',
          padding: 4,
          display: 'flex',
        }}
      >
        <FaTimes size={12} />
      </button>
    </div>
  );
}
