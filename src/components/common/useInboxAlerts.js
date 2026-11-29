import { useEffect, useRef } from 'react';
import { useLocation } from 'react-router-dom';
import { supabase } from '../../supabase/client';
import { useToast } from './ToastContainer';
import { isDeletedForEveryone } from '../../utils/chatMessages';
import { isCurrentAnnouncement } from '../../utils/announcements';

const channelSuffix = () => Math.random().toString(36).slice(2, 8);

const onChatPage = (pathname = '') =>
  pathname.includes('/patient/chat') || pathname.includes('/ophthalmologist/chat');

const onAnnouncementsPage = (pathname = '') => pathname.includes('/patient/announcements');

/** Live toast when a chat message arrives, unless the inbox page is already open. */
export function useIncomingMessageAlerts(userId) {
  const { addToast } = useToast();
  const location = useLocation();
  const pathRef = useRef(location.pathname);
  pathRef.current = location.pathname;

  useEffect(() => {
    if (!userId) return undefined;
    let lastToastAt = 0;

    const channel = supabase
      .channel(`inbox_message_alerts_${userId}_${channelSuffix()}`)
      .on(
        'postgres_changes',
        { event: 'INSERT', schema: 'public', table: 'messages', filter: `receiver_id=eq.${userId}` },
        (payload) => {
          const row = payload.new;
          if (!row || row.sender_id === userId) return;
          if (isDeletedForEveryone(row)) return;
          if (onChatPage(pathRef.current)) return;
          const now = Date.now();
          if (now - lastToastAt < 4000) return;
          lastToastAt = now;
          addToast('You have a new message.', 'info');
        }
      )
      .subscribe();

    return () => {
      supabase.removeChannel(channel);
    };
  }, [userId, addToast]);
}

/** Live toast (and optional refresh) when the clinic posts an announcement. */
export function useAnnouncementAlerts({ listen, toast, onChange } = {}) {
  const { addToast } = useToast();
  const location = useLocation();
  const pathRef = useRef(location.pathname);
  const onChangeRef = useRef(onChange);
  pathRef.current = location.pathname;
  onChangeRef.current = onChange;

  useEffect(() => {
    if (!listen) return undefined;

    const channel = supabase
      .channel(`announcement_alerts_${channelSuffix()}`)
      .on(
        'postgres_changes',
        { event: '*', schema: 'public', table: 'announcements' },
        (payload) => {
          if (toast && payload.eventType === 'INSERT' && isCurrentAnnouncement(payload.new)) {
            if (!onAnnouncementsPage(pathRef.current)) {
              const title = String(payload.new?.title || '').trim();
              addToast(title ? `New announcement: ${title}` : 'There is a new clinic announcement.', 'info');
            }
          }
          onChangeRef.current?.(payload);
        }
      )
      .subscribe();

    return () => {
      supabase.removeChannel(channel);
    };
  }, [listen, toast, addToast]);
}
