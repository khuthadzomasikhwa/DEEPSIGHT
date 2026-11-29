
-- DeepSight security hardening
-- Requires the existing DeepSight database schema.
-- Contains no exported patient records or registration codes.

BEGIN;

SET LOCAL search_path = public, pg_catalog;

CREATE SCHEMA IF NOT EXISTS private;

LOCK TABLE public.appointments IN ACCESS EXCLUSIVE MODE;

CREATE TABLE IF NOT EXISTS private.appointment_slot_reservations (
    ophthalmologist_id uuid NOT NULL,
    slot_at timestamptz NOT NULL,
    appointment_id uuid NOT NULL
        REFERENCES public.appointments(id) ON DELETE CASCADE,
    PRIMARY KEY (ophthalmologist_id, slot_at)
);

CREATE INDEX IF NOT EXISTS
    appointment_slot_reservations_appointment_idx
ON private.appointment_slot_reservations (appointment_id);

ALTER TABLE private.appointment_slot_reservations
ENABLE ROW LEVEL SECURITY;

REVOKE ALL ON TABLE private.appointment_slot_reservations
FROM PUBLIC, anon, authenticated;

DELETE FROM private.appointment_slot_reservations;

INSERT INTO private.appointment_slot_reservations
    (ophthalmologist_id, slot_at, appointment_id)
SELECT ophthalmologist_id,
       date_trunc('minute', scheduled_date), id
FROM public.appointments
WHERE status IS DISTINCT FROM 'cancelled'
AND ophthalmologist_id IS NOT NULL;

INSERT INTO private.appointment_slot_reservations
    (ophthalmologist_id, slot_at, appointment_id)
SELECT ophthalmologist_id,
       date_trunc('minute', proposed_new_time), id
FROM public.appointments
WHERE status = 'pending_approval'
AND proposed_new_time IS NOT NULL
AND ophthalmologist_id IS NOT NULL
AND date_trunc('minute', proposed_new_time)
    IS DISTINCT FROM date_trunc('minute', scheduled_date);



SET LOCAL check_function_bodies = off;
CREATE OR REPLACE FUNCTION public.admin_update_user_access(p_user_id uuid, p_status text DEFAULT NULL::text, p_approval_status text DEFAULT NULL::text, p_admin_role text DEFAULT NULL::text)
 RETURNS void
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO 'public'
AS $function$
declare
  target public.profiles%rowtype;
  other_supers int;
begin
  if not public.is_super_admin() then
    raise exception 'Only a Super Admin can do this.';
  end if;

  select * into target from public.profiles where id = p_user_id;
  if not found then
    raise exception 'User not found.';
  end if;

  if p_status is not null and p_status not in ('active', 'deactivated') then
    raise exception 'Invalid status.';
  end if;
  if p_approval_status is not null and p_approval_status not in ('approved', 'pending', 'rejected') then
    raise exception 'Invalid approval status.';
  end if;
  if p_admin_role is not null and p_admin_role not in ('super_admin', 'viewer') then
    raise exception 'Invalid admin level.';
  end if;
  if p_admin_role is not null and target.role <> 'admin' then
    raise exception 'Only admin accounts have an admin level.';
  end if;

  if p_user_id = auth.uid()
     and (p_status = 'deactivated' or p_admin_role = 'viewer' or p_approval_status in ('pending', 'rejected')) then
    raise exception 'You cannot remove your own access.';
  end if;

  if target.role = 'admin' and target.admin_role = 'super_admin'
     and (p_status = 'deactivated' or p_admin_role = 'viewer' or p_approval_status in ('pending', 'rejected')) then
    select count(*) into other_supers
    from public.profiles
    where role = 'admin' and admin_role = 'super_admin' and id <> p_user_id
      and coalesce(approval_status, 'approved') = 'approved'
      and lower(coalesce(status, 'active')) = 'active';
    if other_supers = 0 then
      raise exception 'There must always be at least one active Super Admin.';
    end if;
  end if;

  update public.profiles
  set
    status = coalesce(p_status, status),
    approval_status = coalesce(p_approval_status, approval_status),
    admin_role = coalesce(p_admin_role, admin_role),
    deactivated_at = case
      when p_status = 'deactivated' then now()
      when p_status = 'active' then null
      else deactivated_at
    end,
    updated_at = now()
  where id = p_user_id;
end;
$function$
;

CREATE OR REPLACE FUNCTION public.appointment_slot_hhmm(raw text)
 RETURNS text
 LANGUAGE plpgsql
 IMMUTABLE
AS $function$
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
$function$
;

CREATE OR REPLACE FUNCTION public.current_app_role()
 RETURNS text
 LANGUAGE sql
 STABLE SECURITY DEFINER
 SET search_path TO ''
AS $function$
    SELECT lower(p.role)
    FROM public.profiles p
    WHERE p.id = auth.uid()
      AND public.is_active_account();
$function$
;

CREATE OR REPLACE FUNCTION public.enforce_single_super_admin()
 RETURNS trigger
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO 'public'
AS $function$
begin
  -- Two admins signing up at the same moment must not both become Super Admin.
  perform pg_advisory_xact_lock(hashtext('deepsight_single_super_admin'));

  if tg_op = 'UPDATE' and old.admin_role = 'super_admin' and auth.uid() is not null then
    if new.admin_role is distinct from 'super_admin'
       or lower(coalesce(new.status, 'active')) <> 'active'
       or coalesce(new.approval_status, 'approved') <> 'approved'
       or new.role is distinct from 'admin' then
      raise exception 'The Super Admin account cannot be deactivated, rejected or changed.';
    end if;
  end if;

  if new.admin_role = 'super_admin'
     and exists (
       select 1 from public.profiles
       where admin_role = 'super_admin' and id <> new.id
     ) then
    if tg_op = 'INSERT' then
      new.admin_role := 'viewer';
      new.approval_status := 'pending';
    else
      raise exception 'There can only be one Super Admin. Other admins stay read-only.';
    end if;
  end if;

  return new;
end;
$function$
;

CREATE OR REPLACE FUNCTION public.get_bookable_ophthalmologist_ids()
 RETURNS TABLE(id uuid)
 LANGUAGE sql
 STABLE SECURITY DEFINER
 SET search_path TO ''
AS $function$
    SELECT o.id
    FROM public.ophthalmologists o
    JOIN public.profiles p ON p.id = o.id
    JOIN auth.users u ON u.id = p.id
    WHERE p.role = 'ophthalmologist'
      AND p.approval_status = 'approved'
      AND p.status = 'active'
      AND u.email_confirmed_at IS NOT NULL
      AND public.is_active_account();
$function$
;

CREATE OR REPLACE FUNCTION public.get_booked_appointment_times(p_ophthalmologist_id uuid, p_day date)
 RETURNS TABLE(slot_time text)
 LANGUAGE sql
 STABLE SECURITY DEFINER
 SET search_path TO ''
AS $function$
    SELECT DISTINCT
        to_char(
            r.slot_at AT TIME ZONE 'Africa/Johannesburg',
            'HH24:MI'
        )
    FROM private.appointment_slot_reservations r
    WHERE r.ophthalmologist_id = p_ophthalmologist_id
    AND (
        r.slot_at AT TIME ZONE 'Africa/Johannesburg'
    )::date = p_day
    AND public.is_active_account()
    ORDER BY 1;
$function$
;

CREATE OR REPLACE FUNCTION public.guard_appointment_changes()
 RETURNS trigger
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO 'public'
AS $function$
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

  -- The appointment's ophthalmologist manages it.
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
    or (old.status = 'pending_approval' and new.status = 'confirmed'
        and
        old.proposed_new_time IS NOT NULL
        AND old.proposed_new_time > now()
        AND new.scheduled_date = old.proposed_new_time
        AND left(trim(new.time), 5) = to_char(
            old.proposed_new_time AT TIME ZONE 'Africa/Johannesburg',
            'HH24:MI'
        )
    )
  ) then
    raise exception 'Only pending appointments can be moved. Ask your ophthalmologist to reschedule.';
  end if;

  return new;
end;
$function$
;

CREATE OR REPLACE FUNCTION public.guard_appointment_ownership()
 RETURNS trigger
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO ''
AS $function$
BEGIN
    IF auth.uid() IS NULL THEN
        RETURN NEW;
    END IF;

    IF NEW.patient_id IS NULL THEN
        RAISE EXCEPTION 'A patient is required.';
    END IF;

    IF NEW.uid IS NOT NULL
       AND NEW.uid IS DISTINCT FROM NEW.patient_id THEN
        RAISE EXCEPTION 'Invalid patient account.';
    END IF;

    IF NEW.beneficiary_id IS NOT NULL
       AND NOT EXISTS (
           SELECT 1
           FROM public.beneficiaries b
           WHERE b.id = NEW.beneficiary_id
           AND b.uid = NEW.patient_id
       ) THEN
        RAISE EXCEPTION 'Invalid beneficiary ownership.';
    END IF;

    IF TG_OP = 'UPDATE' THEN
        IF NEW.patient_id IS DISTINCT FROM OLD.patient_id
           OR NEW.uid IS DISTINCT FROM OLD.uid THEN
            RAISE EXCEPTION 'Appointment ownership cannot be changed.';
        END IF;

        IF public.current_app_role() = 'ophthalmologist'
           AND NEW.ophthalmologist_id
               IS DISTINCT FROM OLD.ophthalmologist_id THEN
            RAISE EXCEPTION 'The assigned doctor cannot be changed.';
        END IF;

        IF OLD.status IS DISTINCT FROM 'pending'
           AND NEW.beneficiary_id
               IS DISTINCT FROM OLD.beneficiary_id THEN
            RAISE EXCEPTION 'The beneficiary cannot be changed.';
        END IF;
    END IF;

    IF TG_OP = 'INSERT' THEN
        IF public.current_app_role() = 'ophthalmologist' THEN
            RAISE EXCEPTION 'Doctors cannot create appointments.';
        END IF;
        IF public.current_app_role() = 'ophthalmologist'
           AND NEW.ophthalmologist_id
               IS DISTINCT FROM auth.uid() THEN
            RAISE EXCEPTION 'Invalid doctor assignment.';
        END IF;
    END IF;

    RETURN NEW;
END;
$function$
;

