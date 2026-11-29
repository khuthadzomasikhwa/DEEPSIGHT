import React, { useState, useRef, useEffect } from 'react';
import { FaCheck, FaCheckDouble, FaEllipsisV, FaPen, FaTrash, FaReply } from 'react-icons/fa';
import {
  canDeleteForEveryone,
  canDeleteForMe,
  canEditMessage,
  findMessageById,
  formatMessageTime,
  getReplyPreviewText,
  getTickStatus,
  isDeletedForEveryone,
} from '../../utils/chatMessages';
import { useToast } from './ToastContainer';
import { getFriendlyErrorMessage } from '../../utils/friendlyMessages';

const deepSightBlue = '#2c7da0';

function MessageTicks({ status, onLightBubble }) {
  const color =
    status === 'read' ? '#53bdeb' : onLightBubble ? 'rgba(255,255,255,0.85)' : '#8a8a8a';

  if (status === 'pending') {
    return <FaCheck size={11} style={{ color, marginLeft: 4, flexShrink: 0 }} title="Sending" />;
  }

  return (
    <FaCheckDouble
      size={11}
      style={{ color, marginLeft: 4, flexShrink: 0 }}
      title={status === 'read' ? 'Read' : 'Delivered'}
    />
  );
}

/**
 * Single chat bubble with reply, ticks, edit, and delete-for-me / delete-for-everyone.
 */
