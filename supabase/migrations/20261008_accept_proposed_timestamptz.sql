-- Patients accept a proposed slot. proposed_new_time is timestamptz in this
-- database, so comparing left(time::text, 5) with left(proposed_new_time::text, 5)
-- compared "10:30" with "2026-". Extract HH:MM in Africa/Johannesburg instead.

create or replace function public.appointment_slot_hhmm(raw text)
returns text
language plpgsql
immutable
as $$
declare
  t timestamptz;
begin
  if raw is null or btrim(raw) = '' then
    return null;
  end if;
  if raw ~ '^\d{1,2}:\d{2}' then
    return lpad(split_part(raw, ':', 1), 2, '0')
      || ':'
      || substring(split_part(raw, ':', 2) from 1 for 2);
  end if;
  begin
    t := raw::timestamptz;
  exception
    when others then
      return null;
  end;
  return to_char(t at time zone 'Africa/Johannesburg', 'HH24:MI');
end;
$$;

create or replace function public.guard_appointment_changes()
returns trigger
language plpgsql
security definer
set search_path = public
as $$
declare
  caller uuid := auth.uid();
  moved boolean;
begin
  if caller is null or public.is_super_admin() then
    return new;
  end if;

  if tg_op = 'INSERT' then
    if caller = new.ophthalmologist_id then
      return new;
    end if;
    if new.patient_id is distinct from caller then
      raise exception 'You can only book appointments for your own account.';
    end if;
    new.status := 'pending';
    return new;
  end if;

  if caller = old.ophthalmologist_id then
    if new.patient_id is distinct from old.patient_id then
      raise exception 'The patient on an appointment cannot be changed.';
    end if;
    return new;
  end if;

  if caller is distinct from old.patient_id then
    raise exception 'You are not allowed to change this appointment.';
  end if;

  if new.patient_id is distinct from old.patient_id
     or (new.ophthalmologist_id is distinct from old.ophthalmologist_id and old.status <> 'pending') then
    raise exception 'You are not allowed to change this appointment.';
  end if;

  if lower(coalesce(old.status, '')) in ('cancelled', 'completed', 'rejected') then
    raise exception 'This appointment can no longer be changed.';
  end if;

  if new.status is distinct from old.status then
    if not (
      new.status = 'cancelled'
      or (old.status = 'pending_approval' and new.status in ('confirmed', 'pending'))
    ) then
      raise exception 'Only the ophthalmologist can change the status of this appointment.';
    end if;
  end if;

  moved := new.scheduled_date is distinct from old.scheduled_date
        or new.time is distinct from old.time;
  if moved and not (
    (old.status = 'pending' and new.status = 'pending')
    or (
      old.status = 'pending_approval'
      and new.status = 'confirmed'
      and public.appointment_slot_hhmm(new.time::text)
        = public.appointment_slot_hhmm(old.proposed_new_time::text)
    )
  ) then
    raise exception 'Only pending appointments can be moved. Ask your ophthalmologist to reschedule.';
  end if;

  return new;
end;
$$;