CREATE OR REPLACE FUNCTION public.guard_bookable_doctor()
 RETURNS trigger
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO ''
AS $function$
BEGIN
    IF auth.uid() IS NULL THEN
        RETURN NEW;
    END IF;

    IF TG_OP = 'UPDATE' THEN
        IF NEW.ophthalmologist_id
           IS NOT DISTINCT FROM OLD.ophthalmologist_id THEN
            RETURN NEW;
        END IF;
    END IF;

    IF NOT EXISTS (
        SELECT 1
        FROM public.ophthalmologists o
        JOIN public.profiles p ON p.id = o.id
        JOIN auth.users u ON u.id = o.id
        WHERE o.id = NEW.ophthalmologist_id
        AND p.role = 'ophthalmologist'
        AND p.status = 'active'
        AND p.approval_status = 'approved'
        AND u.email_confirmed_at IS NOT NULL
    ) THEN
        RAISE EXCEPTION 'The selected doctor is not available for booking.';
    END IF;

    RETURN NEW;
END;
$function$
;

CREATE OR REPLACE FUNCTION public.guard_eye_scan_ownership()
 RETURNS trigger
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO ''
AS $function$
BEGIN
    IF auth.uid() IS NULL THEN
        RETURN NEW;
    END IF;

    IF public.current_app_role() NOT IN (
        'ophthalmologist', 'admin'
    ) THEN
        RAISE EXCEPTION 'Unauthorized scan operation.';
    END IF;

    IF public.current_app_role() = 'ophthalmologist'
       AND NEW.ophthalmologist_id
           IS DISTINCT FROM auth.uid() THEN
        RAISE EXCEPTION 'Invalid scan ownership.';
    END IF;

    IF TG_OP = 'UPDATE' THEN

        IF NEW.patient_id IS DISTINCT FROM OLD.patient_id
           OR NEW.ophthalmologist_id
               IS DISTINCT FROM OLD.ophthalmologist_id
           OR NEW.beneficiary_id
               IS DISTINCT FROM OLD.beneficiary_id
           OR NEW.image_path IS DISTINCT FROM OLD.image_path
           OR NEW.image_url IS DISTINCT FROM OLD.image_url
           OR (
               OLD.appointment_id IS NOT NULL
               AND NEW.appointment_id
                   IS DISTINCT FROM OLD.appointment_id
           ) THEN
            RAISE EXCEPTION 'Scan ownership cannot be changed.';
        END IF;

        IF nullif(trim(OLD.diagnosis), '') IS NOT NULL
           AND (
               NEW.status = 'discarded'
               OR NEW.ai_analysis->>'discarded' = 'true'
               OR nullif(trim(NEW.diagnosis), '') IS NULL
           ) THEN
            RAISE EXCEPTION 'A diagnosed scan cannot be discarded.';
        END IF;

        IF OLD.status = 'discarded'
           OR OLD.ai_analysis->>'discarded' = 'true' THEN
            RAISE EXCEPTION 'A discarded scan cannot be modified.';
        END IF;

    END IF;

    IF TG_OP = 'INSERT' THEN

        IF NEW.appointment_id IS NULL
           OR NEW.patient_id IS NULL
           OR NEW.ophthalmologist_id IS NULL
           OR NEW.image_path IS NULL THEN
            RAISE EXCEPTION 'Incomplete scan information.';
        END IF;

        IF split_part(NEW.image_path, '/', 1)
               IS DISTINCT FROM 'eye_scans'
           OR split_part(NEW.image_path, '/', 2)
               IS DISTINCT FROM NEW.patient_id::text THEN
            RAISE EXCEPTION 'Invalid scan image path.';
        END IF;

        IF NOT EXISTS (
            SELECT 1
            FROM storage.objects o
            WHERE o.bucket_id = 'eye-scans'
            AND o.name = NEW.image_path
            AND o.owner = NEW.ophthalmologist_id
        ) THEN
            RAISE EXCEPTION 'Invalid scan image ownership.';
        END IF;

    END IF;

    IF NEW.appointment_id IS NOT NULL
       AND NOT EXISTS (
           SELECT 1
           FROM public.appointments a
           WHERE a.id = NEW.appointment_id
           AND a.ophthalmologist_id = NEW.ophthalmologist_id
           AND coalesce(a.patient_id, a.uid) = NEW.patient_id
           AND a.beneficiary_id
               IS NOT DISTINCT FROM NEW.beneficiary_id
       ) THEN
        RAISE EXCEPTION 'Scan does not match its appointment.';
    END IF;

    RETURN NEW;
END;
$function$
;

CREATE OR REPLACE FUNCTION public.guard_message_changes()
 RETURNS trigger
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO 'public'
AS $function$
declare
  caller uuid := auth.uid();
begin
  if caller is null then
    return new;
  end if;

  if tg_op = 'INSERT' then
      new.created_at := now();
    if new.sender_id is distinct from caller then
      raise exception 'You can only send messages as yourself.';
    end if;
    return new;
  end if;

  if new.sender_id is distinct from old.sender_id or new.receiver_id is distinct from old.receiver_id then
    raise exception 'Message participants cannot be changed.';
  end if;

  if new.created_at is distinct from old.created_at then
          raise exception 'The original message timestamp cannot be changed.';
        end if;

        if caller = old.sender_id then
    if (new.content is distinct from old.content
        or new.deleted_for_everyone is distinct from old.deleted_for_everyone)
       and old.created_at < now() - interval '15 minutes' then
      raise exception 'Messages can only be edited or deleted within 15 minutes.';
    end if;
    return new;
  end if;

  if caller = old.receiver_id then
    if new.content is distinct from old.content
       or new.deleted_for_everyone is distinct from old.deleted_for_everyone
       or new.edited_at is distinct from old.edited_at
       or new.reply_to_id is distinct from old.reply_to_id
       or new.created_at is distinct from old.created_at then
      raise exception 'You can only mark messages you received as read.';
    end if;
    return new;
  end if;

  raise exception 'You are not part of this conversation.';
end;
$function$
;

CREATE OR REPLACE FUNCTION public.guard_patient_reschedule()
 RETURNS trigger
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO ''
AS $function$
BEGIN
    IF auth.uid() IS NULL
       OR public.current_app_role() <> 'patient' THEN
        RETURN NEW;
    END IF;

    IF TG_OP = 'INSERT' THEN
        NEW.proposed_new_time := NULL;
        NEW.proposed_end_time := NULL;
        NEW.proposed_duration := NULL;
        NEW.requires_patient_approval := false;
        RETURN NEW;
    END IF;

    IF OLD.status = 'pending_approval'
       AND NEW.status = 'confirmed' THEN

        IF OLD.proposed_new_time IS NULL
           OR OLD.proposed_new_time <= now()
           OR NEW.scheduled_date
               IS DISTINCT FROM OLD.proposed_new_time
           OR left(trim(NEW.time), 5)
               IS DISTINCT FROM to_char(
                   OLD.proposed_new_time
                       AT TIME ZONE 'Africa/Johannesburg',
                   'HH24:MI'
               ) THEN
            RAISE EXCEPTION 'Invalid or expired proposed appointment time.';
        END IF;

        NEW.confirmed_by := auth.uid();
        NEW.confirmed_at := now();
        NEW.proposed_new_time := NULL;
        NEW.proposed_end_time := NULL;
        NEW.proposed_duration := NULL;
        NEW.requires_patient_approval := false;

        RETURN NEW;
    END IF;

    IF NEW.status = 'cancelled' THEN
        NEW.proposed_new_time := NULL;
        NEW.proposed_end_time := NULL;
        NEW.proposed_duration := NULL;
        NEW.requires_patient_approval := false;
        NEW.cancelled_by := auth.uid();
        NEW.cancelled_by_role := 'patient';
        NEW.cancelled_at := now();

        RETURN NEW;
    END IF;

    IF NEW.proposed_new_time
           IS DISTINCT FROM OLD.proposed_new_time
       OR NEW.proposed_end_time
           IS DISTINCT FROM OLD.proposed_end_time
       OR NEW.proposed_duration
           IS DISTINCT FROM OLD.proposed_duration
       OR NEW.requires_patient_approval
           IS DISTINCT FROM OLD.requires_patient_approval
       OR NEW.reschedule_requested_at
           IS DISTINCT FROM OLD.reschedule_requested_at
       OR NEW.reschedule_reason
           IS DISTINCT FROM OLD.reschedule_reason THEN

        RAISE EXCEPTION 'Only the assigned doctor can propose a new time.';
    END IF;

    IF OLD.status = 'pending_approval'
       AND NEW.status IS DISTINCT FROM OLD.status THEN
        RAISE EXCEPTION 'Accept or decline the proposed appointment.';
    END IF;

    RETURN NEW;
END;
$function$
;

CREATE OR REPLACE FUNCTION public.guard_profile_columns()
 RETURNS trigger
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO 'public'
AS $function$
begin
  -- Service role, SQL editor and the signup trigger run without a user.
  if auth.uid() is null or public.is_super_admin() then
    return new;
  end if;

  if tg_op = 'INSERT' then
    if new.id <> auth.uid() then
      raise exception 'You can only create your own profile.';
    end if;
    if lower(coalesce(new.role, 'patient')) not in ('patient', 'ophthalmologist', 'admin') then
      new.role := 'patient';
    end if;
    new.status := 'active';
    new.approval_status := case when new.role = 'patient' then 'approved' else 'pending' end;
    new.admin_role := case when new.role = 'admin' then 'viewer' else null end;
    return new;
  end if;

  if new.role is distinct from old.role
     or new.admin_role is distinct from old.admin_role
     or new.approval_status is distinct from old.approval_status
     or new.staff_number is distinct from old.staff_number then
    raise exception 'You are not allowed to change account roles or approval.';
  end if;

  if new.status is distinct from old.status then
    if not (new.id = auth.uid() and lower(coalesce(new.status, '')) = 'deactivated') then
      raise exception 'You are not allowed to change account status.';
    end if;
  end if;

  return new;
end;
$function$
;

CREATE OR REPLACE FUNCTION public.guard_registration_number()
 RETURNS trigger
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO 'public'
AS $function$
begin
  if auth.uid() is null or public.is_super_admin() then
    return new;
  end if;
  if new.registration_number is distinct from old.registration_number then
    raise exception 'Your registration number can only be changed by a DeepSight administrator.';
  end if;
  return new;
end;
$function$
;