export default function ChatMessageBubble({
  message,
  messages,
  currentUserId,
  onEdit,
  onDeleteForMe,
  onDeleteForEveryone,
  onReply,
  onJumpToMessage,
}) {
  const mine = message.sender_id === currentUserId;
  const deletedEveryone = isDeletedForEveryone(message);
  const canEdit = canEditMessage(message, currentUserId);
  const canRemoveForEveryone = canDeleteForEveryone(message, currentUserId);
  const canRemoveForMe = canDeleteForMe(message, currentUserId);
  const canReply = !message._pending && !deletedEveryone && Boolean(message.id) && !String(message.id).startsWith('pending_');
  const showMenu = canReply || canEdit || canRemoveForMe;
  const [menuOpen, setMenuOpen] = useState(false);
  const [editing, setEditing] = useState(false);
  const [draft, setDraft] = useState(message.content || '');
  const [showDeleteChoices, setShowDeleteChoices] = useState(false);
  const [busy, setBusy] = useState(false);
  const menuRef = useRef(null);
  const { addToast } = useToast();

  const repliedMessage = findMessageById(messages, message.reply_to_id);

  useEffect(() => {
    setDraft(message.content || '');
  }, [message.content, message.id]);

  useEffect(() => {
    if (!menuOpen && !showDeleteChoices) return undefined;
    const onDoc = (e) => {
      if (menuRef.current && !menuRef.current.contains(e.target)) {
        setMenuOpen(false);
        setShowDeleteChoices(false);
      }
    };
    document.addEventListener('mousedown', onDoc);
    return () => document.removeEventListener('mousedown', onDoc);
  }, [menuOpen, showDeleteChoices]);

  const tickStatus = mine ? getTickStatus(message) : null;

  const saveEdit = async () => {
    const next = draft.trim();
    const original = String(message.content || '').trim();
    if (!next || busy) return;
    if (next === original) {
      setDraft(original);
      setEditing(false);
      setMenuOpen(false);
      return;
    }
    setBusy(true);
    try {
      const saved = await onEdit?.(message, next);
      if (saved === false) return;
      setEditing(false);
      setMenuOpen(false);
    } catch (err) {
      addToast(getFriendlyErrorMessage(err, 'Could not edit message. Please try again.'), 'error');
    } finally {
      setBusy(false);
    }
  };

  const runDelete = async (mode) => {
    setBusy(true);
    try {
      if (mode === 'me') await onDeleteForMe?.(message);
      else await onDeleteForEveryone?.(message);
      setShowDeleteChoices(false);
      setMenuOpen(false);
    } catch (err) {
      addToast(getFriendlyErrorMessage(err, 'Could not delete message. Please try again.'), 'error');
    } finally {
      setBusy(false);
    }
  };

  return (
    <div
      id={`chat-msg-${message.id}`}
      style={{
        marginBottom: 12,
        display: 'flex',
        justifyContent: mine ? 'flex-end' : 'flex-start',
        alignItems: 'flex-start',
        gap: 4,
      }}
    >
      <div style={{ position: 'relative', maxWidth: '75%' }} ref={menuRef}>
        {showMenu && !editing && (
          <button
            type="button"
            aria-label="Message options"
            onClick={() => {
              setMenuOpen((v) => !v);
              setShowDeleteChoices(false);
            }}
            style={{
              position: 'absolute',
              top: 4,
              ...(mine ? { left: -28 } : { right: -28 }),
              border: 'none',
              background: 'transparent',
              color: '#95a5a6',
              cursor: 'pointer',
              padding: 4,
              lineHeight: 1,
            }}
          >
            <FaEllipsisV size={12} />
          </button>
        )}

        {menuOpen && !editing && (
          <div
            style={{
              position: 'absolute',
              top: 0,
              ...(mine ? { left: -150 } : { right: -150 }),
              width: 138,
              background: 'white',
              borderRadius: 10,
              boxShadow: '0 8px 24px rgba(0,0,0,0.12)',
              zIndex: 20,
              overflow: 'hidden',
              border: '1px solid #eef1f4',
            }}
          >
            {!showDeleteChoices ? (
              <>
                {canReply && (
                  <button
                    type="button"
                    onClick={() => {
                      onReply?.(message);
                      setMenuOpen(false);
                    }}
                    style={menuBtnStyle}
                  >
                    <FaReply size={11} /> Reply
                  </button>
                )}
                {canEdit && (
                  <button
                    type="button"
                    onClick={() => {
                      setEditing(true);
                      setMenuOpen(false);
                    }}
                    style={menuBtnStyle}
                  >
                    <FaPen size={11} /> Edit
                  </button>
                )}
                {canRemoveForMe && (
                  <button
                    type="button"
                    onClick={() => setShowDeleteChoices(true)}
                    style={{ ...menuBtnStyle, color: '#c0392b' }}
                  >
                    <FaTrash size={11} /> Delete
                  </button>
                )}
              </>
            ) : (
              <>
                <div style={{ padding: '8px 12px', fontSize: 11, color: '#636e72', borderBottom: '1px solid #f0f0f0' }}>
                  Delete message
                </div>
                <button type="button" disabled={busy} onClick={() => runDelete('me')} style={menuBtnStyle}>
                  Delete for me
                </button>
                {canRemoveForEveryone && (
                  <button
                    type="button"
                    disabled={busy}
                    onClick={() => runDelete('everyone')}
                    style={{ ...menuBtnStyle, color: '#c0392b' }}
                  >
                    Delete for everyone
                  </button>
                )}
                <button
                  type="button"
                  onClick={() => setShowDeleteChoices(false)}
                  style={{ ...menuBtnStyle, color: '#636e72' }}
                >
                  Cancel
                </button>
              </>
            )}
          </div>
        )}

        <div
          style={{
            background: mine ? deepSightBlue : '#e6e6e6',
            color: mine ? 'white' : '#333',
            padding: '10px 15px',
            borderRadius: 18,
            fontSize: '0.9rem',
            opacity: message._pending ? 0.75 : 1,
          }}
        >
          {message.reply_to_id && !deletedEveryone && !editing && (
            <button
              type="button"
              onClick={() => onJumpToMessage?.(message.reply_to_id)}
              style={{
                display: 'block',
                width: '100%',
                textAlign: 'left',
                border: 'none',
                cursor: repliedMessage ? 'pointer' : 'default',
                marginBottom: 8,
                padding: '6px 8px',
                borderRadius: 8,
                borderLeft: `3px solid ${mine ? 'rgba(255,255,255,0.85)' : deepSightBlue}`,
                background: mine ? 'rgba(0,0,0,0.18)' : 'rgba(255,255,255,0.75)',
                color: mine ? 'rgba(255,255,255,0.95)' : '#2d3436',
              }}
            >
              <div style={{ fontSize: 10, fontWeight: 700, opacity: 0.85, marginBottom: 2 }}>
                {repliedMessage
                  ? repliedMessage.sender_id === currentUserId
                    ? 'You'
                    : 'Reply'
                  : 'Reply'}
              </div>
              <div
                style={{
                  fontSize: 12,
                  whiteSpace: 'nowrap',
                  overflow: 'hidden',
                  textOverflow: 'ellipsis',
                }}
              >
                {getReplyPreviewText(repliedMessage)}
              </div>
            </button>
          )}

          {deletedEveryone ? (
            <em style={{ opacity: 0.85, fontSize: '0.85rem' }}>This message was deleted</em>
          ) : editing ? (
            <div>
              <textarea
                value={draft}
                onChange={(e) => setDraft(e.target.value)}
                rows={3}
                style={{
                  width: '100%',
                  boxSizing: 'border-box',
                  borderRadius: 8,
                  border: '1px solid rgba(255,255,255,0.4)',
                  padding: 8,
                  resize: 'vertical',
                  fontFamily: 'inherit',
                  fontSize: '0.9rem',
                  color: '#2d3436',
                }}
              />
              <div style={{ display: 'flex', justifyContent: 'flex-end', gap: 8, marginTop: 8 }}>
                <button
                  type="button"
                  onClick={() => {
                    setDraft(message.content || '');
                    setEditing(false);
                  }}
                  style={inlineBtnStyle}
                  disabled={busy}
                >
                  Cancel
                </button>
                <button
                  type="button"
                  onClick={saveEdit}
                  style={{
                    ...inlineBtnStyle,
                    background: 'white',
                    color: deepSightBlue,
                    fontWeight: 700,
                    cursor: busy || !draft.trim() ? 'not-allowed' : 'pointer',
                  }}
                  disabled={busy || !draft.trim()}
                >
                  {busy ? 'Saving…' : 'Save'}
                </button>
              </div>
            </div>
          ) : (
            <>
              <div style={{ whiteSpace: 'pre-wrap', wordBreak: 'break-word' }}>{message.content}</div>
              <div
                style={{
                  fontSize: '0.65rem',
                  marginTop: 4,
                  opacity: 0.85,
                  display: 'flex',
                  alignItems: 'center',
                  justifyContent: 'flex-end',
                  gap: 2,
                }}
              >
                {message.edited_at && !deletedEveryone && (
                  <span style={{ marginRight: 4, fontStyle: 'italic' }}>edited</span>
                )}
                <span>{formatMessageTime(message.created_at)}</span>
                {mine && tickStatus && <MessageTicks status={tickStatus} onLightBubble />}
              </div>
            </>
          )}
        </div>
      </div>
    </div>
  );
}

const menuBtnStyle = {
  display: 'flex',
  alignItems: 'center',
  gap: 8,
  width: '100%',
  border: 'none',
  background: 'transparent',
  padding: '10px 12px',
  cursor: 'pointer',
  fontSize: 13,
  textAlign: 'left',
  color: '#2d3436',
};

const inlineBtnStyle = {
  border: 'none',
  background: 'rgba(0,0,0,0.15)',
  color: 'white',
  borderRadius: 8,
  padding: '6px 10px',
  cursor: 'pointer',
  fontSize: 12,
};
