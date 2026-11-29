import { useEffect, useRef } from 'react';
import { useLocation } from 'react-router-dom';
import { supabase } from '../../supabase/client';
import { useToast } from '../common/ToastContainer';
import { cancelledBy, getAppointmentStatusLabel } from '../../utils/statusLabels';
import { formatSlot12h, getAppointmentDateKey } from '../../utils/appointmentTime';
import { formatDay } from './doctorData';
import { formatDisplayName } from '../../utils/formatDisplayName';
import { hasAiResult } from '../../utils/aiAnalysis';
import { isDiscardedScan, needsDoctorDiagnosis } from '../../utils/scanVisibility';

const channelSuffix = () => Math.random().toString(36).slice(2, 8);

const snapshot = (row) => ({
  label: getAppointmentStatusLabel(row),
  time: formatSlot12h(row?.time),
  day: getAppointmentDateKey(row?.scheduled_date),
  cancelledBy: cancelledBy(row),
});

const personName = (row) => formatDisplayName(row?.patient_name) || 'A patient';

const whenText = (row, time) => {
  const day = formatDay(row?.scheduled_date, { day: 'numeric', month: 'short', year: 'numeric' });
  const slot = time || formatSlot12h(row?.time);
  if (day && slot) return `${day} at ${slot}`;
  return day || slot || 'the requested time';
};

function doctorChangeMessage(prev, next, row, eventType) {
  if (eventType === 'INSERT' && next.label === 'Pending') {
    return {
      text: `${personName(row)} requested an appointment for ${whenText(row, next.time)}.`,
      type: 'info',
    };
  }
  if (eventType !== 'UPDATE' || !prev) return null;

  if (prev.label === 'New time proposed' && next.label === 'Confirmed') {
    return {
      text: `${personName(row)} accepted ${whenText(row, next.time)}. The visit is confirmed.`,
      type: 'success',
    };
  }
  if (prev.label === 'New time proposed' && next.label === 'Cancelled' && next.cancelledBy === 'patient') {
    return {
      text: `${personName(row)} declined the proposed time. That request is cancelled.`,
      type: 'warning',
    };
  }
  if (prev.label !== 'Cancelled' && next.label === 'Cancelled' && next.cancelledBy === 'patient') {
    return {
      text: `${personName(row)} cancelled their appointment for ${whenText(row, prev.time || next.time)}.`,
      type: 'warning',
    };
  }
  return null;
}

/** Live toasts when a patient books, accepts a proposed time, declines, or cancels. */
export function useDoctorAppointmentAlerts(userId) {
  const { addToast } = useToast();

  useEffect(() => {
    if (!userId) return undefined;
    let cancelled = false;
    const snapshots = new Map();

    supabase
      .from('appointments')
      .select('id, status, time, scheduled_date, cancelled_by_role, patient_name')
      .eq('ophthalmologist_id', userId)
      .then(({ data }) => {
        if (cancelled) return;
        (data || []).forEach((row) => {
          if (!snapshots.has(row.id)) snapshots.set(row.id, snapshot(row));
        });
      });

    const handle = (payload) => {
      const row = payload.new;
      if (!row?.id) return;
      const prev = snapshots.get(row.id);
      const next = snapshot(row);
      snapshots.set(row.id, next);
      const message = doctorChangeMessage(prev, next, row, payload.eventType);
      if (message) addToast(message.text, message.type);
    };

    const channel = supabase
      .channel(`doctor_appointment_alerts_${userId}_${channelSuffix()}`)
      .on(
        'postgres_changes',
        { event: '*', schema: 'public', table: 'appointments', filter: `ophthalmologist_id=eq.${userId}` },
        handle
      )
      .subscribe();

    return () => {
      cancelled = true;
      supabase.removeChannel(channel);
    };
  }, [userId, addToast]);
}

const onDoctorWorkPage = (pathname = '') =>
  pathname.includes('/ophthalmologist/ai-analysis') || pathname.includes('/ophthalmologist/diagnose');

/** Live toast when an AI result is ready and the patient still needs a diagnosis. */
export function useDoctorScanAlerts(userId) {
  const { addToast } = useToast();
  const location = useLocation();
  const pathRef = useRef(location.pathname);
  pathRef.current = location.pathname;

  useEffect(() => {
    if (!userId) return undefined;
    let cancelled = false;
    const snapshots = new Map();

    supabase
      .from('eye_scans')
      .select('id, diagnosis, ai_analysis')
      .eq('ophthalmologist_id', userId)
      .then(({ data }) => {
        if (cancelled) return;
        (data || []).forEach((row) => {
          snapshots.set(row.id, {
            hasAi: hasAiResult(row.ai_analysis),
            hasDx: Boolean(String(row.diagnosis || '').trim()),
            needsDx: needsDoctorDiagnosis(row),
            discarded: isDiscardedScan(row),
          });
        });
      });

    const channel = supabase
      .channel(`doctor_scan_alerts_${userId}_${channelSuffix()}`)
      .on(
        'postgres_changes',
        { event: '*', schema: 'public', table: 'eye_scans', filter: `ophthalmologist_id=eq.${userId}` },
        (payload) => {
          const row = payload.new;
          if (!row?.id) return;
          const prev = snapshots.get(row.id);
          const next = {
            hasAi: hasAiResult(row.ai_analysis),
            hasDx: Boolean(String(row.diagnosis || '').trim()),
            needsDx: needsDoctorDiagnosis(row),
            discarded: isDiscardedScan(row),
          };
          snapshots.set(row.id, next);
          if (payload.eventType !== 'UPDATE' || !prev) return;
          if (next.discarded || !next.needsDx) return;
          if (prev.hasAi || !next.hasAi || next.hasDx) return;
          if (onDoctorWorkPage(pathRef.current)) return;
          addToast('An AI result is ready. Open Provide Diagnosis to save the report.', 'info');
        }
      )
      .subscribe();

    return () => {
      cancelled = true;
      supabase.removeChannel(channel);
    };
  }, [userId, addToast]);
}
