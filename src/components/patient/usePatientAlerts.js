import { useEffect, useRef } from 'react';
import { supabase } from '../../supabase/client';
import { useToast } from '../common/ToastContainer';
import { getAppointmentStatusLabel, cancelledBy } from '../../utils/statusLabels';
import { getAppointmentDateKey, normalizeSlot } from '../../utils/appointmentTime';
import { formatAppointmentDate } from './patientData';
import { isPatientVisibleScan } from '../../utils/scanVisibility';

const channelSuffix = () => Math.random().toString(36).slice(2, 8);

const appointmentSnapshot = (row) => ({
  label: getAppointmentStatusLabel(row),
  time: normalizeSlot(row?.time),
  proposed: normalizeSlot(row?.proposed_new_time),
  day: getAppointmentDateKey(row?.scheduled_date),
});

function appointmentChangeMessage(prev, next, row) {
  const when = formatAppointmentDate(row);
  if (prev.label !== next.label) {
    if (prev.label === 'New time proposed' && (next.label === 'Confirmed' || next.label === 'Pending')) return null;
    switch (next.label) {
      case 'Confirmed':
        return { text: `Your appointment on ${when}${next.time ? ` at ${next.time}` : ''} was confirmed.`, type: 'success' };
      case 'Rejected':
        return { text: `Your appointment request for ${when} was rejected. Open My Appointments to see the reason.`, type: 'error' };
      case 'New time proposed':
        return {
          text: `Your ophthalmologist proposed a new time${next.proposed ? ` (${next.proposed})` : ''} for ${when}. Please respond in My Appointments.`,
          type: 'warning',
        };
      case 'Completed':
        return { text: `Your appointment on ${when} was marked as completed.`, type: 'info' };
      case 'Cancelled':
        return cancelledBy(row) === 'patient'
          ? null
          : { text: `Your appointment on ${when} was cancelled by the clinic.`, type: 'warning' };
      default:
        return null;
    }
  }
  if ((prev.time !== next.time || prev.day !== next.day) && next.label !== 'Pending') {
    return { text: `Your appointment was moved to ${when}${next.time ? ` at ${next.time}` : ''}.`, type: 'info' };
  }
  return null;
}

/** Live toasts when the ophthalmologist confirms, rejects, reschedules or completes a visit. */
export function usePatientAppointmentAlerts(userId, onChange) {
  const { addToast } = useToast();
  const onChangeRef = useRef(onChange);

  useEffect(() => {
    onChangeRef.current = onChange;
  }, [onChange]);

  useEffect(() => {
    if (!userId) return undefined;
    let cancelled = false;
    const snapshots = new Map();

    supabase
      .from('appointments')
      .select('id, status, time, proposed_new_time, scheduled_date, cancelled_by_role')
      .or(`patient_id.eq.${userId},uid.eq.${userId}`)
      .then(({ data }) => {
        if (cancelled) return;
        (data || []).forEach((row) => {
          if (!snapshots.has(row.id)) snapshots.set(row.id, appointmentSnapshot(row));
        });
      });

    const handle = (payload) => {
      const row = payload.new;
      if (row?.id) {
        const prev = snapshots.get(row.id);
        const next = appointmentSnapshot(row);
        snapshots.set(row.id, next);
        if (prev && payload.eventType === 'UPDATE') {
          const message = appointmentChangeMessage(prev, next, row);
          if (message) addToast(message.text, message.type);
        }
      }
      onChangeRef.current?.(payload);
    };

    const channel = supabase
      .channel(`patient_appointment_alerts_${userId}_${channelSuffix()}`)
      .on(
        'postgres_changes',
        { event: '*', schema: 'public', table: 'appointments', filter: `patient_id=eq.${userId}` },
        handle
      )
      .subscribe();

    return () => {
      cancelled = true;
      supabase.removeChannel(channel);
    };
  }, [userId, addToast]);
}

const hasDiagnosis = (row) => !!String(row?.diagnosis || '').trim();

/** Live toasts when a scan is uploaded for the patient or the ophthalmologist confirms a diagnosis. */
export function usePatientScanAlerts(userId, onChange) {
  const { addToast } = useToast();
  const onChangeRef = useRef(onChange);

  useEffect(() => {
    onChangeRef.current = onChange;
  }, [onChange]);

  useEffect(() => {
    if (!userId) return undefined;
    let cancelled = false;
    const reviewed = new Map();

    supabase
      .from('eye_scans')
      .select('id, diagnosis, status, ai_analysis')
      .eq('patient_id', userId)
      .then(({ data }) => {
        if (cancelled) return;
        (data || []).forEach((row) => {
          if (!reviewed.has(row.id)) {
            reviewed.set(row.id, { visible: isPatientVisibleScan(row), diagnosed: hasDiagnosis(row) });
          }
        });
      });

    const handle = (payload) => {
      const row = payload.new;
      if (row?.id) {
        const before = reviewed.get(row.id) || { visible: false, diagnosed: false };
        const now = { visible: isPatientVisibleScan(row), diagnosed: hasDiagnosis(row) };
        reviewed.set(row.id, now);
        if (payload.eventType === 'INSERT' && now.visible) {
          addToast('Your ophthalmologist added a new eye scan. It is awaiting their review.', 'info');
        } else if (payload.eventType === 'UPDATE' && !before.visible && now.visible && !now.diagnosed) {
          addToast('Your ophthalmologist added a new eye scan. It is awaiting their review.', 'info');
        } else if (payload.eventType === 'UPDATE' && now.visible && !before.diagnosed && now.diagnosed) {
          addToast('Your ophthalmologist reviewed your eye scan. Your report is ready in My Reports.', 'success');
        }
      }
      onChangeRef.current?.(payload);
    };

    const channel = supabase
      .channel(`patient_scan_alerts_${userId}_${channelSuffix()}`)
      .on(
        'postgres_changes',
        { event: '*', schema: 'public', table: 'eye_scans', filter: `patient_id=eq.${userId}` },
        handle
      )
      .subscribe();

    return () => {
      cancelled = true;
      supabase.removeChannel(channel);
    };
  }, [userId, addToast]);
}
