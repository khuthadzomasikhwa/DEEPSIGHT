/** Shared helpers for patient ↔ ophthalmologist chat messages. */

export const DELETED_CONTENT_MARKER = '__DEEPSIGHT_DELETED__';
/** Edit and delete-for-everyone stay open for 15 minutes after sending. */
export const EDIT_DELETE_WINDOW_MS = 15 * 60 * 1000;

const localDeleteKey = (userId) => `deepsight_chat_deleted_for_me_${userId}`;

export function getLocalDeletedIds(userId) {
  if (!userId || typeof window === 'undefined') return new Set();
  try {
    const raw = localStorage.getItem(localDeleteKey(userId));
    const arr = raw ? JSON.parse(raw) : [];
    return new Set(Array.isArray(arr) ? arr : []);
  } catch {
    return new Set();
  }
}

export function addLocalDeletedId(userId, messageId) {
  if (!userId || !messageId || typeof window === 'undefined') return;
  const set = getLocalDeletedIds(userId);
  set.add(messageId);
  localStorage.setItem(localDeleteKey(userId), JSON.stringify([...set]));
}

export function isWithinEditWindow(message, now = Date.now()) {
  if (!message?.created_at) return false;
  const created = new Date(message.created_at).getTime();
  if (Number.isNaN(created)) return false;
  return now - created <= EDIT_DELETE_WINDOW_MS;
}

export function isLatestInThread(message, messages = []) {
  if (!message?.id || !messages.length) return false;
  // Pending optimistic rows don't block; deleted-for-everyone still counts as latest
  const visible = messages.filter((m) => m && !m._pending);
  if (!visible.length) return false;
  const last = visible[visible.length - 1];
  return last?.id === message.id;
}

function isOwnSavedMessage(message, currentUserId) {
  if (!message || !currentUserId) return false;
  if (message._pending) return false;
  if (String(message.id || '').startsWith('pending_')) return false;
  if (message.sender_id !== currentUserId) return false;
  if (isDeletedForEveryone(message)) return false;
  return true;
}

/** Edit and delete-for-everyone: your message, within 15 minutes. */
export function canEditMessage(message, currentUserId) {
  return isOwnSavedMessage(message, currentUserId) && isWithinEditWindow(message);
}

export function canDeleteForEveryone(message, currentUserId) {
  return canEditMessage(message, currentUserId);
}

/** Hide a message on this device only — any saved message, any time. */
export function canDeleteForMe(message, currentUserId) {
  if (!message || !currentUserId) return false;
  if (message._pending || String(message.id || '').startsWith('pending_')) return false;
  if (isDeletedForEveryone(message)) return false;
  return Boolean(message.id);
}

/** @deprecated Use canEditMessage / canDeleteForEveryone / canDeleteForMe. */
export function canEditOrDeleteMessage(message, messages, currentUserId) {
  return canEditMessage(message, currentUserId);
}

export function isDeletedForEveryone(message) {
  if (!message) return false;
  if (message.deleted_for_everyone) return true;
  return message.content === DELETED_CONTENT_MARKER;
}

export function isDeletedForMe(message, currentUserId, localDeletedIds) {
  if (!message || !currentUserId) return false;
  if (localDeletedIds?.has?.(message.id)) return true;
  const list = message.deleted_for;
  if (Array.isArray(list) && list.includes(currentUserId)) return true;
  return false;
}

export function filterVisibleMessages(messages, currentUserId, localDeletedIds) {
  return (messages || []).filter(
    (m) => m && !isDeletedForMe(m, currentUserId, localDeletedIds)
  );
}

/**
 * Tick status for the sender's own messages:
 * - pending: single grey (not delivered)
 * - delivered: double grey
 * - read: double blue
 */
export function getTickStatus(message) {
  if (!message) return 'pending';
  if (message._pending || !message.id) return 'pending';
  if (message.read) return 'read';
  return 'delivered';
}

export function formatMessageTime(iso) {
  if (!iso) return '';
  try {
    return new Date(iso).toLocaleTimeString([], { hour: '2-digit', minute: '2-digit' });
  } catch {
    return '';
  }
}

export function mergeMessageList(prev, incoming) {
  if (!incoming) return prev;
  if (prev.some((m) => m.id && m.id === incoming.id)) {
    return prev.map((m) => (m.id === incoming.id ? { ...m, ...incoming, _pending: false } : m));
  }
  // Replace optimistic pending with server row when content/time match
  const withoutPending = prev.filter((m) => {
    if (!m._pending) return true;
    return !(
      m.sender_id === incoming.sender_id &&
      m.receiver_id === incoming.receiver_id &&
      m.content === incoming.content
    );
  });
  return [...withoutPending, { ...incoming, _pending: false }];
}

export function upsertMessage(prev, incoming) {
  if (!incoming?.id) return prev;
  const idx = prev.findIndex((m) => m.id === incoming.id);
  if (idx === -1) return mergeMessageList(prev, incoming);
  const next = [...prev];
  next[idx] = { ...next[idx], ...incoming, _pending: false };
  return next;
}