CREATE OR REPLACE FUNCTION public.guard_report_ownership()
 RETURNS trigger
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO ''
AS $function$
BEGIN
    IF auth.uid() IS NULL THEN
        RETURN NEW;
    END IF;

    IF public.current_app_role() NOT IN (
        'ophthalmologist', 'admin'
    ) THEN
        RAISE EXCEPTION 'Unauthorized report operation.';
    END IF;

    IF public.current_app_role() = 'ophthalmologist'
       AND NEW.ophthalmologist_id
           IS DISTINCT FROM auth.uid() THEN
        RAISE EXCEPTION 'Invalid report ownership.';
    END IF;

    IF TG_OP = 'UPDATE' THEN
        IF NEW.patient_id IS DISTINCT FROM OLD.patient_id
           OR NEW.ophthalmologist_id
               IS DISTINCT FROM OLD.ophthalmologist_id
           OR NEW.eye_scan_id
               IS DISTINCT FROM OLD.eye_scan_id THEN
            RAISE EXCEPTION 'Report ownership cannot be changed.';
        END IF;
    END IF;

    IF NEW.eye_scan_id IS NULL
       OR NOT EXISTS (
           SELECT 1
           FROM public.eye_scans s
           WHERE s.id = NEW.eye_scan_id
           AND s.patient_id = NEW.patient_id
           AND s.ophthalmologist_id = NEW.ophthalmologist_id
           AND s.status IS DISTINCT FROM 'discarded'
           AND coalesce(
               s.ai_analysis->>'discarded', 'false'
           ) <> 'true'
       ) THEN
        RAISE EXCEPTION 'Invalid report scan association.';
    END IF;

    RETURN NEW;
END;
$function$
;

CREATE OR REPLACE FUNCTION public.handle_new_user()
 RETURNS trigger
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO 'public'
AS $function$
declare
  meta jsonb := coalesce(new.raw_user_meta_data, '{}'::jsonb);
  user_role text := lower(coalesce(meta->>'role', 'patient'));
  display text := coalesce(nullif(trim(meta->>'displayName'), ''), new.email);
  first_names text := coalesce(
    nullif(trim(meta->>'firstNames'), ''),
    nullif(trim(meta->>'firstName'), ''),
    ''
  );
  last_name text := coalesce(nullif(trim(meta->>'lastName'), ''), '');
  approval text := 'approved';
  admin_level text := null;
  dob date := null;
begin
  -- Preserve existing account permissions.
  if exists (
    select 1 from public.profiles
    where id = new.id
  ) then
    return new;
  end if;

  if user_role not in ('patient', 'ophthalmologist', 'admin') then
    user_role := 'patient';
  end if;

  if user_role = 'ophthalmologist' then
    approval := 'pending';
  elsif user_role = 'admin' then
    -- The very first admin (no approved super admin yet) bootstraps the system.
    if exists (
      select 1 from public.profiles
      where role = 'admin' and admin_role = 'super_admin' and coalesce(approval_status, 'approved') = 'approved'
    ) then
      approval := 'pending';
      admin_level := 'viewer';
    else
      approval := 'approved';
      admin_level := 'super_admin';
    end if;
  end if;

  begin
    if nullif(trim(coalesce(meta->>'dateOfBirth', '')), '') is not null then
      dob := (meta->>'dateOfBirth')::date;
    end if;
  exception
    when others then
      dob := null;
  end;

  insert into public.profiles (
    id, email, role, display_name, status, approval_status, admin_role, staff_number, created_at, updated_at
  )
  values (
    new.id, new.email, user_role, display, 'active', approval, admin_level,
    case when user_role = 'admin' then nullif(trim(coalesce(meta->>'staffNumber', '')), '') end,
    now(), now()
  )
  on conflict (id) do nothing;

  if not found then
    return new;
  end if;

  if user_role = 'ophthalmologist' then
    insert into public.ophthalmologists (
      id, email, first_name, last_name, specialization, phone, registration_number, created_at, updated_at
    )
    values (
      new.id,
      new.email,
      first_names,
      last_name,
      coalesce(meta->>'specialization', ''),
      coalesce(meta->>'phone', ''),
      nullif(trim(coalesce(meta->>'registrationNumber', '')), ''),
      now(),
      now()
    )
    on conflict (id) do update
    set
      email = excluded.email,
      first_name = excluded.first_name,
      last_name = excluded.last_name,
      specialization = excluded.specialization,
      phone = excluded.phone,
      registration_number = excluded.registration_number,
      updated_at = now();

  elsif user_role = 'patient' then
    insert into public.patients (
      id, email, title, initials, first_name, last_name,
      phone, address, date_of_birth, gender, created_at, updated_at
    )
    values (
      new.id,
      new.email,
      coalesce(meta->>'title', ''),
      coalesce(meta->>'initials', ''),
      first_names,
      last_name,
      coalesce(meta->>'phone', ''),
      coalesce(meta->>'address', ''),
      dob,
      coalesce(nullif(meta->>'gender', ''), 'prefer-not-to-say'),
      now(),
      now()
    )
    on conflict (id) do update
    set
      email = excluded.email,
      title = excluded.title,
      initials = excluded.initials,
      first_name = excluded.first_name,
      last_name = excluded.last_name,
      phone = excluded.phone,
      address = excluded.address,
      date_of_birth = excluded.date_of_birth,
      gender = excluded.gender,
      updated_at = now();
  end if;

  return new;
exception
  when others then
    raise exception 'Account setup failed (%). Signup cancelled.', SQLERRM;
end;
$function$
;

CREATE OR REPLACE FUNCTION public.is_active_account()
 RETURNS boolean
 LANGUAGE sql
 STABLE SECURITY DEFINER
 SET search_path TO ''
AS $function$
    SELECT EXISTS (
        SELECT 1
        FROM public.profiles p
        JOIN auth.users u ON u.id = p.id
        WHERE p.id = auth.uid()
          AND p.status = 'active'
          AND p.approval_status = 'approved'
          AND u.email_confirmed_at IS NOT NULL
    );
$function$
;

CREATE OR REPLACE FUNCTION public.is_admin()
 RETURNS boolean
 LANGUAGE sql
 STABLE SECURITY DEFINER
 SET search_path TO ''
AS $function$
    SELECT public.is_active_account()
        AND EXISTS (
            SELECT 1 FROM public.profiles
            WHERE id = auth.uid()
            AND role = 'admin'
        );
$function$
;

CREATE OR REPLACE FUNCTION public.is_admin_viewer()
 RETURNS boolean
 LANGUAGE sql
 STABLE SECURITY DEFINER
 SET search_path TO 'public'
AS $function$
  select exists (
    select 1 from public.profiles
    where id = auth.uid()
      and role = 'admin'
      and coalesce(admin_role, 'viewer') <> 'super_admin'
  );
$function$
;

CREATE OR REPLACE FUNCTION public.is_staff_identifier_taken(p_role text, p_value text)
 RETURNS boolean
 LANGUAGE sql
 STABLE SECURITY DEFINER
 SET search_path TO 'public'
AS $function$
  select case lower(coalesce(p_role, ''))
    when 'ophthalmologist' then exists (
      select 1 from public.ophthalmologists
      where public.normalize_identifier(registration_number) = public.normalize_identifier(p_value)
    )
    when 'admin' then exists (
      select 1 from public.profiles
      where public.normalize_identifier(staff_number) = public.normalize_identifier(p_value)
    )
    else false
  end;
$function$
;

CREATE OR REPLACE FUNCTION public.is_super_admin()
 RETURNS boolean
 LANGUAGE sql
 STABLE SECURITY DEFINER
 SET search_path TO ''
AS $function$
    SELECT public.is_admin()
        AND EXISTS (
            SELECT 1 FROM public.profiles
            WHERE id = auth.uid()
            AND admin_role = 'super_admin'
        );
$function$
;

CREATE OR REPLACE FUNCTION public.jwt_role()
 RETURNS text
 LANGUAGE sql
 STABLE SECURITY DEFINER
 SET search_path TO ''
AS $function$
    SELECT COALESCE(public.current_app_role(), '');
$function$
;

CREATE OR REPLACE FUNCTION public.normalize_identifier(p_value text)
 RETURNS text
 LANGUAGE sql
 IMMUTABLE
AS $function$
  select nullif(upper(regexp_replace(coalesce(p_value, ''), '[^A-Za-z0-9]', '', 'g')), '');
$function$
;

CREATE OR REPLACE FUNCTION public.purge_stale_unverified_signups()
 RETURNS integer
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO 'public', 'auth'
AS $function$
declare
  stale record;
  removed integer := 0;
begin
  for stale in
    select id from auth.users
    where email_confirmed_at is null
      and created_at < now() - interval '24 hours'
  loop
    begin
      perform public.purge_unverified_user(stale.id);
      removed := removed + 1;
    exception
      when others then
        null;
    end;
  end loop;
  return removed;
end;
$function$
;

CREATE OR REPLACE FUNCTION public.release_unverified_signup(p_email text)
 RETURNS void
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO 'public', 'auth'
AS $function$
declare
  target uuid;
begin
  begin
    perform public.purge_stale_unverified_signups();
  exception
    when others then
      null;
  end;

  select id into target
  from auth.users
  where lower(email) = lower(trim(coalesce(p_email, '')))
    and email_confirmed_at is null
  limit 1;

  if target is not null then
    perform public.purge_unverified_user(target);
  end if;
end;
$function$
;

CREATE OR REPLACE FUNCTION public.sync_appointment_slots()
 RETURNS trigger
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO ''
AS $function$
BEGIN
    IF NEW.status IS DISTINCT FROM 'cancelled' THEN

        IF NEW.ophthalmologist_id IS NULL
           OR NEW.scheduled_date IS NULL
           OR NEW.time IS NULL THEN
            RAISE EXCEPTION 'A valid doctor and appointment time are required.';
        END IF;

        IF trim(NEW.time) !~
            '^([01][0-9]|2[0-3]):[0-5][0-9](:00)?$'
           OR left(trim(NEW.time), 5)
              IS DISTINCT FROM to_char(
                  NEW.scheduled_date
                      AT TIME ZONE 'Africa/Johannesburg',
                  'HH24:MI'
              ) THEN
            RAISE EXCEPTION 'Invalid appointment time.';
        END IF;

        IF NEW.status = 'pending_approval'
           AND NEW.proposed_new_time IS NULL THEN
            RAISE EXCEPTION 'A proposed appointment time is required.';
        END IF;

    END IF;

    DELETE FROM private.appointment_slot_reservations
    WHERE appointment_id = NEW.id;

    IF NEW.status = 'cancelled' THEN
        RETURN NEW;
    END IF;

    INSERT INTO private.appointment_slot_reservations (
        ophthalmologist_id,
        slot_at,
        appointment_id
    )
    VALUES (
        NEW.ophthalmologist_id,
        date_trunc('minute', NEW.scheduled_date),
        NEW.id
    );

    IF NEW.status = 'pending_approval'
       AND NEW.proposed_new_time IS NOT NULL
       AND date_trunc('minute', NEW.proposed_new_time)
           IS DISTINCT FROM date_trunc('minute', NEW.scheduled_date) THEN

        INSERT INTO private.appointment_slot_reservations (
            ophthalmologist_id,
            slot_at,
            appointment_id
        )
        VALUES (
            NEW.ophthalmologist_id,
            date_trunc('minute', NEW.proposed_new_time),
            NEW.id
        );

    END IF;

    RETURN NEW;

