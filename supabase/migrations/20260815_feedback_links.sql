-- Link patient feedback to a specific appointment or ophthalmologist.

alter table public.feedback
  add column if not exists appointment_id uuid references public.appointments(id) on delete set null;

alter table public.feedback
  add column if not exists ophthalmologist_id uuid references public.ophthalmologists(id) on delete set null;

create index if not exists feedback_appointment_id_idx on public.feedback (appointment_id);
create index if not exists feedback_ophthalmologist_id_idx on public.feedback (ophthalmologist_id);
