export const VISIT_REASONS = [
  {
    value: 'comprehensiveExam',
    label: 'Comprehensive Eye Exam',
    price: 2500,
    specializations: ['general_ophthalmology', 'cornea_specialist'],
  },
  {
    value: 'glaucomaScreening',
    label: 'Glaucoma Screening',
    price: 3750,
    specializations: ['glaucoma_specialist', 'general_ophthalmology'],
  },
  {
    value: 'diabeticScreening',
    label: 'Diabetic Retinopathy Screening',
    price: 3125,
    specializations: ['retina_specialist', 'general_ophthalmology'],
  },
  {
    value: 'cataract',
    label: 'Cataract Evaluation',
    price: 2500,
    specializations: ['general_ophthalmology', 'cornea_specialist'],
  },
  {
    value: 'emergency',
    label: 'Emergency Eye Care',
    price: 2000,
    specializations: [
      'general_ophthalmology',
      'retina_specialist',
      'glaucoma_specialist',
      'cornea_specialist',
      'neuro_ophthalmology',
    ],
  },
  {
    value: 'contactLens',
    label: 'Contact Lens Fitting',
    price: 1875,
    specializations: ['cornea_specialist', 'general_ophthalmology'],
  },
  {
    value: 'pediatric',
    label: 'Pediatric Eye Concern',
    price: 250,
    specializations: ['pediatric_ophthalmology', 'general_ophthalmology'],
  },
  {
    value: 'neuro',
    label: 'Neuro-Ophthalmology Concern',
    price: 2500,
    specializations: ['neuro_ophthalmology', 'general_ophthalmology'],
  },
  {
    value: 'other',
    label: 'Other / General Consultation',
    price: 1100,
    specializations: null,
  },
];

/** Filter options; `value` matches getAppointmentStatusLabel() output. */
export const APPOINTMENT_STATUSES = [
  { value: 'Pending', label: 'Pending' },
  { value: 'Confirmed', label: 'Confirmed' },
  { value: 'Completed', label: 'Completed' },
  { value: 'Cancelled', label: 'Cancelled' },
  { value: 'Rejected', label: 'Rejected' },
];

export function findVisitReason(stored) {
  const text = String(stored || '').trim();
  if (!text) return null;
  return (
    VISIT_REASONS.find((r) => r.value === text) ||
    VISIT_REASONS.find((r) => text.toLowerCase().includes(r.label.toLowerCase())) ||
    null
  );
}

export function getVisitReasonLabel(stored) {
  return findVisitReason(stored)?.label || String(stored || '').replace(/\s*— for [^(]+/, '').trim() || 'Eye Consultation';
}

export function appointmentMatchesReason(stored, filterValue) {
  if (!filterValue || filterValue === 'all') return true;
  const reason = findVisitReason(stored);
  if (reason) return reason.value === filterValue || reason.label === filterValue;
  return String(stored || '') === filterValue;
}
