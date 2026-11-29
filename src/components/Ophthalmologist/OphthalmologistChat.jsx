import React, { useState, useEffect, useRef } from 'react';
import { useNavigate } from 'react-router-dom';
import { useAuth } from '../../contexts/AuthProvider';
import { supabase } from '../../supabase/client';
import { FaArrowLeft, FaComments, FaUser, FaPaperPlane, FaSearch } from 'react-icons/fa';
import ChatMessageBubble from '../common/ChatMessageBubble';
import ReplyComposerBar from '../common/ReplyComposerBar';
import { useToast } from '../common/ToastContainer';
import {
  addLocalDeletedId,
  deleteMessageForEveryone,
  deleteMessageForMe,
  chatTypingChannel,
  fetchUnreadCountsBySender,
  filterVisibleMessages,
  getLocalDeletedIds,
  insertChatMessage,
  markMessagesRead,
  mergeMessageList,
  updateMessageContent,
  upsertMessage,
} from '../../utils/chatMessages';
import { getFriendlyErrorMessage } from '../../utils/friendlyMessages';
import { doctorTitle } from '../../utils/personNames';
import { PATIENT_COLUMNS, patientDisplay, selectWithFallback } from './doctorData';

const patientDisplayName = (patient) => patientDisplay(patient, 'Patient');

const CHAT_ALLOWED_STATUSES = ['confirmed', 'completed'];

const deepSightBlue = '#2c7da0';
const deepSightBlueDark = '#1d5d7e';
const deepSightBlueLight = '#e8f4f8';

