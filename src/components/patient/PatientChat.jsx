import React, { useState, useEffect, useRef, useCallback } from 'react';
import { useNavigate } from 'react-router-dom';
import { useAuth } from '../../contexts/AuthProvider';
import { supabase } from '../../supabase/client';
import { FaEye, FaArrowLeft, FaPaperPlane, FaUserMd, FaComments, FaSearch } from 'react-icons/fa';
import ChatMessageBubble from '../common/ChatMessageBubble';
import ReplyComposerBar from '../common/ReplyComposerBar';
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
import { buildPatientDisplayName, formatDisplayName } from '../../utils/formatDisplayName';
import { doctorTitle } from '../../utils/personNames';
import { getFriendlyErrorMessage } from '../../utils/friendlyMessages';
import { useToast } from '../common/ToastContainer';
import { fetchOphthalmologists } from './patientData';

const CHAT_ALLOWED_STATUSES = ['confirmed', 'completed'];
const CHAT_LOCKED_MESSAGE =
  'You can message this ophthalmologist once they have confirmed your appointment.';

export default function PatientChat() {
  const navigate = useNavigate();
  const { currentUser, profile } = useAuth();
  const { addToast } = useToast();

  const [contacts, setContacts] = useState([]);
  const [contactsError, setContactsError] = useState('');
  const [selectedContact, setSelectedContact] = useState(null);
  const [patientName, setPatientName] = useState('Patient');
  const [pendingOnlyCount, setPendingOnlyCount] = useState(0);
  const [contactSearch, setContactSearch] = useState('');
  const [messages, setMessages] = useState([]);
  const [messageInput, setMessageInput] = useState('');
  const [loadingContacts, setLoadingContacts] = useState(true);
  const [loadingMessages, setLoadingMessages] = useState(false);
  const [sending, setSending] = useState(false);
  const [unreadByContact, setUnreadByContact] = useState({});
  const [localDeletedIds, setLocalDeletedIds] = useState(() => new Set());
  const [replyingTo, setReplyingTo] = useState(null);
  const [otherTyping, setOtherTyping] = useState(false);
  const messagesEndRef = useRef(null);
  const inputRef = useRef(null);
  const typingChannelRef = useRef(null);
  const typingTimerRef = useRef(null);
  const sendingRef = useRef(false);

  const deepSightBlue = '#2c7da0';
  const deepSightBlueDark = '#1d5d7e';
  const deepSightLight = '#e8f4f8';

  const resolvePatientName = useCallback(async () => {
    if (!currentUser) return 'Patient';
    const fallback =
      (profile?.display_name && formatDisplayName(profile.display_name)) ||
      currentUser.email?.split('@')[0] ||
      'Patient';
    const { data: patientData } = await supabase
      .from('patients')
      .select('title, initials, last_name')
      .eq('id', currentUser.id)
      .maybeSingle();
    return buildPatientDisplayName(patientData) || fallback;
  }, [currentUser, profile]);

  useEffect(() => {
    if (currentUser?.id) setLocalDeletedIds(getLocalDeletedIds(currentUser.id));
  }, [currentUser?.id]);

  useEffect(() => {
    if (!currentUser) {
      navigate('/patient-signin');
      return;
    }

    let cancelled = false;

    const load = async () => {
      setLoadingContacts(true);
      setContactsError('');
      const name = await resolvePatientName();
      if (!cancelled) setPatientName(name);

      try {
        const { data: appointments, error } = await supabase
          .from('appointments')
          .select('ophthalmologist_id, status')
          .or(`patient_id.eq.${currentUser.id},uid.eq.${currentUser.id}`)
          .not('ophthalmologist_id', 'is', null);

        if (error) throw error;

        const allWithDoctor = (appointments || []).filter((a) => a.ophthalmologist_id);
        const acceptedAppointments = allWithDoctor.filter((a) =>
          CHAT_ALLOWED_STATUSES.includes(String(a.status || '').toLowerCase())
        );
        const pendingAppointments = allWithDoctor.filter(
          (a) => String(a.status || '').toLowerCase() === 'pending'
        );

        const ophthalmologistIds = [
          ...new Set(acceptedAppointments.map((a) => a.ophthalmologist_id).filter(Boolean)),
        ];

        const { data: ophthalmologistRows, error: docError } = await fetchOphthalmologists(ophthalmologistIds);
        if (docError) throw docError;

        const ophthalmologistContacts = ophthalmologistRows.map((doc) => ({
          id: doc.id,
          name: doctorTitle(doc, 'Your ophthalmologist'),
          specialization: doc.specialization,
          type: 'ophthalmologist',
        }));

        if (!cancelled) {
          setPendingOnlyCount(
            ophthalmologistContacts.length === 0 ? pendingAppointments.length : 0
          );
          setContacts(ophthalmologistContacts);
          // Leave the conversation closed until the patient selects a doctor.
          setSelectedContact((prev) => {
            if (prev && ophthalmologistContacts.some((c) => c.id === prev.id)) return prev;
            return null;
          });
          const ids = ophthalmologistContacts.map((c) => c.id);
          const counts = await fetchUnreadCountsBySender(supabase, currentUser.id, ids);
          if (!cancelled) setUnreadByContact(counts);
        }
      } catch (err) {
        console.error('Error loading chat contacts:', err);
        if (!cancelled) {
          setContacts([]);
          setSelectedContact(null);
          setPendingOnlyCount(0);
          setContactsError('We could not load your conversations right now. Please refresh the page to try again.');
        }
      } finally {
        if (!cancelled) setLoadingContacts(false);
      }
    };

    load();
    return () => {
      cancelled = true;
    };
  }, [currentUser, navigate, resolvePatientName]);

  useEffect(() => {
    if (!currentUser || !selectedContact) {
      setMessages([]);
      setReplyingTo(null);
      return undefined;
    }

    let channel;

    const fetchMessages = async () => {
      setLoadingMessages(true);
      try {
        const ophthalmologistId = selectedContact.id;
        const { data, error } = await supabase
          .from('messages')
          .select('*')
          .or(
            `and(sender_id.eq.${currentUser.id},receiver_id.eq.${ophthalmologistId}),and(sender_id.eq.${ophthalmologistId},receiver_id.eq.${currentUser.id})`
          )
          .order('created_at', { ascending: true });

        if (error) throw error;
        setMessages(data || []);

        const unread = (data || []).filter(
          (m) => m.sender_id === ophthalmologistId && !m.read && m.receiver_id === currentUser.id
        );
        if (unread.length) {
          await markMessagesRead(
            supabase,
            unread.map((m) => m.id)
          );
          setMessages((prev) =>
            prev.map((m) => (unread.some((u) => u.id === m.id) ? { ...m, read: true } : m))
          );
          setUnreadByContact((prev) => ({ ...prev, [ophthalmologistId]: 0 }));
        }
      } catch (err) {
        console.error('Error fetching messages:', err);
        setMessages([]);
        addToast('We could not load this conversation. Please try again.', 'error');
      } finally {
        setLoadingMessages(false);
      }
    };

    fetchMessages();

    const isForThisChat = (msg) =>
      (msg.sender_id === currentUser.id && msg.receiver_id === selectedContact.id) ||
      (msg.sender_id === selectedContact.id && msg.receiver_id === currentUser.id);

    const handleInsert = (payload) => {
      const msg = payload.new;
      if (!msg) return;
      if (!isForThisChat(msg)) {
        if (msg.receiver_id === currentUser.id && msg.sender_id) {
          setUnreadByContact((prev) => ({
            ...prev,
            [msg.sender_id]: (prev[msg.sender_id] || 0) + 1,
          }));
        }
        return;
      }

      setMessages((prev) => mergeMessageList(prev, msg));
      if (msg.sender_id === selectedContact.id && msg.receiver_id === currentUser.id) {
        markMessagesRead(supabase, [msg.id]);
        setMessages((prev) =>
          prev.map((m) => (m.id === msg.id ? { ...m, read: true } : m))
        );
        setUnreadByContact((prev) => ({ ...prev, [selectedContact.id]: 0 }));
      }
    };

    const handleUpdate = (payload) => {
      const msg = payload.new;
      if (msg && isForThisChat(msg)) setMessages((prev) => upsertMessage(prev, msg));
    };

    const inbound = `receiver_id=eq.${currentUser.id}`;
    const outbound = `sender_id=eq.${currentUser.id}`;
    channel = supabase
      .channel(`patient_chat_${currentUser.id}_${selectedContact.id}`)
      .on('postgres_changes', { event: 'INSERT', schema: 'public', table: 'messages', filter: inbound }, handleInsert)
      .on('postgres_changes', { event: 'INSERT', schema: 'public', table: 'messages', filter: outbound }, handleInsert)
      .on('postgres_changes', { event: 'UPDATE', schema: 'public', table: 'messages', filter: inbound }, handleUpdate)
      .on('postgres_changes', { event: 'UPDATE', schema: 'public', table: 'messages', filter: outbound }, handleUpdate)
      .subscribe();

    return () => {
      if (channel) supabase.removeChannel(channel);
    };
  }, [currentUser, selectedContact, addToast]);

  useEffect(() => {
    if (!currentUser?.id || !selectedContact?.id) {
      setOtherTyping(false);
      return undefined;
    }

    const channel = supabase.channel(chatTypingChannel(currentUser.id, selectedContact.id), {
      config: { broadcast: { self: false } },
    });
    channel
      .on('broadcast', { event: 'typing' }, ({ payload }) => {
        if (!payload || payload.from === currentUser.id) return;
        setOtherTyping(Boolean(payload.typing));
      })
      .subscribe();
    typingChannelRef.current = channel;

    return () => {
      if (typingTimerRef.current) clearTimeout(typingTimerRef.current);
      channel.send({
        type: 'broadcast',
        event: 'typing',
        payload: { from: currentUser.id, typing: false },
      });
      typingChannelRef.current = null;
      supabase.removeChannel(channel);
      setOtherTyping(false);
    };
  }, [currentUser?.id, selectedContact?.id]);

  const announceTyping = (typing) => {
    const channel = typingChannelRef.current;
    if (!channel || !currentUser?.id) return;
    channel.send({
      type: 'broadcast',
      event: 'typing',
      payload: { from: currentUser.id, typing, name: patientName },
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
  }, [messages, otherTyping]);

  const visibleMessages = filterVisibleMessages(messages, currentUser?.id, localDeletedIds);

  const sendMessage = async () => {
    if (!messageInput.trim() || !currentUser || !selectedContact || sendingRef.current) return;
    sendingRef.current = true;
    setSending(true);

    try {
      const { data: allowed, error: allowError } = await supabase
        .from('appointments')
        .select('id')
        .or(`patient_id.eq.${currentUser.id},uid.eq.${currentUser.id}`)
        .eq('ophthalmologist_id', selectedContact.id)
        .in('status', CHAT_ALLOWED_STATUSES)
        .limit(1);

      if (allowError) throw allowError;
      if (!allowed || allowed.length === 0) {
        addToast(CHAT_LOCKED_MESSAGE, 'warning');
        sendingRef.current = false;
        setSending(false);
        return;
      }
    } catch (err) {
      console.error('Error verifying chat permission:', err);
      addToast('We could not send your message right now. Please try again.', 'error');
      sendingRef.current = false;
      setSending(false);
      return;
    }

    const content = messageInput.trim();
    const replyTarget = replyingTo;
    const tempId = `pending_${Date.now()}`;
    const optimistic = {
      id: tempId,
      _pending: true,
      sender_id: currentUser.id,
      receiver_id: selectedContact.id,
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
        sender_id: currentUser.id,
        receiver_id: selectedContact.id,
        content,
        read: false,
        created_at: new Date().toISOString(),
      };
      if (replyTarget?.id) payload.reply_to_id = replyTarget.id;

      const saved = await insertChatMessage(supabase, payload);
      if (saved) {
        setMessages((prev) =>
          prev.map((m) => (m.id === tempId ? { ...saved, _pending: false } : m))
        );
      }
    } catch (err) {
      console.error('Error sending message:', err);
      setMessages((prev) => prev.filter((m) => m.id !== tempId));
      setMessageInput(content);
      if (replyTarget) setReplyingTo(replyTarget);
      addToast(getFriendlyErrorMessage(err, 'Your message was not sent. Please try again.'), 'error');
    } finally {
      sendingRef.current = false;
      setSending(false);
    }
  };

  const handleEdit = async (message, nextContent) => {
    try {
      const updated = await updateMessageContent(supabase, message.id, nextContent);
      setMessages((prev) => upsertMessage(prev, updated));
      return true;
    } catch (err) {
      addToast(getFriendlyErrorMessage(err, 'We could not edit this message. Please try again.'), 'error');
      return false;
    }
  };

  const handleDeleteForMe = async (message) => {
    try {
      await deleteMessageForMe(supabase, message, currentUser.id);
      addLocalDeletedId(currentUser.id, message.id);
      setLocalDeletedIds(getLocalDeletedIds(currentUser.id));
      if (replyingTo?.id === message.id) setReplyingTo(null);
    } catch (err) {
      console.error('Error deleting message:', err);
      addToast(getFriendlyErrorMessage(err, 'We could not delete this message. Please try again.'), 'error');
    }
  };

  const handleDeleteForEveryone = async (message) => {
    try {
      const updated = await deleteMessageForEveryone(supabase, message.id);
      setMessages((prev) => upsertMessage(prev, updated));
      if (replyingTo?.id === message.id) setReplyingTo(null);
    } catch (err) {
      console.error('Error deleting message for everyone:', err);
      addToast(getFriendlyErrorMessage(err, 'We could not delete this message. Please try again.'), 'error');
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

  const filteredContacts = contacts.filter((contact) => {
    const q = contactSearch.trim().toLowerCase();
    if (!q) return true;
    return `${contact.name || ''} ${contact.specialization || ''}`.toLowerCase().includes(q);
  });

  return (
    <div style={{ minHeight: '100vh', backgroundColor: '#f0f4f8', padding: '20px' }}>
      <div style={{ maxWidth: '1000px', margin: '0 auto' }}>
        <button
          type="button"
          onClick={() => navigate('/patient-dashboard')}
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
              <strong>Doctor Messages</strong>
            </div>
            <div style={{ fontSize: '12px', opacity: 0.9, marginTop: '4px' }}>{patientName}</div>
          </div>

          <div style={{ padding: '12px', borderBottom: '1px solid #eef1f4' }}>
            <div style={{ position: 'relative' }}>
              <FaSearch style={{ position: 'absolute', left: '12px', top: '12px', color: '#999' }} size={12} />
              <input
                type="text"
                placeholder="Search doctors..."
                value={contactSearch}
                onChange={(e) => setContactSearch(e.target.value)}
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
            {loadingContacts ? (
              <p style={{ padding: '16px', color: '#636e72', fontSize: '14px' }}>Loading...</p>
            ) : contactsError ? (
              <p style={{ padding: '16px', color: '#c0392b', fontSize: '13px' }}>{contactsError}</p>
            ) : contacts.length === 0 ? (
              <p style={{ padding: '16px', color: '#636e72', fontSize: '13px' }}>
                {pendingOnlyCount > 0
                  ? 'Your booking is still pending. Chat unlocks after the ophthalmologist confirms it.'
                  : 'Book an appointment and wait for the ophthalmologist to confirm it before chatting.'}
              </p>
            ) : filteredContacts.length === 0 ? (
              <p style={{ padding: '16px', color: '#636e72', fontSize: '13px' }}>No matching doctors.</p>
            ) : (
              filteredContacts.map((contact) => {
                const active = selectedContact?.id === contact.id;
                const unread = unreadByContact[contact.id] || 0;
                return (
                  <button
                    key={contact.id}
                    type="button"
                    onClick={() => setSelectedContact(contact)}
                    style={{
                      width: '100%',
                      textAlign: 'left',
                      padding: '14px 16px',
                      border: 'none',
                      borderBottom: '1px solid #eef1f4',
                      background: active ? deepSightLight : 'transparent',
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
                        flexShrink: 0,
                      }}
                    >
                      <FaUserMd size={16} />
                    </div>
                    <div style={{ flex: 1, minWidth: 0 }}>
                      <div style={{ fontWeight: 600, fontSize: '14px', color: '#2d3436' }}>{contact.name}</div>
                      <div style={{ fontSize: '11px', color: '#636e72' }}>
                        {String(contact.specialization || 'Your ophthalmologist').replace(/_/g, ' ')}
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
            {selectedContact ? (
              <div>
                <div style={{ fontWeight: 700, color: '#2d3436' }}>{selectedContact.name}</div>
                <div style={{ fontSize: '12px', color: otherTyping ? deepSightBlue : '#636e72', fontStyle: otherTyping ? 'italic' : 'normal' }}>
                  {otherTyping ? 'typing…' : 'Doctor conversation'}
                </div>
              </div>
            ) : (
              <div style={{ color: '#636e72' }}>Select a doctor to view messages</div>
            )}
            <button
              type="button"
              onClick={() => navigate('/patient-dashboard')}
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

          <div style={{ flex: 1, padding: '15px', overflowY: 'auto', background: '#f9f9f9' }}>
            {!selectedContact ? (
              <div style={{ textAlign: 'center', marginTop: '60px', color: '#999' }}>
                <FaComments size={40} style={{ opacity: 0.4, marginBottom: '10px' }} />
                <p>Choose a doctor from your appointment list.</p>
              </div>
            ) : loadingMessages ? (
              <p style={{ textAlign: 'center', color: '#999', marginTop: '40px' }}>Loading messages...</p>
            ) : visibleMessages.length === 0 ? (
              <div style={{ textAlign: 'center', padding: '40px 20px', color: '#999' }}>
                <FaEye size={40} style={{ marginBottom: '10px', opacity: 0.5 }} />
                <p>No messages yet. Ask your ophthalmologist a question about your appointment or care.</p>
              </div>
            ) : (
              visibleMessages.map((msg) => (
                <ChatMessageBubble
                  key={msg.id || `${msg.created_at}-${msg.content}`}
                  message={msg}
                  messages={messages}
                  currentUserId={currentUser.id}
                  onEdit={handleEdit}
                  onDeleteForMe={handleDeleteForMe}
                  onDeleteForEveryone={handleDeleteForEveryone}
                  onReply={handleReply}
                  onJumpToMessage={jumpToMessage}
                />
              ))
            )}
            {selectedContact && otherTyping && (
              <div style={{ marginTop: '8px', color: deepSightBlue, fontSize: '0.85rem', fontStyle: 'italic' }}>
                {selectedContact.name} is typing…
              </div>
            )}
            <div ref={messagesEndRef} />
          </div>

          {selectedContact && (
            <div
              style={{
                padding: '15px',
                borderTop: '1px solid #eee',
                background: 'white',
              }}
            >
              <ReplyComposerBar
                replyTo={replyingTo}
                currentUserId={currentUser.id}
                onCancel={() => setReplyingTo(null)}
              />
              <div style={{ display: 'flex', gap: '10px' }}>
              <input
                ref={inputRef}
                style={{
                  flex: 1,
                  padding: '12px 16px',
                  border: '1px solid #e0e4e8',
                  borderRadius: '50px',
                  fontSize: '0.95rem',
                  outline: 'none',
                }}
                type="text"
                placeholder={
                  replyingTo
                    ? 'Type your reply...'
                    : `Message ${selectedContact.name}...`
                }
                value={messageInput}
                onChange={(e) => handleTypingChange(e.target.value)}
                onBlur={() => announceTyping(false)}
                onKeyDown={(e) => e.key === 'Enter' && sendMessage()}
              />
              <button
                type="button"
                style={{
                  background: deepSightBlue,
                  color: 'white',
                  border: 'none',
                  borderRadius: '50px',
                  padding: '0 24px',
                  fontWeight: 600,
                  cursor: sending ? 'not-allowed' : 'pointer',
                  display: 'flex',
                  alignItems: 'center',
                  gap: '8px',
                  opacity: sending ? 0.7 : 1,
                }}
                onClick={sendMessage}
                disabled={sending}
              >
                <FaPaperPlane size={14} /> Send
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