EXCEPTION
    WHEN unique_violation THEN
        RAISE EXCEPTION
            'This appointment slot is already reserved. Please choose another time.'
            USING ERRCODE = '23505';
END;
$function$
;

CREATE OR REPLACE FUNCTION public.sync_auth_ban()
 RETURNS trigger
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO 'public', 'auth'
AS $function$
declare
  blocked boolean :=
    lower(coalesce(new.status, 'active')) in ('deactivated', 'inactive', 'suspended', 'disabled')
    or coalesce(new.approval_status, 'approved') = 'rejected';
begin
  if tg_op = 'UPDATE'
     and new.status is not distinct from old.status
     and new.approval_status is not distinct from old.approval_status then
    return new;
  end if;

  update auth.users
  set banned_until = case when blocked then 'infinity'::timestamptz else null end
  where id = new.id;

  return new;
end;
$function$
;

CREATE OR REPLACE FUNCTION public.validate_signup_metadata()
 RETURNS trigger
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO 'public', 'private'
AS $function$
declare
  meta jsonb := coalesce(new.raw_user_meta_data, '{}'::jsonb);
  user_role text := lower(coalesce(meta->>'role', 'patient'));
  code text := trim(coalesce(meta->>'registrationCode', ''));
begin
  if user_role not in ('patient', 'ophthalmologist', 'admin') then
    user_role := 'patient';
  end if;

  if user_role in ('ophthalmologist', 'admin') then
    if not public.verify_registration_code(user_role, code) then
      raise exception 'Invalid registration code.';
    end if;
  end if;

  if user_role = 'ophthalmologist'
     and nullif(trim(coalesce(meta->>'registrationNumber', '')), '') is null then
    raise exception 'A professional registration number is required.';
  end if;

  if user_role = 'admin'
     and nullif(trim(coalesce(meta->>'staffNumber', '')), '') is null then
    raise exception 'A staff number is required.';
  end if;

  new.raw_user_meta_data := (meta - 'registrationCode' - 'registeredWithCode' - 'adminRole')
    || jsonb_build_object('role', user_role);
  return new;
end;
$function$
;

CREATE OR REPLACE FUNCTION public.verify_registration_code(p_role text, p_code text)
 RETURNS boolean
 LANGUAGE sql
 STABLE SECURITY DEFINER
 SET search_path TO 'public', 'private'
AS $function$
  select exists (
    select 1
    from private.app_settings
    where key = lower(coalesce(p_role, '')) || '_registration_code'
      and value = trim(coalesce(p_code, ''))
      and lower(coalesce(p_role, '')) in ('ophthalmologist', 'admin')
  );
$function$
;
SET LOCAL check_function_bodies = on;

DROP TRIGGER IF EXISTS before_auth_user_created ON auth.users;
CREATE TRIGGER before_auth_user_created BEFORE INSERT ON auth.users FOR EACH ROW EXECUTE FUNCTION validate_signup_metadata();

DROP TRIGGER IF EXISTS before_auth_user_resignup ON auth.users;
CREATE TRIGGER before_auth_user_resignup BEFORE UPDATE ON auth.users FOR EACH ROW WHEN (((old.email_confirmed_at IS NULL) AND (new.email_confirmed_at IS NULL) AND (new.raw_user_meta_data IS DISTINCT FROM old.raw_user_meta_data))) EXECUTE FUNCTION validate_signup_metadata();

DROP TRIGGER IF EXISTS on_auth_user_confirmed ON auth.users;
CREATE TRIGGER on_auth_user_confirmed AFTER UPDATE ON auth.users FOR EACH ROW WHEN (((old.email_confirmed_at IS NULL) AND (new.email_confirmed_at IS NOT NULL))) EXECUTE FUNCTION handle_new_user();

DROP TRIGGER IF EXISTS on_auth_user_created ON auth.users;
CREATE TRIGGER on_auth_user_created AFTER INSERT ON auth.users FOR EACH ROW EXECUTE FUNCTION handle_new_user();

DROP TRIGGER IF EXISTS guard_appointment_changes ON public.appointments;
CREATE TRIGGER guard_appointment_changes BEFORE INSERT OR UPDATE ON public.appointments FOR EACH ROW EXECUTE FUNCTION guard_appointment_changes();

DROP TRIGGER IF EXISTS guard_appointment_ownership ON public.appointments;
CREATE TRIGGER guard_appointment_ownership BEFORE INSERT OR UPDATE ON public.appointments FOR EACH ROW EXECUTE FUNCTION guard_appointment_ownership();

DROP TRIGGER IF EXISTS guard_bookable_doctor ON public.appointments;
CREATE TRIGGER guard_bookable_doctor BEFORE INSERT OR UPDATE ON public.appointments FOR EACH ROW EXECUTE FUNCTION guard_bookable_doctor();

DROP TRIGGER IF EXISTS guard_patient_reschedule ON public.appointments;
CREATE TRIGGER guard_patient_reschedule BEFORE INSERT OR UPDATE ON public.appointments FOR EACH ROW EXECUTE FUNCTION guard_patient_reschedule();

DROP TRIGGER IF EXISTS sync_appointment_slots ON public.appointments;
CREATE TRIGGER sync_appointment_slots AFTER INSERT OR UPDATE ON public.appointments FOR EACH ROW EXECUTE FUNCTION sync_appointment_slots();

DROP TRIGGER IF EXISTS guard_eye_scan_ownership ON public.eye_scans;
CREATE TRIGGER guard_eye_scan_ownership BEFORE INSERT OR UPDATE ON public.eye_scans FOR EACH ROW EXECUTE FUNCTION guard_eye_scan_ownership();

DROP TRIGGER IF EXISTS guard_message_changes ON public.messages;
CREATE TRIGGER guard_message_changes BEFORE INSERT OR UPDATE ON public.messages FOR EACH ROW EXECUTE FUNCTION guard_message_changes();

DROP TRIGGER IF EXISTS guard_registration_number ON public.ophthalmologists;
CREATE TRIGGER guard_registration_number BEFORE UPDATE ON public.ophthalmologists FOR EACH ROW EXECUTE FUNCTION guard_registration_number();

DROP TRIGGER IF EXISTS enforce_single_super_admin ON public.profiles;
CREATE TRIGGER enforce_single_super_admin BEFORE INSERT OR UPDATE ON public.profiles FOR EACH ROW EXECUTE FUNCTION enforce_single_super_admin();

DROP TRIGGER IF EXISTS guard_profile_columns ON public.profiles;
CREATE TRIGGER guard_profile_columns BEFORE INSERT OR UPDATE ON public.profiles FOR EACH ROW EXECUTE FUNCTION guard_profile_columns();

DROP TRIGGER IF EXISTS sync_auth_ban ON public.profiles;
CREATE TRIGGER sync_auth_ban AFTER UPDATE ON public.profiles FOR EACH ROW EXECUTE FUNCTION sync_auth_ban();

DROP TRIGGER IF EXISTS guard_report_ownership ON public.reports;
CREATE TRIGGER guard_report_ownership BEFORE INSERT OR UPDATE ON public.reports FOR EACH ROW EXECUTE FUNCTION guard_report_ownership();


-- Remove obsolete policies.
DROP POLICY IF EXISTS messages_delete_own
ON public.messages;

DROP POLICY IF EXISTS "Users can insert own profile"
ON public.profiles;

DROP POLICY IF EXISTS profiles_insert_own
ON public.profiles;

DROP POLICY IF EXISTS typing_status_all
ON public.typing_status;



ALTER TABLE public.announcements ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.appointments ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.beneficiaries ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.enquiries ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.eye_scans ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.feedback ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.messages ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.ophthalmologists ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.patients ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.profiles ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.recovery_logs ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.reports ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.typing_status ENABLE ROW LEVEL SECURITY;

DROP POLICY IF EXISTS "DeepSight active accounts only" ON public.announcements;
CREATE POLICY "DeepSight active accounts only" ON public.announcements AS RESTRICTIVE FOR ALL TO authenticated USING (is_active_account()) WITH CHECK (is_active_account());

DROP POLICY IF EXISTS "DeepSight viewers read-only delete" ON public.announcements;
CREATE POLICY "DeepSight viewers read-only delete" ON public.announcements AS RESTRICTIVE FOR DELETE TO authenticated USING ((NOT is_admin_viewer()));

DROP POLICY IF EXISTS "DeepSight viewers read-only insert" ON public.announcements;
CREATE POLICY "DeepSight viewers read-only insert" ON public.announcements AS RESTRICTIVE FOR INSERT TO authenticated WITH CHECK ((NOT is_admin_viewer()));

DROP POLICY IF EXISTS "DeepSight viewers read-only update" ON public.announcements;
CREATE POLICY "DeepSight viewers read-only update" ON public.announcements AS RESTRICTIVE FOR UPDATE TO authenticated USING ((NOT is_admin_viewer())) WITH CHECK ((NOT is_admin_viewer()));

DROP POLICY IF EXISTS announcements_select_all ON public.announcements;
CREATE POLICY announcements_select_all ON public.announcements AS PERMISSIVE FOR SELECT TO public USING (true);

DROP POLICY IF EXISTS announcements_write_admin ON public.announcements;
CREATE POLICY announcements_write_admin ON public.announcements AS PERMISSIVE FOR ALL TO public USING ((jwt_role() = 'admin'::text)) WITH CHECK ((jwt_role() = 'admin'::text));

DROP POLICY IF EXISTS "DeepSight active accounts only" ON public.appointments;
CREATE POLICY "DeepSight active accounts only" ON public.appointments AS RESTRICTIVE FOR ALL TO authenticated USING (is_active_account()) WITH CHECK (is_active_account());

DROP POLICY IF EXISTS "DeepSight viewers read-only delete" ON public.appointments;
CREATE POLICY "DeepSight viewers read-only delete" ON public.appointments AS RESTRICTIVE FOR DELETE TO authenticated USING ((NOT is_admin_viewer()));