/** Count unread messages per sender for the current receiver. */
export async function fetchUnreadCountsBySender(supabase, receiverId, senderIds = []) {
  const counts = {};
  (senderIds || []).forEach((id) => {
    counts[id] = 0;
  });
  if (!receiverId || !senderIds?.length) return counts;

  const { data, error } = await supabase
    .from('messages')
    .select('id, sender_id, read, content, deleted_for_everyone, deleted_for')
    .eq('receiver_id', receiverId)
    .in('sender_id', senderIds)
    .eq('read', false);

  if (error) {
    console.error('Error fetching unread counts:', error);
    return counts;
  }

  (data || []).forEach((m) => {
    if (isDeletedForEveryone(m)) return;
    if (isDeletedForMe(m, receiverId, getLocalDeletedIds(receiverId))) return;
    counts[m.sender_id] = (counts[m.sender_id] || 0) + 1;
  });

  return counts;
}

/** Total unread messages for a user (dashboard / sidebar badges). */
export async function fetchTotalUnreadCount(supabase, receiverId) {
  if (!receiverId) return 0;

  const { data, error } = await supabase
    .from('messages')
    .select('id, content, deleted_for_everyone, deleted_for')
    .eq('receiver_id', receiverId)
    .eq('read', false);

  if (error) {
    console.error('Error fetching total unread count:', error);
    return 0;
  }

  const localDeleted = getLocalDeletedIds(receiverId);
  return (data || []).filter((m) => {
    if (isDeletedForEveryone(m)) return false;
    if (isDeletedForMe(m, receiverId, localDeleted)) return false;
    return true;
  }).length;
}

export async function markMessagesRead(supabase, messageIds) {
  if (!messageIds?.length) return;
  const { error } = await supabase
    .from('messages')
    .update({ read: true })
    .in('id', messageIds);
  if (error) console.error('Error marking messages read:', error);
}

export async function updateMessageContent(supabase, messageId, content) {
  const payloadFull = {
    content,
    edited_at: new Date().toISOString(),
  };
  let { data, error } = await supabase
    .from('messages')
    .update(payloadFull)
    .eq('id', messageId)
    .select()
    .single();

  if (error && /edited_at/i.test(error.message || '')) {
    ({ data, error } = await supabase
      .from('messages')
      .update({ content })
      .eq('id', messageId)
      .select()
      .single());
  }

  if (error) throw error;
  return data;
}

export async function deleteMessageForEveryone(supabase, messageId) {
  const payloadFull = {
    deleted_for_everyone: true,
    deleted_at: new Date().toISOString(),
    content: DELETED_CONTENT_MARKER,
  };
  let { data, error } = await supabase
    .from('messages')
    .update(payloadFull)
    .eq('id', messageId)
    .select()
    .single();

  if (error && /deleted_for_everyone|deleted_at/i.test(error.message || '')) {
    ({ data, error } = await supabase
      .from('messages')
      .update({ content: DELETED_CONTENT_MARKER })
      .eq('id', messageId)
      .select()
      .single());
  }

  if (error) throw error;
  return data;
}

export async function deleteMessageForMe(supabase, message, currentUserId) {
  if (!message?.id || !currentUserId) return null;

  const existing = Array.isArray(message.deleted_for) ? message.deleted_for : [];
  if (existing.includes(currentUserId)) {
    addLocalDeletedId(currentUserId, message.id);
    return { ...message, deleted_for: existing };
  }

  const nextList = [...existing, currentUserId];
  const { data, error } = await supabase
    .from('messages')
    .update({ deleted_for: nextList })
    .eq('id', message.id)
    .select()
    .single();

  if (error) {
    // Column may not exist yet — fall back to local hide
    addLocalDeletedId(currentUserId, message.id);
    return { ...message, deleted_for: nextList, _localOnlyDelete: true };
  }

  addLocalDeletedId(currentUserId, message.id);
  return data;
}

export function findMessageById(messages, id) {
  if (!id || !messages?.length) return null;
  return messages.find((m) => m.id === id) || null;
}

export function getReplyPreviewText(message, maxLen = 80) {
  if (!message) return 'Original message';
  if (isDeletedForEveryone(message)) return 'This message was deleted';
  const text = String(message.content || '').replace(/\s+/g, ' ').trim();
  if (!text) return 'Original message';
  return text.length > maxLen ? `${text.slice(0, maxLen)}…` : text;
}

export function chatTypingChannel(userA, userB) {
  const ids = [userA, userB].filter(Boolean).map(String).sort();
  return `chat_typing_${ids.join('_')}`;
}

const UUID_RE =
  /^[0-9a-f]{8}-[0-9a-f]{4}-[1-8][0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/i;

function asUuid(value) {
  const text = String(value || '').trim();
  return UUID_RE.test(text) ? text : null;
}

/** Insert a chat message; includes reply_to_id when supported by the schema. */
export async function insertChatMessage(supabase, payload) {
  const sender_id = asUuid(payload?.sender_id);
  const receiver_id = asUuid(payload?.receiver_id);
  if (!sender_id || !receiver_id) {
    throw new Error('Your message was not sent. Please try again.');
  }

  const full = {
    sender_id,
    receiver_id,
    content: payload.content,
    read: payload.read === true,
  };
  if (payload?.created_at) full.created_at = payload.created_at;
  const replyTo = asUuid(payload?.reply_to_id);
  if (replyTo) full.reply_to_id = replyTo;

  let { data, error } = await supabase.from('messages').insert(full).select();

  if (error && /reply_to_id/i.test(error.message || '') && full.reply_to_id) {
    const { reply_to_id, ...withoutReply } = full;
    ({ data, error } = await supabase.from('messages').insert(withoutReply).select());
    if (!error && data?.[0]) {
      data[0] = { ...data[0], reply_to_id, _replyLocalOnly: true };
    }
  }

  if (error) throw error;
  return data?.[0] || null;
}