export default function OphthalmologistChat() {
  const { currentUser, profile } = useAuth();
  const navigate = useNavigate();
  const { addToast } = useToast();
  const userId = currentUser?.id;

  const [patients, setPatients] = useState([]);
  const [filteredPatients, setFilteredPatients] = useState([]);
  const [selectedPatient, setSelectedPatient] = useState(null);
  const [messages, setMessages] = useState([]);
  const [messageInput, setMessageInput] = useState('');
  const [searchTerm, setSearchTerm] = useState('');
  const [loading, setLoading] = useState(true);
  const [loadError, setLoadError] = useState('');
  const [reloadKey, setReloadKey] = useState(0);
  const [loadingMessages, setLoadingMessages] = useState(false);
  const [sending, setSending] = useState(false);
  const [unreadByPatient, setUnreadByPatient] = useState({});
  const [localDeletedIds, setLocalDeletedIds] = useState(() => new Set());
  const [replyingTo, setReplyingTo] = useState(null);
  const [patientTyping, setPatientTyping] = useState(false);
  const messagesEndRef = useRef(null);
  const inputRef = useRef(null);
  const typingChannelRef = useRef(null);
  const typingTimerRef = useRef(null);
  const selectedIdRef = useRef(null);

  useEffect(() => {
    selectedIdRef.current = selectedPatient?.id || null;
  }, [selectedPatient?.id]);

  useEffect(() => {
    if (userId) setLocalDeletedIds(getLocalDeletedIds(userId));
  }, [userId]);

  useEffect(() => {
    if (!userId) return undefined;
    let cancelled = false;

    const loadPatientsFromAppointments = async () => {
      setLoading(true);
      setLoadError('');
      try {
        const { data: appointments, error } = await supabase
          .from('appointments')
          .select('patient_id, uid, status')
          .eq('ophthalmologist_id', userId)
          .in('status', CHAT_ALLOWED_STATUSES);

        if (error) throw error;

        const patientIds = [
          ...new Set(
            (appointments || [])
              .map((a) => a.patient_id || a.uid)
              .filter(Boolean)
          ),
        ];

        if (patientIds.length === 0) {
          if (cancelled) return;
          setPatients([]);
          setFilteredPatients([]);
          setUnreadByPatient({});
          return;
        }

        const { data: patientRows, error: patientError } = await selectWithFallback(
          (cols) => supabase.from('patients').select(cols).in('id', patientIds),
          PATIENT_COLUMNS
        );

        if (patientError) throw patientError;

        const list = (patientRows || []).sort((a, b) =>
          patientDisplayName(a).localeCompare(patientDisplayName(b))
        );
        const counts = await fetchUnreadCountsBySender(
          supabase,
          userId,
          list.map((p) => p.id)
        );
        if (cancelled) return;
        setPatients(list);
        setFilteredPatients(list);
        setUnreadByPatient(counts);
      } catch (err) {
        if (cancelled) return;
        setPatients([]);
        setFilteredPatients([]);
        setLoadError(getFriendlyErrorMessage(err, 'Could not load your patients. Please try again.'));
      } finally {
        if (!cancelled) setLoading(false);
      }
    };

    loadPatientsFromAppointments();
    return () => {
      cancelled = true;
    };
  }, [userId, reloadKey]);

  useEffect(() => {
    if (!searchTerm.trim()) {
      setFilteredPatients(patients);
      return;
    }
    const q = searchTerm.toLowerCase();
    setFilteredPatients(
      patients.filter(
        (p) => patientDisplayName(p).toLowerCase().includes(q) || p.email?.toLowerCase().includes(q)
      )
    );
  }, [searchTerm, patients]);

  useEffect(() => {
    if (!userId) return undefined;

    const isOpenChat = (msg) => {
      const openId = selectedIdRef.current;
      if (!openId || !msg) return false;
      return (
        (msg.sender_id === userId && msg.receiver_id === openId) ||
        (msg.sender_id === openId && msg.receiver_id === userId)
      );
    };

    const onIncoming = ({ new: msg }) => {
      if (!msg) return;
      if (!isOpenChat(msg)) {
        if (msg.sender_id && !msg.read) {
          setUnreadByPatient((prev) => ({
            ...prev,
            [msg.sender_id]: (prev[msg.sender_id] || 0) + 1,
          }));
        }
        return;
      }
      setMessages((prev) => mergeMessageList(prev, { ...msg, read: true }));
      markMessagesRead(supabase, [msg.id]).catch(() => {});
      setUnreadByPatient((prev) => ({ ...prev, [msg.sender_id]: 0 }));
    };

    const onOutgoing = ({ new: msg }) => {
      if (isOpenChat(msg)) setMessages((prev) => mergeMessageList(prev, msg));
    };

    const onUpdate = ({ new: msg }) => {
      if (isOpenChat(msg)) setMessages((prev) => upsertMessage(prev, msg));
    };

    const channel = supabase
      .channel(`doctor_chat_inbox_${userId}`)
      .on(
        'postgres_changes',
        { event: 'INSERT', schema: 'public', table: 'messages', filter: `receiver_id=eq.${userId}` },
        onIncoming
      )
      .on(
        'postgres_changes',
        { event: 'INSERT', schema: 'public', table: 'messages', filter: `sender_id=eq.${userId}` },
        onOutgoing
      )
      .on(
        'postgres_changes',
        { event: 'UPDATE', schema: 'public', table: 'messages', filter: `receiver_id=eq.${userId}` },
        onUpdate
      )
      .on(
        'postgres_changes',
        { event: 'UPDATE', schema: 'public', table: 'messages', filter: `sender_id=eq.${userId}` },
        onUpdate
      )
      .subscribe();

    return () => {
      supabase.removeChannel(channel);
    };
  }, [userId]);

  const selectedPatientId = selectedPatient?.id;

  useEffect(() => {
    if (!userId || !selectedPatientId) {
      setMessages([]);
      setReplyingTo(null);
      return undefined;
    }
    let cancelled = false;
    setMessages([]);
    setReplyingTo(null);

    const fetchMessages = async () => {
      setLoadingMessages(true);
      const patientId = selectedPatientId;
      try {
        const { data, error } = await supabase
          .from('messages')
          .select('*')
          .or(
            `and(sender_id.eq.${userId},receiver_id.eq.${patientId}),and(sender_id.eq.${patientId},receiver_id.eq.${userId})`
          )
          .order('created_at', { ascending: true });

        if (error) throw error;
        if (cancelled) return;

        const unread = (data || []).filter(
          (m) => m.sender_id === patientId && !m.read && m.receiver_id === userId
        );
        const unreadIds = new Set(unread.map((m) => m.id));
        setMessages((prev) =>
          (data || []).reduce(
            (list, m) => mergeMessageList(list, unreadIds.has(m.id) ? { ...m, read: true } : m),
            prev
          )
        );
        if (unread.length) {
          setUnreadByPatient((prev) => ({ ...prev, [patientId]: 0 }));
          await markMessagesRead(supabase, [...unreadIds]);
        }
      } catch (err) {
        if (cancelled) return;
        addToast(getFriendlyErrorMessage(err, 'Could not load this conversation. Please try again.'), 'error');
      } finally {
        if (!cancelled) setLoadingMessages(false);
      }
    };

    fetchMessages();
    return () => {
      cancelled = true;
    };
  }, [userId, selectedPatientId, addToast]);

  useEffect(() => {
    if (!userId || !selectedPatientId) {
      setPatientTyping(false);
      return undefined;
    }

    const channel = supabase.channel(chatTypingChannel(userId, selectedPatientId), {
      config: { broadcast: { self: false } },
    });
    channel
      .on('broadcast', { event: 'typing' }, ({ payload }) => {
        if (!payload || payload.from === userId) return;
        setPatientTyping(Boolean(payload.typing));
      })
      .subscribe();
    typingChannelRef.current = channel;

    return () => {
      if (typingTimerRef.current) clearTimeout(typingTimerRef.current);
      channel.send({
        type: 'broadcast',
        event: 'typing',
        payload: { from: userId, typing: false },
      });
      typingChannelRef.current = null;
      supabase.removeChannel(channel);
      setPatientTyping(false);
    };
  }, [userId, selectedPatientId]);

  const announceTyping = (typing) => {
    const channel = typingChannelRef.current;
    if (!channel || !userId) return;
    channel.send({
      type: 'broadcast',
      event: 'typing',
      payload: { from: userId, typing },
    });
  };

  const handleTypingChange = (value) => {
    setMessageInput(value);
    announceTyping(Boolean(value.trim()));
    if (typingTimerRef.current) clearTimeout(typingTimerRef.current);
    typingTimerRef.current = setTimeout(() => announceTyping(false), 1200);
  };

  useEffect(() => {
    messagesEndRef.current?.scrollIntoView({ behavior: 'smooth' });
  }, [messages, patientTyping]);

  const visibleMessages = filterVisibleMessages(messages, userId, localDeletedIds);

  const sendMessage = async () => {
    if (!messageInput.trim() || !userId || !selectedPatient || sending) return;

    setSending(true);
    try {
      const { data: allowed, error: allowError } = await supabase
        .from('appointments')
        .select('id')
        .eq('ophthalmologist_id', userId)
        .or(`patient_id.eq.${selectedPatient.id},uid.eq.${selectedPatient.id}`)
        .in('status', CHAT_ALLOWED_STATUSES)
        .limit(1);

      if (allowError) throw allowError;
      if (!allowed || allowed.length === 0) {
        addToast(
          `You can only message ${patientDisplayName(selectedPatient)} while they have a confirmed or completed visit with you.`,
          'warning'
        );
        setSending(false);
        return;
      }
    } catch (err) {
      addToast(getFriendlyErrorMessage(err, 'Could not send your message. Please try again.'), 'error');
      setSending(false);
      return;
    }

    const content = messageInput.trim();
    const replyTarget = replyingTo;
    const tempId = `pending_${Date.now()}`;
    const optimistic = {
      id: tempId,
      _pending: true,
      sender_id: userId,
      receiver_id: selectedPatient.id,
      content,
      read: false,
      created_at: new Date().toISOString(),
      reply_to_id: replyTarget?.id || null,
    };

    announceTyping(false);
    if (typingTimerRef.current) clearTimeout(typingTimerRef.current);
    setMessageInput('');
    setReplyingTo(null);
    setMessages((prev) => [...prev, optimistic]);

    try {
      const payload = {
        sender_id: userId,
        receiver_id: selectedPatient.id,
        content,
        read: false,
        created_at: new Date().toISOString(),
      };
      if (replyTarget?.id) payload.reply_to_id = replyTarget.id;

      const saved = await insertChatMessage(supabase, payload);
      if (!saved) throw new Error('Message was not saved.');
      setMessages((prev) => {
        const withoutTemp = prev.filter((m) => m.id !== tempId);
        return mergeMessageList(withoutTemp, { ...saved, _pending: false });
      });
    } catch (err) {
      setMessages((prev) => prev.filter((m) => m.id !== tempId));
      setMessageInput(content);
      if (replyTarget) setReplyingTo(replyTarget);
      addToast(getFriendlyErrorMessage(err, 'Your message was not sent. Please try again.'), 'error');
    } finally {
      setSending(false);
    }
  };

  const handleEdit = async (message, nextContent) => {
    try {
      const updated = await updateMessageContent(supabase, message.id, nextContent);
      setMessages((prev) => upsertMessage(prev, updated));
      return true;
    } catch (err) {
      addToast(getFriendlyErrorMessage(err, 'Could not edit that message. Please try again.'), 'error');
      return false;
    }
  };

  const handleDeleteForMe = async (message) => {
    try {
      await deleteMessageForMe(supabase, message, userId);
      addLocalDeletedId(userId, message.id);
      setLocalDeletedIds(getLocalDeletedIds(userId));
      if (replyingTo?.id === message.id) setReplyingTo(null);
    } catch (err) {
      addToast(getFriendlyErrorMessage(err, 'Could not delete that message. Please try again.'), 'error');
    }
  };

  const handleDeleteForEveryone = async (message) => {
    try {
      const updated = await deleteMessageForEveryone(supabase, message.id);
      setMessages((prev) => upsertMessage(prev, updated));
      if (replyingTo?.id === message.id) setReplyingTo(null);
    } catch (err) {
      addToast(getFriendlyErrorMessage(err, 'Could not delete that message for everyone. Please try again.'), 'error');
    }
  };

  const handleReply = (message) => {
    setReplyingTo(message);
    setTimeout(() => inputRef.current?.focus(), 0);
  };

  const jumpToMessage = (messageId) => {
    const el = document.getElementById(`chat-msg-${messageId}`);
    if (!el) return;
    el.scrollIntoView({ behavior: 'smooth', block: 'center' });
    el.style.transition = 'box-shadow 0.2s ease';
    el.style.boxShadow = '0 0 0 3px rgba(44,125,160,0.35)';
    setTimeout(() => {
      el.style.boxShadow = 'none';
    }, 1200);
  };

  const ophthalmologistLabel = doctorTitle(profile, 'Ophthalmologist');

  return (
    <div style={{ minHeight: '100vh', backgroundColor: '#f0f4f8', padding: '20px' }}>
      <div style={{ maxWidth: '1000px', margin: '0 auto' }}>
        <button
          type="button"
          onClick={() => navigate('/ophthalmologist-dashboard')}
          style={{
            background: 'transparent',
            border: 'none',
            color: deepSightBlueDark,
            cursor: 'pointer',
            fontWeight: 600,
            display: 'flex',
            alignItems: 'center',
            gap: '8px',
            marginBottom: '12px',
            padding: 0,
          }}
        >
          <FaArrowLeft /> Back to Dashboard
        </button>

        <div
          style={{
            height: '75vh',
            background: 'white',
            borderRadius: '16px',
            boxShadow: '0 8px 30px rgba(0,0,0,0.08)',
            display: 'flex',
            overflow: 'hidden',
          }}
        >
          <div style={{ width: '300px', borderRight: '1px solid #e9ecef', display: 'flex', flexDirection: 'column' }}>
            <div
              style={{
                padding: '16px',
                background: `linear-gradient(135deg, ${deepSightBlue}, ${deepSightBlueDark})`,
                color: 'white',
              }}
            >
              <div style={{ display: 'flex', alignItems: 'center', gap: '8px' }}>
                <FaComments />
                <strong>Patient Messages</strong>
              </div>
              <div style={{ fontSize: '12px', opacity: 0.9, marginTop: '4px' }}>{ophthalmologistLabel}</div>
            </div>

            <div style={{ padding: '12px', borderBottom: '1px solid #eef1f4' }}>
              <div style={{ position: 'relative' }}>
                <FaSearch style={{ position: 'absolute', left: '12px', top: '12px', color: '#999' }} size={12} />
                <input
                  type="text"
                  placeholder="Search patients..."
                  value={searchTerm}
                  onChange={(e) => setSearchTerm(e.target.value)}
                  style={{
                    width: '100%',
                    padding: '10px 12px 10px 32px',
                    border: '1px solid #e0e4e8',
                    borderRadius: '8px',
                    boxSizing: 'border-box',
                    outline: 'none',
                  }}
                />
              </div>
            </div>

            <div style={{ flex: 1, overflowY: 'auto' }}>
              {loading ? (
                <p style={{ padding: '16px', color: '#636e72', fontSize: '14px' }}>Loading...</p>
              ) : loadError ? (
                <div style={{ padding: '16px' }}>
                  <p style={{ color: '#c0392b', fontSize: '13px', marginTop: 0 }}>{loadError}</p>
                  <button
                    type="button"
                    onClick={() => setReloadKey((k) => k + 1)}
                    style={{
                      background: deepSightBlue,
                      color: 'white',
                      border: 'none',
                      borderRadius: '8px',
                      padding: '8px 14px',
                      cursor: 'pointer',
                      fontWeight: 600,
                    }}
                  >
                    Try again
                  </button>
                </div>
              ) : patients.length === 0 ? (
                <p style={{ padding: '16px', color: '#636e72', fontSize: '13px' }}>
                  No confirmed bookings yet. Patients appear here after you confirm their appointment.
                </p>
              ) : filteredPatients.length === 0 ? (
                <p style={{ padding: '16px', color: '#636e72', fontSize: '13px' }}>
                  No patients match “{searchTerm}”.
                </p>
              ) : (
                filteredPatients.map((patient) => {
                  const active = selectedPatient?.id === patient.id;
                  const unread = unreadByPatient[patient.id] || 0;
                  return (
                    <button
                      key={patient.id}
                      type="button"
                      onClick={() => setSelectedPatient(patient)}
                      style={{
                        width: '100%',
                        textAlign: 'left',
                        padding: '14px 16px',
                        border: 'none',
                        borderBottom: '1px solid #eef1f4',
                        background: active ? deepSightBlueLight : 'transparent',
                        cursor: 'pointer',
                        display: 'flex',
                        gap: '10px',
                        alignItems: 'center',
                      }}
                    >
                      <div
                        style={{
                          width: '36px',
                          height: '36px',
                          borderRadius: '50%',
                          background: deepSightBlue,
                          color: 'white',
                          display: 'flex',
                          alignItems: 'center',
                          justifyContent: 'center',
                        }}
                      >
                        <FaUser size={14} />
                      </div>
                      <div style={{ flex: 1, minWidth: 0 }}>
                        <div style={{ fontWeight: 600, fontSize: '14px' }}>{patientDisplayName(patient)}</div>
                        <div style={{ fontSize: '11px', color: '#636e72' }}>
                          {patient.email || 'Appointment patient'}
                        </div>
                      </div>
                      {unread > 0 && (
                        <span
                          style={{
                            minWidth: 20,
                            height: 20,
                            borderRadius: 10,
                            background: '#e74c3c',
                            color: 'white',
                            fontSize: 11,
                            fontWeight: 700,
                            display: 'inline-flex',
                            alignItems: 'center',
                            justifyContent: 'center',
                            padding: '0 6px',
                            flexShrink: 0,
                          }}
                        >
                          {unread > 99 ? '99+' : unread}
                        </span>
                      )}
                    </button>
                  );
                })
              )}
            </div>
          </div>

          <div style={{ flex: 1, display: 'flex', flexDirection: 'column' }}>
            <div
              style={{
                padding: '16px 20px',
                borderBottom: '1px solid #eef1f4',
                background: '#fafbfc',
                minHeight: '64px',
                display: 'flex',
                alignItems: 'center',
                justifyContent: 'space-between',
                gap: '12px',
              }}
            >
              {selectedPatient ? (
                <div>
                  <div style={{ fontWeight: 700, color: '#2d3436' }}>{patientDisplayName(selectedPatient)}</div>
                  <div style={{ fontSize: '12px', color: patientTyping ? deepSightBlue : '#636e72', fontStyle: patientTyping ? 'italic' : 'normal' }}>
                    {patientTyping ? 'typing…' : 'Patient conversation'}
                  </div>
                </div>
              ) : (
                <div style={{ color: '#636e72' }}>Select a patient to view messages</div>
              )}
              <button
                type="button"
                onClick={() => navigate('/ophthalmologist-dashboard')}
                style={{
                  background: 'transparent',
                  border: 'none',
                  color: deepSightBlue,
                  cursor: 'pointer',
                  fontWeight: 600,
                  display: 'flex',
                  alignItems: 'center',
                  gap: '6px',
                  flexShrink: 0,
                }}
              >
                <FaArrowLeft size={14} /> Back
              </button>
            </div>

            <div style={{ flex: 1, padding: '16px', overflowY: 'auto', background: '#f9f9f9' }}>
              {!selectedPatient ? (
                <div style={{ textAlign: 'center', marginTop: '60px', color: '#999' }}>
                  <FaComments size={40} style={{ opacity: 0.4, marginBottom: '10px' }} />
                  <p>Choose a patient from your appointment list.</p>
                </div>
              ) : loadingMessages && visibleMessages.length === 0 ? (
                <p style={{ textAlign: 'center', color: '#999', marginTop: '40px' }}>Loading messages...</p>
              ) : visibleMessages.length === 0 ? (
                <div style={{ textAlign: 'center', marginTop: '60px', color: '#999' }}>
                  <p>No messages yet with this patient.</p>
                </div>
              ) : (
                visibleMessages.map((msg) => (
                  <ChatMessageBubble
                    key={msg.id || `${msg.created_at}-${msg.content}`}
                    message={msg}
                    messages={messages}
                    currentUserId={userId}
                    onEdit={handleEdit}
                    onDeleteForMe={handleDeleteForMe}
                    onDeleteForEveryone={handleDeleteForEveryone}
                    onReply={handleReply}
                    onJumpToMessage={jumpToMessage}
                  />
                ))
              )}
              {selectedPatient && patientTyping && (
                <div style={{ marginTop: '8px', color: deepSightBlue, fontSize: '0.85rem', fontStyle: 'italic' }}>
                  {patientDisplayName(selectedPatient)} is typing…
                </div>
              )}
              <div ref={messagesEndRef} />
            </div>

            {selectedPatient && (
              <div style={{ padding: '15px', borderTop: '1px solid #eee' }}>
                <ReplyComposerBar
                  replyTo={replyingTo}
                  currentUserId={userId}
                  onCancel={() => setReplyingTo(null)}
                />
                <div style={{ display: 'flex', gap: '10px' }}>
                <input
                  ref={inputRef}
                  type="text"
                  placeholder={
                    replyingTo
                      ? 'Type your reply...'
                      : `Message ${patientDisplayName(selectedPatient)}...`
                  }
                  value={messageInput}
                  onChange={(e) => handleTypingChange(e.target.value)}
                  onBlur={() => announceTyping(false)}
                  onKeyDown={(e) => e.key === 'Enter' && sendMessage()}
                  style={{
                    flex: 1,
                    padding: '12px 16px',
                    border: '1px solid #e0e4e8',
                    borderRadius: '50px',
                    outline: 'none',
                  }}
                />
                <button
                  type="button"
                  onClick={sendMessage}
                  disabled={sending || !messageInput.trim()}
                  style={{
                    background: deepSightBlue,
                    color: 'white',
                    border: 'none',
                    borderRadius: '50px',
                    padding: '0 24px',
                    fontWeight: 600,
                    cursor: sending || !messageInput.trim() ? 'not-allowed' : 'pointer',
                    display: 'flex',
                    alignItems: 'center',
                    gap: '8px',
                    opacity: sending || !messageInput.trim() ? 0.7 : 1,
                  }}
                >
                  <FaPaperPlane size={14} /> {sending ? 'Sending…' : 'Send'}
                </button>
                </div>
              </div>
            )}
          </div>
        </div>
      </div>
    </div>
  );
}