DROP POLICY IF EXISTS "DeepSight viewers read-only insert" ON public.appointments;
CREATE POLICY "DeepSight viewers read-only insert" ON public.appointments AS RESTRICTIVE FOR INSERT TO authenticated WITH CHECK ((NOT is_admin_viewer()));

DROP POLICY IF EXISTS "DeepSight viewers read-only update" ON public.appointments;
CREATE POLICY "DeepSight viewers read-only update" ON public.appointments AS RESTRICTIVE FOR UPDATE TO authenticated USING ((NOT is_admin_viewer())) WITH CHECK ((NOT is_admin_viewer()));

DROP POLICY IF EXISTS appointments_insert ON public.appointments;
CREATE POLICY appointments_insert ON public.appointments
AS PERMISSIVE
FOR INSERT TO authenticated
WITH CHECK (
    public.is_active_account()
    AND (
        (
            public.current_app_role() = 'patient'
            AND auth.uid() = patient_id
            AND (uid IS NULL OR uid = auth.uid())
        )
        OR public.is_admin()
    )
);

DROP POLICY IF EXISTS appointments_select ON public.appointments;
CREATE POLICY appointments_select ON public.appointments AS PERMISSIVE FOR SELECT TO public USING (((auth.uid() = patient_id) OR (auth.uid() = uid) OR (auth.uid() = ophthalmologist_id) OR (jwt_role() = 'admin'::text)));

DROP POLICY IF EXISTS appointments_update ON public.appointments;
CREATE POLICY appointments_update ON public.appointments AS PERMISSIVE FOR UPDATE TO public USING (((auth.uid() = patient_id) OR (auth.uid() = uid) OR (auth.uid() = ophthalmologist_id) OR (jwt_role() = 'admin'::text)));

DROP POLICY IF EXISTS "DeepSight active accounts only" ON public.beneficiaries;
CREATE POLICY "DeepSight active accounts only" ON public.beneficiaries AS RESTRICTIVE FOR ALL TO authenticated USING (is_active_account()) WITH CHECK (is_active_account());

DROP POLICY IF EXISTS "DeepSight beneficiary deletion ownership" ON public.beneficiaries;
CREATE POLICY "DeepSight beneficiary deletion ownership" ON public.beneficiaries AS RESTRICTIVE FOR DELETE TO authenticated USING (((auth.uid() = uid) OR is_admin()));

DROP POLICY IF EXISTS "DeepSight viewers read-only delete" ON public.beneficiaries;
CREATE POLICY "DeepSight viewers read-only delete" ON public.beneficiaries AS RESTRICTIVE FOR DELETE TO authenticated USING ((NOT is_admin_viewer()));

DROP POLICY IF EXISTS "DeepSight viewers read-only insert" ON public.beneficiaries;
CREATE POLICY "DeepSight viewers read-only insert" ON public.beneficiaries AS RESTRICTIVE FOR INSERT TO authenticated WITH CHECK ((NOT is_admin_viewer()));

DROP POLICY IF EXISTS "DeepSight viewers read-only update" ON public.beneficiaries;
CREATE POLICY "DeepSight viewers read-only update" ON public.beneficiaries AS RESTRICTIVE FOR UPDATE TO authenticated USING ((NOT is_admin_viewer())) WITH CHECK ((NOT is_admin_viewer()));

DROP POLICY IF EXISTS beneficiaries_owner_all ON public.beneficiaries;
CREATE POLICY beneficiaries_owner_all ON public.beneficiaries AS PERMISSIVE FOR ALL TO public USING (((auth.uid() = uid) OR (jwt_role() = ANY (ARRAY['admin'::text, 'ophthalmologist'::text])))) WITH CHECK (((auth.uid() = uid) OR (jwt_role() = 'admin'::text)));

DROP POLICY IF EXISTS "Admins can read enquiries" ON public.enquiries;
CREATE POLICY "Admins can read enquiries" ON public.enquiries AS PERMISSIVE FOR SELECT TO authenticated USING ((EXISTS ( SELECT 1
   FROM profiles p
  WHERE ((p.id = auth.uid()) AND (p.role = 'admin'::text)))));

DROP POLICY IF EXISTS "Admins can update enquiries" ON public.enquiries;
CREATE POLICY "Admins can update enquiries" ON public.enquiries AS PERMISSIVE FOR UPDATE TO authenticated USING ((EXISTS ( SELECT 1
   FROM profiles p
  WHERE ((p.id = auth.uid()) AND (p.role = 'admin'::text))))) WITH CHECK ((EXISTS ( SELECT 1
   FROM profiles p
  WHERE ((p.id = auth.uid()) AND (p.role = 'admin'::text)))));

DROP POLICY IF EXISTS "DeepSight active accounts only" ON public.enquiries;
CREATE POLICY "DeepSight active accounts only" ON public.enquiries AS RESTRICTIVE FOR ALL TO authenticated USING (is_active_account()) WITH CHECK (is_active_account());

DROP POLICY IF EXISTS "DeepSight public enquiry insert" ON public.enquiries;
CREATE POLICY "DeepSight public enquiry insert" ON public.enquiries AS PERMISSIVE FOR INSERT TO anon, authenticated WITH CHECK (((COALESCE(status, 'new'::text) = 'new'::text) AND ((char_length(COALESCE(name, ''::text)) >= 2) AND (char_length(COALESCE(name, ''::text)) <= 200)) AND ((char_length(COALESCE(email, ''::text)) >= 3) AND (char_length(COALESCE(email, ''::text)) <= 320)) AND ((char_length(COALESCE(message, ''::text)) >= 1) AND (char_length(COALESCE(message, ''::text)) <= 5000))));

DROP POLICY IF EXISTS "DeepSight viewers read-only delete" ON public.enquiries;
CREATE POLICY "DeepSight viewers read-only delete" ON public.enquiries AS RESTRICTIVE FOR DELETE TO authenticated USING ((NOT is_admin_viewer()));

DROP POLICY IF EXISTS "DeepSight viewers read-only insert" ON public.enquiries;
CREATE POLICY "DeepSight viewers read-only insert" ON public.enquiries AS RESTRICTIVE FOR INSERT TO authenticated WITH CHECK ((NOT is_admin_viewer()));

DROP POLICY IF EXISTS "DeepSight viewers read-only update" ON public.enquiries;
CREATE POLICY "DeepSight viewers read-only update" ON public.enquiries AS RESTRICTIVE FOR UPDATE TO authenticated USING ((NOT is_admin_viewer())) WITH CHECK ((NOT is_admin_viewer()));

DROP POLICY IF EXISTS enquiries_select_admin ON public.enquiries;
CREATE POLICY enquiries_select_admin ON public.enquiries AS PERMISSIVE FOR SELECT TO public USING ((jwt_role() = 'admin'::text));

DROP POLICY IF EXISTS enquiries_update_admin ON public.enquiries;
CREATE POLICY enquiries_update_admin ON public.enquiries AS PERMISSIVE FOR UPDATE TO public USING ((jwt_role() = 'admin'::text));

DROP POLICY IF EXISTS "DeepSight active accounts only" ON public.eye_scans;
CREATE POLICY "DeepSight active accounts only" ON public.eye_scans AS RESTRICTIVE FOR ALL TO authenticated USING (is_active_account()) WITH CHECK (is_active_account());

DROP POLICY IF EXISTS "DeepSight patient scan visibility" ON public.eye_scans;
CREATE POLICY "DeepSight patient scan visibility" ON public.eye_scans AS RESTRICTIVE FOR SELECT TO authenticated USING (((current_app_role() <> 'patient'::text) OR ((auth.uid() = patient_id) AND (status IS DISTINCT FROM 'discarded'::text) AND (COALESCE((ai_analysis ->> 'discarded'::text), 'false'::text) <> 'true'::text) AND ((lower(COALESCE((ai_analysis ->> 'condition'::text), ''::text)) <> 'not_eye'::text) OR (COALESCE((ai_analysis ->> 'clinician_confirmed_eye'::text), 'false'::text) = 'true'::text) OR (NULLIF(TRIM(BOTH FROM diagnosis), ''::text) IS NOT NULL)))));

DROP POLICY IF EXISTS "DeepSight viewers read-only delete" ON public.eye_scans;
CREATE POLICY "DeepSight viewers read-only delete" ON public.eye_scans AS RESTRICTIVE FOR DELETE TO authenticated USING ((NOT is_admin_viewer()));

DROP POLICY IF EXISTS "DeepSight viewers read-only insert" ON public.eye_scans;
CREATE POLICY "DeepSight viewers read-only insert" ON public.eye_scans AS RESTRICTIVE FOR INSERT TO authenticated WITH CHECK ((NOT is_admin_viewer()));

DROP POLICY IF EXISTS "DeepSight viewers read-only update" ON public.eye_scans;
CREATE POLICY "DeepSight viewers read-only update" ON public.eye_scans AS RESTRICTIVE FOR UPDATE TO authenticated USING ((NOT is_admin_viewer())) WITH CHECK ((NOT is_admin_viewer()));

DROP POLICY IF EXISTS eye_scans_insert ON public.eye_scans;
CREATE POLICY eye_scans_insert ON public.eye_scans AS PERMISSIVE FOR INSERT TO public WITH CHECK ((jwt_role() = ANY (ARRAY['ophthalmologist'::text, 'admin'::text])));

DROP POLICY IF EXISTS eye_scans_select ON public.eye_scans;
CREATE POLICY eye_scans_select ON public.eye_scans AS PERMISSIVE FOR SELECT TO public USING (((auth.uid() = patient_id) OR (auth.uid() = ophthalmologist_id) OR (jwt_role() = 'admin'::text)));

DROP POLICY IF EXISTS eye_scans_update ON public.eye_scans;
CREATE POLICY eye_scans_update ON public.eye_scans AS PERMISSIVE FOR UPDATE TO public USING (((auth.uid() = ophthalmologist_id) OR (jwt_role() = 'admin'::text)));

DROP POLICY IF EXISTS "DeepSight active accounts only" ON public.feedback;
CREATE POLICY "DeepSight active accounts only" ON public.feedback AS RESTRICTIVE FOR ALL TO authenticated USING (is_active_account()) WITH CHECK (is_active_account());

DROP POLICY IF EXISTS "DeepSight viewers read-only delete" ON public.feedback;
CREATE POLICY "DeepSight viewers read-only delete" ON public.feedback AS RESTRICTIVE FOR DELETE TO authenticated USING ((NOT is_admin_viewer()));

DROP POLICY IF EXISTS "DeepSight viewers read-only insert" ON public.feedback;
CREATE POLICY "DeepSight viewers read-only insert" ON public.feedback AS RESTRICTIVE FOR INSERT TO authenticated WITH CHECK ((NOT is_admin_viewer()));

