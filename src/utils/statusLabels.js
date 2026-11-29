/** Shared appointment / account status helpers so every page labels things the same way. */

export function isCancelledStatus(status) {
  const s = String(status || '').toLowerCase();
  return s === 'cancelled' || s === 'canceled' || s === 'rejected';
}

/** Who ended the appointment: 'patient', 'ophthalmologist', 'admin' or ''. */
export function cancelledBy(appt) {
  return String(appt?.cancelled_by_role || '').toLowerCase();
}

/** Human label for an appointment status, telling "Cancelled" (by patient) apart from "Rejected" (by doctor). */
export function getAppointmentStatusLabel(appt) {
  const s = String(appt?.status || '').toLowerCase();
  if (isCancelledStatus(s)) {
    if (s === 'rejected' || cancelledBy(appt) === 'ophthalmologist') return 'Rejected';
    return 'Cancelled';
  }
  switch (s) {
    case 'pending':
      return 'Pending';
    case 'pending_approval':
      return 'New time proposed';
    case 'confirmed':
    case 'scheduled':
      return 'Confirmed';
    case 'completed':
      return 'Completed';
    default:
      return s ? s.charAt(0).toUpperCase() + s.slice(1).replace(/_/g, ' ') : 'Unknown';
  }
}

export function isDeactivatedStatus(status) {
  const s = String(status || '').toLowerCase().trim();
  return s === 'deactivated' || s === 'inactive' || s === 'disabled';
}
