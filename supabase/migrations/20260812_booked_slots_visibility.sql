-- Hide taken appointment slots from other patients when booking.
create or replace function public.get_booked_appointment_times(
  p_ophthalmologist_id uuid,
  p_day date
)
returns table (slot_time text)
language sql
stable
security definer
set search_path = public
as $$
  select distinct left(trim(both from a.time::text), 5) as slot_time
  from public.appointments a
  where a.ophthalmologist_id = p_ophthalmologist_id
    and lower(coalesce(a.status, '')) <> 'cancelled'
    and a.time is not null
    and (
      (a.scheduled_date at time zone 'Africa/Johannesburg')::date = p_day
      or a.scheduled_date::date = p_day
      or left(a.scheduled_date::text, 10) = p_day::text
    );
$$;

revoke all on function public.get_booked_appointment_times(uuid, date) from public;
grant execute on function public.get_booked_appointment_times(uuid, date) to authenticated;

-- Clear existing double-bookings so the unique index can be created.
-- Keeps the earliest row per ophthalmologist + local day + time; cancels the rest.
with ranked as (
  select
    id,
    row_number() over (
      partition by
        ophthalmologist_id,
        (scheduled_date at time zone 'Africa/Johannesburg')::date,
        left(trim(both from time::text), 5)
      order by created_at asc nulls last, id asc
    ) as rn
  from public.appointments
  where lower(coalesce(status, '')) <> 'cancelled'
    and time is not null
    and ophthalmologist_id is not null
)
update public.appointments a
set
  status = 'cancelled',
  cancellation_reason = coalesce(
    a.cancellation_reason,
    'Cancelled automatically: duplicate slot (same ophthalmologist, date, and time).'
  ),
  updated_at = now()
from ranked r
where a.id = r.id
  and r.rn > 1;

-- Hard lock: one active booking per ophthalmologist + day + time
create unique index if not exists appointments_unique_active_slot
  on public.appointments (
    ophthalmologist_id,
    ((scheduled_date at time zone 'Africa/Johannesburg')::date),
    (left(trim(both from time::text), 5))
  )
  where lower(coalesce(status, '')) <> 'cancelled'
    and time is not null
    and ophthalmologist_id is not null;