DROP POLICY IF EXISTS "DeepSight viewers read-only update" ON public.feedback;
CREATE POLICY "DeepSight viewers read-only update" ON public.feedback AS RESTRICTIVE FOR UPDATE TO authenticated USING ((NOT is_admin_viewer())) WITH CHECK ((NOT is_admin_viewer()));

DROP POLICY IF EXISTS feedback_insert ON public.feedback;
CREATE POLICY feedback_insert ON public.feedback AS PERMISSIVE FOR INSERT TO public WITH CHECK (((auth.uid() = patient_id) OR (patient_id IS NULL)));

DROP POLICY IF EXISTS feedback_select_admin ON public.feedback;
CREATE POLICY feedback_select_admin ON public.feedback AS PERMISSIVE FOR SELECT TO public USING (((jwt_role() = 'admin'::text) OR (auth.uid() = patient_id)));

DROP POLICY IF EXISTS feedback_update_admin ON public.feedback;
CREATE POLICY feedback_update_admin ON public.feedback AS PERMISSIVE FOR UPDATE TO public USING ((jwt_role() = 'admin'::text));

DROP POLICY IF EXISTS "DeepSight active accounts only" ON public.messages;
CREATE POLICY "DeepSight active accounts only" ON public.messages AS RESTRICTIVE FOR ALL TO authenticated USING (is_active_account()) WITH CHECK (is_active_account());

DROP POLICY IF EXISTS "DeepSight viewers read-only delete" ON public.messages;
CREATE POLICY "DeepSight viewers read-only delete" ON public.messages AS RESTRICTIVE FOR DELETE TO authenticated USING ((NOT is_admin_viewer()));

DROP POLICY IF EXISTS "DeepSight viewers read-only insert" ON public.messages;
CREATE POLICY "DeepSight viewers read-only insert" ON public.messages AS RESTRICTIVE FOR INSERT TO authenticated WITH CHECK ((NOT is_admin_viewer()));

DROP POLICY IF EXISTS "DeepSight viewers read-only update" ON public.messages;
CREATE POLICY "DeepSight viewers read-only update" ON public.messages AS RESTRICTIVE FOR UPDATE TO authenticated USING ((NOT is_admin_viewer())) WITH CHECK ((NOT is_admin_viewer()));

DROP POLICY IF EXISTS messages_insert_own ON public.messages;
CREATE POLICY messages_insert_own ON public.messages AS PERMISSIVE FOR INSERT TO authenticated WITH CHECK ((sender_id = auth.uid()));

DROP POLICY IF EXISTS messages_select_participants ON public.messages;
CREATE POLICY messages_select_participants ON public.messages AS PERMISSIVE FOR SELECT TO authenticated USING (((sender_id = auth.uid()) OR (receiver_id = auth.uid())));

DROP POLICY IF EXISTS messages_update_own ON public.messages;
CREATE POLICY messages_update_own ON public.messages AS PERMISSIVE FOR UPDATE TO authenticated USING (((sender_id = auth.uid()) OR (receiver_id = auth.uid()))) WITH CHECK (((sender_id = auth.uid()) OR (receiver_id = auth.uid())));

DROP POLICY IF EXISTS "DeepSight active accounts only" ON public.ophthalmologists;
CREATE POLICY "DeepSight active accounts only" ON public.ophthalmologists AS RESTRICTIVE FOR ALL TO authenticated USING (is_active_account()) WITH CHECK (is_active_account());

DROP POLICY IF EXISTS "DeepSight ophthalmologist role required for insert" ON public.ophthalmologists;
CREATE POLICY "DeepSight ophthalmologist role required for insert" ON public.ophthalmologists AS RESTRICTIVE FOR INSERT TO authenticated WITH CHECK (((current_app_role() = 'ophthalmologist'::text) AND (auth.uid() = id)));

DROP POLICY IF EXISTS "DeepSight viewers read-only delete" ON public.ophthalmologists;
CREATE POLICY "DeepSight viewers read-only delete" ON public.ophthalmologists AS RESTRICTIVE FOR DELETE TO authenticated USING ((NOT is_admin_viewer()));

DROP POLICY IF EXISTS "DeepSight viewers read-only insert" ON public.ophthalmologists;
CREATE POLICY "DeepSight viewers read-only insert" ON public.ophthalmologists AS RESTRICTIVE FOR INSERT TO authenticated WITH CHECK ((NOT is_admin_viewer()));

DROP POLICY IF EXISTS "DeepSight viewers read-only update" ON public.ophthalmologists;
CREATE POLICY "DeepSight viewers read-only update" ON public.ophthalmologists AS RESTRICTIVE FOR UPDATE TO authenticated USING ((NOT is_admin_viewer())) WITH CHECK ((NOT is_admin_viewer()));

DROP POLICY IF EXISTS "Users can insert own ophthalmologist row" ON public.ophthalmologists;
CREATE POLICY "Users can insert own ophthalmologist row" ON public.ophthalmologists AS PERMISSIVE FOR INSERT TO authenticated WITH CHECK ((auth.uid() = id));

DROP POLICY IF EXISTS "Users can select own ophthalmologist row" ON public.ophthalmologists;
CREATE POLICY "Users can select own ophthalmologist row" ON public.ophthalmologists AS PERMISSIVE FOR SELECT TO authenticated USING ((auth.uid() = id));

DROP POLICY IF EXISTS "Users can update own ophthalmologist row" ON public.ophthalmologists;
CREATE POLICY "Users can update own ophthalmologist row" ON public.ophthalmologists AS PERMISSIVE FOR UPDATE TO authenticated USING ((auth.uid() = id)) WITH CHECK ((auth.uid() = id));

DROP POLICY IF EXISTS ophthalmologists_insert_own ON public.ophthalmologists;
CREATE POLICY ophthalmologists_insert_own ON public.ophthalmologists AS PERMISSIVE FOR INSERT TO public WITH CHECK ((auth.uid() = id));

DROP POLICY IF EXISTS ophthalmologists_select_all ON public.ophthalmologists;
CREATE POLICY ophthalmologists_select_all ON public.ophthalmologists AS PERMISSIVE FOR SELECT TO public USING (true);

DROP POLICY IF EXISTS ophthalmologists_update ON public.ophthalmologists;
CREATE POLICY ophthalmologists_update ON public.ophthalmologists AS PERMISSIVE FOR UPDATE TO public USING (((auth.uid() = id) OR (jwt_role() = 'admin'::text)));

DROP POLICY IF EXISTS "DeepSight active accounts only" ON public.patients;
CREATE POLICY "DeepSight active accounts only" ON public.patients AS RESTRICTIVE FOR ALL TO authenticated USING (is_active_account()) WITH CHECK (is_active_account());

DROP POLICY IF EXISTS "DeepSight patient role required for insert" ON public.patients;
CREATE POLICY "DeepSight patient role required for insert" ON public.patients AS RESTRICTIVE FOR INSERT TO authenticated WITH CHECK (((current_app_role() = 'patient'::text) AND (auth.uid() = id)));

DROP POLICY IF EXISTS "DeepSight viewers read-only delete" ON public.patients;
CREATE POLICY "DeepSight viewers read-only delete" ON public.patients AS RESTRICTIVE FOR DELETE TO authenticated USING ((NOT is_admin_viewer()));

DROP POLICY IF EXISTS "DeepSight viewers read-only insert" ON public.patients;
CREATE POLICY "DeepSight viewers read-only insert" ON public.patients AS RESTRICTIVE FOR INSERT TO authenticated WITH CHECK ((NOT is_admin_viewer()));

DROP POLICY IF EXISTS "DeepSight viewers read-only update" ON public.patients;
CREATE POLICY "DeepSight viewers read-only update" ON public.patients AS RESTRICTIVE FOR UPDATE TO authenticated USING ((NOT is_admin_viewer())) WITH CHECK ((NOT is_admin_viewer()));

DROP POLICY IF EXISTS "Users can insert own patient row" ON public.patients;
CREATE POLICY "Users can insert own patient row" ON public.patients AS PERMISSIVE FOR INSERT TO authenticated WITH CHECK ((auth.uid() = id));

DROP POLICY IF EXISTS "Users can select own patient row" ON public.patients;
CREATE POLICY "Users can select own patient row" ON public.patients AS PERMISSIVE FOR SELECT TO authenticated USING ((auth.uid() = id));

DROP POLICY IF EXISTS "Users can update own patient row" ON public.patients;
CREATE POLICY "Users can update own patient row" ON public.patients AS PERMISSIVE FOR UPDATE TO authenticated USING ((auth.uid() = id)) WITH CHECK ((auth.uid() = id));

DROP POLICY IF EXISTS patients_insert_own ON public.patients;
CREATE POLICY patients_insert_own ON public.patients AS PERMISSIVE FOR INSERT TO public WITH CHECK ((auth.uid() = id));

DROP POLICY IF EXISTS patients_select ON public.patients;
CREATE POLICY patients_select ON public.patients AS PERMISSIVE FOR SELECT TO public USING (((auth.uid() = id) OR (jwt_role() = ANY (ARRAY['admin'::text, 'ophthalmologist'::text]))));

DROP POLICY IF EXISTS patients_update ON public.patients;
CREATE POLICY patients_update ON public.patients AS PERMISSIVE FOR UPDATE TO public USING (((auth.uid() = id) OR (jwt_role() = 'admin'::text)));

DROP POLICY IF EXISTS "Users can select own profile" ON public.profiles;
CREATE POLICY "Users can select own profile" ON public.profiles AS PERMISSIVE FOR SELECT TO authenticated USING ((auth.uid() = id));

DROP POLICY IF EXISTS "Users can update own profile" ON public.profiles;
CREATE POLICY "Users can update own profile" ON public.profiles AS PERMISSIVE FOR UPDATE TO authenticated USING ((auth.uid() = id)) WITH CHECK ((auth.uid() = id));

DROP POLICY IF EXISTS profiles_select_own_or_staff ON public.profiles;
CREATE POLICY profiles_select_own_or_staff ON public.profiles AS PERMISSIVE FOR SELECT TO public USING (((auth.uid() = id) OR (jwt_role() = ANY (ARRAY['admin'::text, 'ophthalmologist'::text]))));

DROP POLICY IF EXISTS profiles_update_own_or_admin ON public.profiles;
CREATE POLICY profiles_update_own_or_admin ON public.profiles AS PERMISSIVE FOR UPDATE TO public USING (((auth.uid() = id) OR (jwt_role() = 'admin'::text)));

