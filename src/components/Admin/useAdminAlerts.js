import { useEffect, useRef } from 'react';
import { useLocation } from 'react-router-dom';
import { supabase } from '../../supabase/client';
import { useToast } from '../common/ToastContainer';
import { isNewEnquiry } from '../../utils/enquiryStatus';

const channelSuffix = () => Math.random().toString(36).slice(2, 8);

const isNewFeedback = (row) => !row?.status || String(row.status).toLowerCase() === 'new';
const isPendingApproval = (row) => String(row?.approval_status || '').toLowerCase() === 'pending';

/** Live toasts when an enquiry, feedback, or staff account needs admin attention. */
export function useAdminAlerts(enabled) {
  const { addToast } = useToast();
  const location = useLocation();
  const pathRef = useRef(location.pathname);
  pathRef.current = location.pathname;

  useEffect(() => {
    if (!enabled) return undefined;
    let lastEnquiryAt = 0;
    let lastFeedbackAt = 0;
    let lastPendingAt = 0;

    const channel = supabase
      .channel(`admin_inbox_alerts_${channelSuffix()}`)
      .on('postgres_changes', { event: 'INSERT', schema: 'public', table: 'enquiries' }, (payload) => {
        if (!isNewEnquiry(payload.new)) return;
        if ((pathRef.current || '').includes('/admin/enquiries')) return;
        const now = Date.now();
        if (now - lastEnquiryAt < 4000) return;
        lastEnquiryAt = now;
        addToast('A new enquiry needs a response.', 'info');
      })
      .on('postgres_changes', { event: 'INSERT', schema: 'public', table: 'feedback' }, (payload) => {
        if (!isNewFeedback(payload.new)) return;
        if ((pathRef.current || '').includes('/admin/feedback')) return;
        const now = Date.now();
        if (now - lastFeedbackAt < 4000) return;
        lastFeedbackAt = now;
        addToast('New patient feedback was submitted.', 'info');
      })
      .on('postgres_changes', { event: 'INSERT', schema: 'public', table: 'profiles' }, (payload) => {
        if (!isPendingApproval(payload.new)) return;
        if ((pathRef.current || '').includes('/admin/manage-users')) return;
        const now = Date.now();
        if (now - lastPendingAt < 4000) return;
        lastPendingAt = now;
        addToast('A new account is waiting for approval.', 'warning');
      })
      .subscribe();

    return () => {
      supabase.removeChannel(channel);
    };
  }, [enabled, addToast]);
}