DROP POLICY IF EXISTS "DeepSight active accounts only" ON public.recovery_logs;
CREATE POLICY "DeepSight active accounts only" ON public.recovery_logs AS RESTRICTIVE FOR ALL TO authenticated USING (is_active_account()) WITH CHECK (is_active_account());

DROP POLICY IF EXISTS "DeepSight doctors read recovery logs" ON public.recovery_logs;
CREATE POLICY "DeepSight doctors read recovery logs" ON public.recovery_logs AS PERMISSIVE FOR SELECT TO authenticated USING (((EXISTS ( SELECT 1
   FROM appointments a
  WHERE ((a.id = recovery_logs.appointment_id) AND (a.ophthalmologist_id = auth.uid())))) OR is_admin()));

DROP POLICY IF EXISTS "DeepSight viewers read-only delete" ON public.recovery_logs;
CREATE POLICY "DeepSight viewers read-only delete" ON public.recovery_logs AS RESTRICTIVE FOR DELETE TO authenticated USING ((NOT is_admin_viewer()));

DROP POLICY IF EXISTS "DeepSight viewers read-only insert" ON public.recovery_logs;
CREATE POLICY "DeepSight viewers read-only insert" ON public.recovery_logs AS RESTRICTIVE FOR INSERT TO authenticated WITH CHECK ((NOT is_admin_viewer()));

DROP POLICY IF EXISTS "DeepSight viewers read-only update" ON public.recovery_logs;
CREATE POLICY "DeepSight viewers read-only update" ON public.recovery_logs AS RESTRICTIVE FOR UPDATE TO authenticated USING ((NOT is_admin_viewer())) WITH CHECK ((NOT is_admin_viewer()));

DROP POLICY IF EXISTS recovery_logs_insert ON public.recovery_logs;
CREATE POLICY recovery_logs_insert ON public.recovery_logs AS PERMISSIVE FOR INSERT TO public WITH CHECK ((auth.uid() = patient_id));

DROP POLICY IF EXISTS recovery_logs_select ON public.recovery_logs;
CREATE POLICY recovery_logs_select ON public.recovery_logs AS PERMISSIVE FOR SELECT TO public USING (((auth.uid() = patient_id) OR (auth.uid() = ophthalmologist_id) OR (jwt_role() = 'admin'::text)));

DROP POLICY IF EXISTS "DeepSight active accounts only" ON public.reports;
CREATE POLICY "DeepSight active accounts only" ON public.reports AS RESTRICTIVE FOR ALL TO authenticated USING (is_active_account()) WITH CHECK (is_active_account());

DROP POLICY IF EXISTS "DeepSight viewers read-only delete" ON public.reports;
CREATE POLICY "DeepSight viewers read-only delete" ON public.reports AS RESTRICTIVE FOR DELETE TO authenticated USING ((NOT is_admin_viewer()));

DROP POLICY IF EXISTS "DeepSight viewers read-only insert" ON public.reports;
CREATE POLICY "DeepSight viewers read-only insert" ON public.reports AS RESTRICTIVE FOR INSERT TO authenticated WITH CHECK ((NOT is_admin_viewer()));

DROP POLICY IF EXISTS "DeepSight viewers read-only update" ON public.reports;
CREATE POLICY "DeepSight viewers read-only update" ON public.reports AS RESTRICTIVE FOR UPDATE TO authenticated USING ((NOT is_admin_viewer())) WITH CHECK ((NOT is_admin_viewer()));

DROP POLICY IF EXISTS reports_insert ON public.reports;
CREATE POLICY reports_insert ON public.reports AS PERMISSIVE FOR INSERT TO public WITH CHECK ((jwt_role() = ANY (ARRAY['ophthalmologist'::text, 'admin'::text])));

DROP POLICY IF EXISTS reports_select ON public.reports;
CREATE POLICY reports_select ON public.reports AS PERMISSIVE FOR SELECT TO public USING (((auth.uid() = patient_id) OR (auth.uid() = ophthalmologist_id) OR (jwt_role() = 'admin'::text)));

DROP POLICY IF EXISTS reports_update ON public.reports;
CREATE POLICY reports_update ON public.reports AS PERMISSIVE FOR UPDATE TO public USING (((auth.uid() = ophthalmologist_id) OR (jwt_role() = 'admin'::text)));

DROP POLICY IF EXISTS "DeepSight active accounts only" ON public.typing_status;
CREATE POLICY "DeepSight active accounts only" ON public.typing_status AS RESTRICTIVE FOR ALL TO authenticated USING (is_active_account()) WITH CHECK (is_active_account());

DROP POLICY IF EXISTS "DeepSight eye scans doctor delete own" ON storage.objects;
CREATE POLICY "DeepSight eye scans doctor delete own" ON storage.objects AS PERMISSIVE FOR DELETE TO authenticated USING (((bucket_id = 'eye-scans'::text) AND (owner = auth.uid()) AND (current_app_role() = 'ophthalmologist'::text) AND is_active_account() AND (NOT (EXISTS ( SELECT 1
   FROM eye_scans s
  WHERE ((s.image_path = objects.name) AND ((NULLIF(TRIM(BOTH FROM s.diagnosis), ''::text) IS NOT NULL) OR (s.status = 'reviewed'::text))))))));

DROP POLICY IF EXISTS "DeepSight eye scans doctor upload" ON storage.objects;
CREATE POLICY "DeepSight eye scans doctor upload" ON storage.objects AS PERMISSIVE FOR INSERT TO authenticated WITH CHECK (((bucket_id = 'eye-scans'::text) AND (current_app_role() = 'ophthalmologist'::text) AND is_active_account() AND (array_length(storage.foldername(name), 1) = 2) AND ((storage.foldername(name))[1] = 'eye_scans'::text) AND (EXISTS ( SELECT 1
   FROM appointments a
  WHERE ((a.ophthalmologist_id = auth.uid()) AND ((COALESCE(a.patient_id, a.uid))::text = (storage.foldername(objects.name))[2]) AND (a.status = ANY (ARRAY['confirmed'::text, 'completed'::text])))))));

DROP POLICY IF EXISTS "DeepSight eye scans patient read own" ON storage.objects;
CREATE POLICY "DeepSight eye scans patient read own" ON storage.objects AS PERMISSIVE FOR SELECT TO authenticated USING (((bucket_id = 'eye-scans'::text) AND (current_app_role() = 'patient'::text) AND is_active_account() AND (EXISTS ( SELECT 1
   FROM eye_scans s
  WHERE ((s.image_path = objects.name) AND (s.patient_id = auth.uid()) AND (s.status IS DISTINCT FROM 'discarded'::text) AND (COALESCE((s.ai_analysis ->> 'discarded'::text), 'false'::text) <> 'true'::text) AND ((lower(COALESCE((s.ai_analysis ->> 'condition'::text), ''::text)) <> 'not_eye'::text) OR ((s.ai_analysis ->> 'clinician_confirmed_eye'::text) = 'true'::text) OR (NULLIF(TRIM(BOTH FROM s.diagnosis), ''::text) IS NOT NULL)))))));

DROP POLICY IF EXISTS "DeepSight eye scans staff read" ON storage.objects;
CREATE POLICY "DeepSight eye scans staff read" ON storage.objects AS PERMISSIVE FOR SELECT TO authenticated USING (((bucket_id = 'eye-scans'::text) AND is_active_account() AND (((current_app_role() = 'admin'::text) AND (EXISTS ( SELECT 1
   FROM eye_scans s
  WHERE (s.image_path = objects.name)))) OR ((current_app_role() = 'ophthalmologist'::text) AND (owner = auth.uid())))));

REVOKE ALL ON FUNCTION admin_update_user_access(uuid,text,text,text) FROM PUBLIC, anon, authenticated;
GRANT EXECUTE ON FUNCTION admin_update_user_access(uuid,text,text,text) TO authenticated;

REVOKE ALL ON FUNCTION appointment_slot_hhmm(text) FROM PUBLIC, anon, authenticated;
GRANT EXECUTE ON FUNCTION appointment_slot_hhmm(text) TO anon;
GRANT EXECUTE ON FUNCTION appointment_slot_hhmm(text) TO authenticated;

REVOKE ALL ON FUNCTION current_app_role() FROM PUBLIC, anon, authenticated;
GRANT EXECUTE ON FUNCTION current_app_role() TO anon;
GRANT EXECUTE ON FUNCTION current_app_role() TO authenticated;

REVOKE ALL ON FUNCTION enforce_single_super_admin() FROM PUBLIC, anon, authenticated;

REVOKE ALL ON FUNCTION get_bookable_ophthalmologist_ids() FROM PUBLIC, anon, authenticated;
GRANT EXECUTE ON FUNCTION get_bookable_ophthalmologist_ids() TO authenticated;

REVOKE ALL ON FUNCTION get_booked_appointment_times(uuid,date) FROM PUBLIC, anon, authenticated;
GRANT EXECUTE ON FUNCTION get_booked_appointment_times(uuid,date) TO authenticated;

REVOKE ALL ON FUNCTION guard_appointment_changes() FROM PUBLIC, anon, authenticated;

REVOKE ALL ON FUNCTION guard_appointment_ownership() FROM PUBLIC, anon, authenticated;

REVOKE ALL ON FUNCTION guard_bookable_doctor() FROM PUBLIC, anon, authenticated;

REVOKE ALL ON FUNCTION guard_eye_scan_ownership() FROM PUBLIC, anon, authenticated;

REVOKE ALL ON FUNCTION guard_message_changes() FROM PUBLIC, anon, authenticated;

REVOKE ALL ON FUNCTION guard_patient_reschedule() FROM PUBLIC, anon, authenticated;

REVOKE ALL ON FUNCTION guard_profile_columns() FROM PUBLIC, anon, authenticated;

REVOKE ALL ON FUNCTION guard_registration_number() FROM PUBLIC, anon, authenticated;

REVOKE ALL ON FUNCTION guard_report_ownership() FROM PUBLIC, anon, authenticated;

REVOKE ALL ON FUNCTION handle_new_user() FROM PUBLIC, anon, authenticated;

REVOKE ALL ON FUNCTION is_active_account() FROM PUBLIC, anon, authenticated;
GRANT EXECUTE ON FUNCTION is_active_account() TO anon;
GRANT EXECUTE ON FUNCTION is_active_account() TO authenticated;

REVOKE ALL ON FUNCTION is_admin() FROM PUBLIC, anon, authenticated;
GRANT EXECUTE ON FUNCTION is_admin() TO anon;
GRANT EXECUTE ON FUNCTION is_admin() TO authenticated;

REVOKE ALL ON FUNCTION is_admin_viewer() FROM PUBLIC, anon, authenticated;
GRANT EXECUTE ON FUNCTION is_admin_viewer() TO anon;
GRANT EXECUTE ON FUNCTION is_admin_viewer() TO authenticated;

REVOKE ALL ON FUNCTION is_staff_identifier_taken(text,text) FROM PUBLIC, anon, authenticated;
GRANT EXECUTE ON FUNCTION is_staff_identifier_taken(text,text) TO anon;
GRANT EXECUTE ON FUNCTION is_staff_identifier_taken(text,text) TO authenticated;

REVOKE ALL ON FUNCTION is_super_admin() FROM PUBLIC, anon, authenticated;
GRANT EXECUTE ON FUNCTION is_super_admin() TO anon;
GRANT EXECUTE ON FUNCTION is_super_admin() TO authenticated;

REVOKE ALL ON FUNCTION jwt_role() FROM PUBLIC, anon, authenticated;
GRANT EXECUTE ON FUNCTION jwt_role() TO anon;
GRANT EXECUTE ON FUNCTION jwt_role() TO authenticated;

REVOKE ALL ON FUNCTION normalize_identifier(text) FROM PUBLIC, anon, authenticated;
GRANT EXECUTE ON FUNCTION normalize_identifier(text) TO anon;
GRANT EXECUTE ON FUNCTION normalize_identifier(text) TO authenticated;

REVOKE ALL ON FUNCTION purge_stale_unverified_signups() FROM PUBLIC, anon, authenticated;

REVOKE ALL ON FUNCTION release_unverified_signup(text) FROM PUBLIC, anon, authenticated;

REVOKE ALL ON FUNCTION sync_appointment_slots() FROM PUBLIC, anon, authenticated;

REVOKE ALL ON FUNCTION sync_auth_ban() FROM PUBLIC, anon, authenticated;

REVOKE ALL ON FUNCTION validate_signup_metadata() FROM PUBLIC, anon, authenticated;

REVOKE ALL ON FUNCTION verify_registration_code(text,text) FROM PUBLIC, anon, authenticated;
GRANT EXECUTE ON FUNCTION verify_registration_code(text,text) TO anon;
GRANT EXECUTE ON FUNCTION verify_registration_code(text,text) TO authenticated;

REVOKE ALL ON TABLE public.announcements FROM PUBLIC, anon, authenticated;
REVOKE ALL ON TABLE public.appointments FROM PUBLIC, anon, authenticated;
REVOKE ALL ON TABLE public.beneficiaries FROM PUBLIC, anon, authenticated;
REVOKE ALL ON TABLE public.enquiries FROM PUBLIC, anon, authenticated;
REVOKE ALL ON TABLE public.eye_scans FROM PUBLIC, anon, authenticated;
REVOKE ALL ON TABLE public.feedback FROM PUBLIC, anon, authenticated;
REVOKE ALL ON TABLE public.messages FROM PUBLIC, anon, authenticated;
REVOKE ALL ON TABLE public.ophthalmologists FROM PUBLIC, anon, authenticated;
REVOKE ALL ON TABLE public.patients FROM PUBLIC, anon, authenticated;
REVOKE ALL ON TABLE public.profiles FROM PUBLIC, anon, authenticated;
REVOKE ALL ON TABLE public.recovery_logs FROM PUBLIC, anon, authenticated;
REVOKE ALL ON TABLE public.reports FROM PUBLIC, anon, authenticated;
REVOKE ALL ON TABLE public.typing_status FROM PUBLIC, anon, authenticated;

GRANT DELETE ON TABLE public.announcements TO anon;
GRANT INSERT ON TABLE public.announcements TO anon;
GRANT SELECT ON TABLE public.announcements TO anon;
GRANT UPDATE ON TABLE public.announcements TO anon;
GRANT DELETE ON TABLE public.announcements TO authenticated;
GRANT INSERT ON TABLE public.announcements TO authenticated;
GRANT SELECT ON TABLE public.announcements TO authenticated;
GRANT UPDATE ON TABLE public.announcements TO authenticated;
GRANT DELETE ON TABLE public.appointments TO anon;
GRANT INSERT ON TABLE public.appointments TO anon;
GRANT SELECT ON TABLE public.appointments TO anon;
GRANT UPDATE ON TABLE public.appointments TO anon;
GRANT DELETE ON TABLE public.appointments TO authenticated;
GRANT INSERT ON TABLE public.appointments TO authenticated;
GRANT SELECT ON TABLE public.appointments TO authenticated;
GRANT UPDATE ON TABLE public.appointments TO authenticated;
GRANT DELETE ON TABLE public.beneficiaries TO anon;
GRANT INSERT ON TABLE public.beneficiaries TO anon;
GRANT SELECT ON TABLE public.beneficiaries TO anon;
GRANT UPDATE ON TABLE public.beneficiaries TO anon;
GRANT DELETE ON TABLE public.beneficiaries TO authenticated;
GRANT INSERT ON TABLE public.beneficiaries TO authenticated;
GRANT SELECT ON TABLE public.beneficiaries TO authenticated;
GRANT UPDATE ON TABLE public.beneficiaries TO authenticated;
GRANT DELETE ON TABLE public.enquiries TO anon;
GRANT INSERT ON TABLE public.enquiries TO anon;
GRANT SELECT ON TABLE public.enquiries TO anon;
GRANT UPDATE ON TABLE public.enquiries TO anon;
GRANT DELETE ON TABLE public.enquiries TO authenticated;
GRANT INSERT ON TABLE public.enquiries TO authenticated;
GRANT SELECT ON TABLE public.enquiries TO authenticated;
GRANT UPDATE ON TABLE public.enquiries TO authenticated;
GRANT DELETE ON TABLE public.eye_scans TO anon;
GRANT INSERT ON TABLE public.eye_scans TO anon;
GRANT SELECT ON TABLE public.eye_scans TO anon;
GRANT UPDATE ON TABLE public.eye_scans TO anon;
GRANT DELETE ON TABLE public.eye_scans TO authenticated;
GRANT INSERT ON TABLE public.eye_scans TO authenticated;
GRANT SELECT ON TABLE public.eye_scans TO authenticated;
GRANT UPDATE ON TABLE public.eye_scans TO authenticated;
GRANT DELETE ON TABLE public.feedback TO anon;
GRANT INSERT ON TABLE public.feedback TO anon;
GRANT SELECT ON TABLE public.feedback TO anon;
GRANT UPDATE ON TABLE public.feedback TO anon;
GRANT DELETE ON TABLE public.feedback TO authenticated;
GRANT INSERT ON TABLE public.feedback TO authenticated;
GRANT SELECT ON TABLE public.feedback TO authenticated;
GRANT UPDATE ON TABLE public.feedback TO authenticated;
GRANT INSERT ON TABLE public.messages TO anon;
GRANT SELECT ON TABLE public.messages TO anon;
GRANT UPDATE ON TABLE public.messages TO anon;
GRANT INSERT ON TABLE public.messages TO authenticated;
GRANT SELECT ON TABLE public.messages TO authenticated;
GRANT UPDATE ON TABLE public.messages TO authenticated;
GRANT DELETE ON TABLE public.ophthalmologists TO anon;
GRANT INSERT ON TABLE public.ophthalmologists TO anon;
GRANT UPDATE ON TABLE public.ophthalmologists TO anon;
GRANT DELETE ON TABLE public.ophthalmologists TO authenticated;
GRANT INSERT ON TABLE public.ophthalmologists TO authenticated;
GRANT SELECT ON TABLE public.ophthalmologists TO authenticated;
GRANT UPDATE ON TABLE public.ophthalmologists TO authenticated;
GRANT DELETE ON TABLE public.patients TO anon;
GRANT INSERT ON TABLE public.patients TO anon;
GRANT SELECT ON TABLE public.patients TO anon;
GRANT UPDATE ON TABLE public.patients TO anon;
GRANT DELETE ON TABLE public.patients TO authenticated;
GRANT INSERT ON TABLE public.patients TO authenticated;
GRANT SELECT ON TABLE public.patients TO authenticated;
GRANT UPDATE ON TABLE public.patients TO authenticated;
GRANT DELETE ON TABLE public.profiles TO anon;
GRANT SELECT ON TABLE public.profiles TO anon;
GRANT UPDATE ON TABLE public.profiles TO anon;
GRANT DELETE ON TABLE public.profiles TO authenticated;
GRANT SELECT ON TABLE public.profiles TO authenticated;
GRANT UPDATE ON TABLE public.profiles TO authenticated;
GRANT DELETE ON TABLE public.recovery_logs TO anon;
GRANT INSERT ON TABLE public.recovery_logs TO anon;
GRANT SELECT ON TABLE public.recovery_logs TO anon;
GRANT UPDATE ON TABLE public.recovery_logs TO anon;
GRANT DELETE ON TABLE public.recovery_logs TO authenticated;
GRANT INSERT ON TABLE public.recovery_logs TO authenticated;
GRANT SELECT ON TABLE public.recovery_logs TO authenticated;
GRANT UPDATE ON TABLE public.recovery_logs TO authenticated;
GRANT DELETE ON TABLE public.reports TO anon;
GRANT INSERT ON TABLE public.reports TO anon;
GRANT SELECT ON TABLE public.reports TO anon;
GRANT UPDATE ON TABLE public.reports TO anon;
GRANT DELETE ON TABLE public.reports TO authenticated;
GRANT INSERT ON TABLE public.reports TO authenticated;
GRANT SELECT ON TABLE public.reports TO authenticated;
GRANT UPDATE ON TABLE public.reports TO authenticated;


ALTER TABLE public.eye_scans
DROP CONSTRAINT IF EXISTS eye_scans_status_check;

ALTER TABLE public.eye_scans
ADD CONSTRAINT eye_scans_status_check
CHECK (status IN (
    'pending', 'analyzed', 'reviewed', 'discarded'
));

UPDATE public.eye_scans
SET status = 'discarded'
WHERE ai_analysis->>'discarded' = 'true'
AND nullif(trim(diagnosis), '') IS NULL
AND status IS DISTINCT FROM 'discarded';

UPDATE storage.buckets
SET public = false,
    file_size_limit = 10485760,
    allowed_mime_types = ARRAY[
        'image/jpeg', 'image/jpg', 'image/png'
    ]
WHERE id = 'eye-scans';

COMMIT;
