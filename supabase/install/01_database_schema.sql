-- DeepSight: fresh Supabase installation only.
BEGIN;
--
-- PostgreSQL database dump
--


-- Dumped from database version 17.6
-- Dumped by pg_dump version 17.12

SET statement_timeout = 0;
SET lock_timeout = 0;
SET idle_in_transaction_session_timeout = 0;
SET transaction_timeout = 0;
SET client_encoding = 'UTF8';
SET standard_conforming_strings = on;
SELECT pg_catalog.set_config('search_path', '', false);
SET check_function_bodies = false;
SET xmloption = content;
SET client_min_messages = warning;
SET row_security = off;

--
-- Name: private; Type: SCHEMA; Schema: -; Owner: -
--

CREATE SCHEMA IF NOT EXISTS private;


--
-- Name: public; Type: SCHEMA; Schema: -; Owner: -
--

CREATE SCHEMA IF NOT EXISTS public;


--
-- Name: SCHEMA public; Type: COMMENT; Schema: -; Owner: -
--

COMMENT ON SCHEMA public IS 'standard public schema';


--
-- Name: admin_update_user_access(uuid, text, text, text); Type: FUNCTION; Schema: public; Owner: -
--

CREATE FUNCTION public.admin_update_user_access(p_user_id uuid, p_status text DEFAULT NULL::text, p_approval_status text DEFAULT NULL::text, p_admin_role text DEFAULT NULL::text) RETURNS void
    LANGUAGE plpgsql SECURITY DEFINER
    SET search_path TO 'public'
    AS $$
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
$$;


--
-- Name: appointment_slot_hhmm(text); Type: FUNCTION; Schema: public; Owner: -
--

CREATE FUNCTION public.appointment_slot_hhmm(raw text) RETURNS text
    LANGUAGE plpgsql IMMUTABLE
    AS $$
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


--
-- Name: current_app_role(); Type: FUNCTION; Schema: public; Owner: -
--

CREATE FUNCTION public.current_app_role() RETURNS text
    LANGUAGE sql STABLE SECURITY DEFINER
    SET search_path TO ''
    AS $$
    SELECT lower(p.role)
    FROM public.profiles p
    WHERE p.id = auth.uid()
      AND public.is_active_account();
$$;


--
-- Name: enforce_single_super_admin(); Type: FUNCTION; Schema: public; Owner: -
--

CREATE FUNCTION public.enforce_single_super_admin() RETURNS trigger
    LANGUAGE plpgsql SECURITY DEFINER
    SET search_path TO 'public'
    AS $$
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
$$;


--
-- Name: get_bookable_ophthalmologist_ids(); Type: FUNCTION; Schema: public; Owner: -
--

CREATE FUNCTION public.get_bookable_ophthalmologist_ids() RETURNS TABLE(id uuid)
    LANGUAGE sql STABLE SECURITY DEFINER
    SET search_path TO ''
    AS $$
    SELECT o.id
    FROM public.ophthalmologists o
    JOIN public.profiles p ON p.id = o.id
    JOIN auth.users u ON u.id = p.id
    WHERE p.role = 'ophthalmologist'
      AND p.approval_status = 'approved'
      AND p.status = 'active'
      AND u.email_confirmed_at IS NOT NULL
      AND public.is_active_account();
$$;


--
-- Name: get_booked_appointment_times(uuid, date); Type: FUNCTION; Schema: public; Owner: -
--

CREATE FUNCTION public.get_booked_appointment_times(p_ophthalmologist_id uuid, p_day date) RETURNS TABLE(slot_time text)
    LANGUAGE sql STABLE SECURITY DEFINER
    SET search_path TO ''
    AS $$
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
$$;


--
-- Name: guard_appointment_changes(); Type: FUNCTION; Schema: public; Owner: -
--

CREATE FUNCTION public.guard_appointment_changes() RETURNS trigger
    LANGUAGE plpgsql SECURITY DEFINER
    SET search_path TO 'public'
    AS $$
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
$$;


--
-- Name: guard_appointment_ownership(); Type: FUNCTION; Schema: public; Owner: -
--

CREATE FUNCTION public.guard_appointment_ownership() RETURNS trigger
    LANGUAGE plpgsql SECURITY DEFINER
    SET search_path TO ''
    AS $$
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
$$;


--
-- Name: guard_bookable_doctor(); Type: FUNCTION; Schema: public; Owner: -
--

CREATE FUNCTION public.guard_bookable_doctor() RETURNS trigger
    LANGUAGE plpgsql SECURITY DEFINER
    SET search_path TO ''
    AS $$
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
$$;


--
-- Name: guard_eye_scan_ownership(); Type: FUNCTION; Schema: public; Owner: -
--

CREATE FUNCTION public.guard_eye_scan_ownership() RETURNS trigger
    LANGUAGE plpgsql SECURITY DEFINER
    SET search_path TO ''
    AS $$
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
$$;


--
-- Name: guard_message_changes(); Type: FUNCTION; Schema: public; Owner: -
--

CREATE FUNCTION public.guard_message_changes() RETURNS trigger
    LANGUAGE plpgsql SECURITY DEFINER
    SET search_path TO 'public'
    AS $$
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
$$;


--
-- Name: guard_patient_reschedule(); Type: FUNCTION; Schema: public; Owner: -
--

CREATE FUNCTION public.guard_patient_reschedule() RETURNS trigger
    LANGUAGE plpgsql SECURITY DEFINER
    SET search_path TO ''
    AS $$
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
$$;


--
-- Name: guard_profile_columns(); Type: FUNCTION; Schema: public; Owner: -
--

CREATE FUNCTION public.guard_profile_columns() RETURNS trigger
    LANGUAGE plpgsql SECURITY DEFINER
    SET search_path TO 'public'
    AS $$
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
$$;


--
-- Name: guard_registration_number(); Type: FUNCTION; Schema: public; Owner: -
--

CREATE FUNCTION public.guard_registration_number() RETURNS trigger
    LANGUAGE plpgsql SECURITY DEFINER
    SET search_path TO 'public'
    AS $$
begin
  if auth.uid() is null or public.is_super_admin() then
    return new;
  end if;
  if new.registration_number is distinct from old.registration_number then
    raise exception 'Your registration number can only be changed by a DeepSight administrator.';
  end if;
  return new;
end;
$$;


--
-- Name: guard_report_ownership(); Type: FUNCTION; Schema: public; Owner: -
--

CREATE FUNCTION public.guard_report_ownership() RETURNS trigger
    LANGUAGE plpgsql SECURITY DEFINER
    SET search_path TO ''
    AS $$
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
$$;


--
-- Name: handle_new_user(); Type: FUNCTION; Schema: public; Owner: -
--

CREATE FUNCTION public.handle_new_user() RETURNS trigger
    LANGUAGE plpgsql SECURITY DEFINER
    SET search_path TO 'public'
    AS $$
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
$$;


--
-- Name: is_active_account(); Type: FUNCTION; Schema: public; Owner: -
--

CREATE FUNCTION public.is_active_account() RETURNS boolean
    LANGUAGE sql STABLE SECURITY DEFINER
    SET search_path TO ''
    AS $$
    SELECT EXISTS (
        SELECT 1
        FROM public.profiles p
        JOIN auth.users u ON u.id = p.id
        WHERE p.id = auth.uid()
          AND p.status = 'active'
          AND p.approval_status = 'approved'
          AND u.email_confirmed_at IS NOT NULL
    );
$$;


--
-- Name: is_admin(); Type: FUNCTION; Schema: public; Owner: -
--

CREATE FUNCTION public.is_admin() RETURNS boolean
    LANGUAGE sql STABLE SECURITY DEFINER
    SET search_path TO ''
    AS $$
    SELECT public.is_active_account()
        AND EXISTS (
            SELECT 1 FROM public.profiles
            WHERE id = auth.uid()
            AND role = 'admin'
        );
$$;


--
-- Name: is_admin_viewer(); Type: FUNCTION; Schema: public; Owner: -
--

CREATE FUNCTION public.is_admin_viewer() RETURNS boolean
    LANGUAGE sql STABLE SECURITY DEFINER
    SET search_path TO 'public'
    AS $$
  select exists (
    select 1 from public.profiles
    where id = auth.uid()
      and role = 'admin'
      and coalesce(admin_role, 'viewer') <> 'super_admin'
  );
$$;


--
-- Name: is_staff_identifier_taken(text, text); Type: FUNCTION; Schema: public; Owner: -
--

CREATE FUNCTION public.is_staff_identifier_taken(p_role text, p_value text) RETURNS boolean
    LANGUAGE sql STABLE SECURITY DEFINER
    SET search_path TO 'public'
    AS $$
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
$$;


--
-- Name: is_super_admin(); Type: FUNCTION; Schema: public; Owner: -
--

CREATE FUNCTION public.is_super_admin() RETURNS boolean
    LANGUAGE sql STABLE SECURITY DEFINER
    SET search_path TO ''
    AS $$
    SELECT public.is_admin()
        AND EXISTS (
            SELECT 1 FROM public.profiles
            WHERE id = auth.uid()
            AND admin_role = 'super_admin'
        );
$$;


--
-- Name: jwt_role(); Type: FUNCTION; Schema: public; Owner: -
--

CREATE FUNCTION public.jwt_role() RETURNS text
    LANGUAGE sql STABLE SECURITY DEFINER
    SET search_path TO ''
    AS $$
    SELECT COALESCE(public.current_app_role(), '');
$$;


--
-- Name: normalize_identifier(text); Type: FUNCTION; Schema: public; Owner: -
--

CREATE FUNCTION public.normalize_identifier(p_value text) RETURNS text
    LANGUAGE sql IMMUTABLE
    AS $$
  select nullif(upper(regexp_replace(coalesce(p_value, ''), '[^A-Za-z0-9]', '', 'g')), '');
$$;


--
-- Name: purge_stale_unverified_signups(); Type: FUNCTION; Schema: public; Owner: -
--

CREATE FUNCTION public.purge_stale_unverified_signups() RETURNS integer
    LANGUAGE plpgsql SECURITY DEFINER
    SET search_path TO 'public', 'auth'
    AS $$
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
$$;


--
-- Name: purge_unverified_user(uuid); Type: FUNCTION; Schema: public; Owner: -
--

CREATE FUNCTION public.purge_unverified_user(p_user_id uuid) RETURNS void
    LANGUAGE plpgsql SECURITY DEFINER
    SET search_path TO 'public', 'auth'
    AS $_$
declare
  t text;
begin
  if not exists (select 1 from auth.users where id = p_user_id and email_confirmed_at is null) then
    return;
  end if;

  -- Rows left by sign-ups made before this change (new sign-ups have none).
  foreach t in array array['beneficiaries', 'patients', 'ophthalmologists'] loop
    if to_regclass('public.' || t) is not null then
      if t = 'beneficiaries' then
        if exists (
          select 1 from information_schema.columns
          where table_schema = 'public' and table_name = 'beneficiaries' and column_name = 'patient_id'
        ) then
          execute 'delete from public.beneficiaries where patient_id = $1' using p_user_id;
        end if;
      else
        execute format('delete from public.%I where id = $1', t) using p_user_id;
      end if;
    end if;
  end loop;
  delete from public.profiles where id = p_user_id;

  delete from auth.users where id = p_user_id and email_confirmed_at is null;
end;
$_$;


--
-- Name: release_unverified_signup(text); Type: FUNCTION; Schema: public; Owner: -
--

CREATE FUNCTION public.release_unverified_signup(p_email text) RETURNS void
    LANGUAGE plpgsql SECURITY DEFINER
    SET search_path TO 'public', 'auth'
    AS $$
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
$$;


--
-- Name: sync_appointment_slots(); Type: FUNCTION; Schema: public; Owner: -
--

CREATE FUNCTION public.sync_appointment_slots() RETURNS trigger
    LANGUAGE plpgsql SECURITY DEFINER
    SET search_path TO ''
    AS $_$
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
$_$;


--
-- Name: sync_auth_ban(); Type: FUNCTION; Schema: public; Owner: -
--

CREATE FUNCTION public.sync_auth_ban() RETURNS trigger
    LANGUAGE plpgsql SECURITY DEFINER
    SET search_path TO 'public', 'auth'
    AS $$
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
$$;


--
-- Name: validate_signup_metadata(); Type: FUNCTION; Schema: public; Owner: -
--

CREATE FUNCTION public.validate_signup_metadata() RETURNS trigger
    LANGUAGE plpgsql SECURITY DEFINER
    SET search_path TO 'public', 'private'
    AS $$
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
$$;


--
-- Name: verify_registration_code(text, text); Type: FUNCTION; Schema: public; Owner: -
--

CREATE FUNCTION public.verify_registration_code(p_role text, p_code text) RETURNS boolean
    LANGUAGE sql STABLE SECURITY DEFINER
    SET search_path TO 'public', 'private'
    AS $$
  select exists (
    select 1
    from private.app_settings
    where key = lower(coalesce(p_role, '')) || '_registration_code'
      and value = trim(coalesce(p_code, ''))
      and lower(coalesce(p_role, '')) in ('ophthalmologist', 'admin')
  );
$$;


SET default_tablespace = '';

SET default_table_access_method = heap;

--
-- Name: app_settings; Type: TABLE; Schema: private; Owner: -
--

CREATE TABLE private.app_settings (
    key text NOT NULL,
    value text NOT NULL
);


--
-- Name: appointment_slot_reservations; Type: TABLE; Schema: private; Owner: -
--

CREATE TABLE private.appointment_slot_reservations (
    ophthalmologist_id uuid NOT NULL,
    slot_at timestamp with time zone NOT NULL,
    appointment_id uuid NOT NULL
);


--
-- Name: announcements; Type: TABLE; Schema: public; Owner: -
--

CREATE TABLE public.announcements (
    id uuid DEFAULT gen_random_uuid() NOT NULL,
    title text NOT NULL,
    content text NOT NULL,
    important boolean DEFAULT false,
    created_by uuid,
    expiry_date date,
    expiry_time time without time zone,
    expiry_timestamp timestamp with time zone,
    created_at timestamp with time zone DEFAULT now(),
    updated_at timestamp with time zone DEFAULT now()
);


--
-- Name: appointments; Type: TABLE; Schema: public; Owner: -
--

CREATE TABLE public.appointments (
    id uuid DEFAULT gen_random_uuid() NOT NULL,
    patient_id uuid,
    uid uuid,
    beneficiary_id uuid,
    ophthalmologist_id uuid,
    scheduled_date timestamp with time zone NOT NULL,
    "time" text,
    end_time text,
    actual_duration integer,
    reason text,
    notes text,
    status text DEFAULT 'pending'::text,
    cancelled_at timestamp with time zone,
    cancelled_by uuid,
    cancelled_by_role text,
    cancellation_reason text,
    cancellation_note text,
    completed_at timestamp with time zone,
    confirmed_at timestamp with time zone,
    confirmed_by uuid,
    proposed_new_time timestamp with time zone,
    proposed_end_time text,
    proposed_duration integer,
    reschedule_requested_at timestamp with time zone,
    reschedule_reason text,
    reschedule_approved_at timestamp with time zone,
    reschedule_approved_by uuid,
    reschedule_declined_at timestamp with time zone,
    reschedule_declined_by uuid,
    reschedule_decline_reason text,
    requires_patient_approval boolean DEFAULT false,
    created_at timestamp with time zone DEFAULT now(),
    updated_at timestamp with time zone DEFAULT now(),
    CONSTRAINT appointments_status_check CHECK ((status = ANY (ARRAY['pending'::text, 'confirmed'::text, 'pending_approval'::text, 'completed'::text, 'cancelled'::text])))
);


--
-- Name: beneficiaries; Type: TABLE; Schema: public; Owner: -
--

CREATE TABLE public.beneficiaries (
    id uuid DEFAULT gen_random_uuid() NOT NULL,
    uid uuid,
    full_name text NOT NULL,
    surname text NOT NULL,
    date_of_birth date,
    relation text,
    gender text DEFAULT ''::text,
    address text DEFAULT ''::text,
    medical_history text DEFAULT ''::text,
    allergies text DEFAULT ''::text,
    current_medications text DEFAULT ''::text,
    insurance_provider text DEFAULT ''::text,
    insurance_number text DEFAULT ''::text,
    created_at timestamp with time zone DEFAULT now(),
    updated_at timestamp with time zone DEFAULT now(),
    contact_number text DEFAULT ''::text,
    is_active boolean DEFAULT true NOT NULL
);


--
-- Name: enquiries; Type: TABLE; Schema: public; Owner: -
--

CREATE TABLE public.enquiries (
    id uuid DEFAULT gen_random_uuid() NOT NULL,
    name text NOT NULL,
    email text NOT NULL,
    message text NOT NULL,
    status text DEFAULT 'new'::text,
    read boolean DEFAULT false,
    read_at timestamp with time zone,
    created_at timestamp with time zone DEFAULT now(),
    updated_at timestamp with time zone DEFAULT now(),
    subject text,
    CONSTRAINT enquiries_status_check CHECK (((status IS NULL) OR (status = ANY (ARRAY['new'::text, 'pending'::text, 'read'::text, 'seen'::text, 'resolved'::text, 'closed'::text, 'completed'::text]))))
);


--
-- Name: eye_scans; Type: TABLE; Schema: public; Owner: -
--

CREATE TABLE public.eye_scans (
    id uuid DEFAULT gen_random_uuid() NOT NULL,
    patient_id uuid,
    patient_name text,
    patient_email text,
    ophthalmologist_id uuid,
    ophthalmologist_name text,
    scan_date date,
    scan_type text,
    notes text,
    image_url text,
    image_path text,
    status text DEFAULT 'pending'::text,
    ai_analysis jsonb,
    diagnosis text,
    diagnosed_at timestamp with time zone,
    created_at timestamp with time zone DEFAULT now(),
    updated_at timestamp with time zone DEFAULT now(),
    appointment_id uuid,
    beneficiary_id uuid,
    CONSTRAINT eye_scans_status_check CHECK ((status = ANY (ARRAY['pending'::text, 'analyzed'::text, 'reviewed'::text, 'discarded'::text])))
);


--
-- Name: feedback; Type: TABLE; Schema: public; Owner: -
--

CREATE TABLE public.feedback (
    id uuid DEFAULT gen_random_uuid() NOT NULL,
    patient_id uuid,
    patient_name text,
    rating integer,
    feedback_type text,
    comments text,
    status text DEFAULT 'new'::text,
    read_at timestamp with time zone,
    archived_at timestamp with time zone,
    created_at timestamp with time zone DEFAULT now(),
    updated_at timestamp with time zone DEFAULT now(),
    appointment_id uuid,
    ophthalmologist_id uuid,
    admin_reply text,
    replied_at timestamp with time zone,
    is_anonymous boolean DEFAULT false NOT NULL,
    CONSTRAINT feedback_rating_check CHECK (((rating >= 1) AND (rating <= 5))),
    CONSTRAINT feedback_status_check CHECK ((status = ANY (ARRAY['new'::text, 'read'::text, 'archived'::text])))
);


--
-- Name: messages; Type: TABLE; Schema: public; Owner: -
--

CREATE TABLE public.messages (
    id uuid DEFAULT gen_random_uuid() NOT NULL,
    sender_id uuid NOT NULL,
    receiver_id uuid NOT NULL,
    content text NOT NULL,
    read boolean DEFAULT false,
    created_at timestamp with time zone DEFAULT now(),
    delivered boolean DEFAULT true,
    delivered_at timestamp with time zone,
    edited_at timestamp with time zone,
    deleted_for_everyone boolean DEFAULT false,
    deleted_for uuid[] DEFAULT '{}'::uuid[],
    deleted_at timestamp with time zone,
    reply_to_id uuid
);


--
-- Name: ophthalmologists; Type: TABLE; Schema: public; Owner: -
--

CREATE TABLE public.ophthalmologists (
    id uuid NOT NULL,
    email text,
    first_name text DEFAULT ''::text,
    last_name text DEFAULT ''::text,
    full_name text GENERATED ALWAYS AS (TRIM(BOTH FROM ((first_name || ' '::text) || last_name))) STORED,
    specialization text DEFAULT ''::text,
    license_number text DEFAULT ''::text,
    clinic_name text DEFAULT ''::text,
    phone text DEFAULT ''::text,
    created_at timestamp with time zone DEFAULT now(),
    updated_at timestamp with time zone DEFAULT now(),
    registration_number text
);


--
-- Name: patients; Type: TABLE; Schema: public; Owner: -
--

CREATE TABLE public.patients (
    id uuid NOT NULL,
    email text,
    first_name text DEFAULT ''::text,
    last_name text DEFAULT ''::text,
    full_name text GENERATED ALWAYS AS (TRIM(BOTH FROM ((first_name || ' '::text) || last_name))) STORED,
    phone text DEFAULT ''::text,
    date_of_birth date,
    gender text DEFAULT 'prefer-not-to-say'::text,
    created_at timestamp with time zone DEFAULT now(),
    updated_at timestamp with time zone DEFAULT now(),
    title text DEFAULT ''::text,
    initials text DEFAULT ''::text,
    address text DEFAULT ''::text,
    medical_history text,
    allergies text,
    current_medications text,
    insurance_provider text,
    insurance_number text
);


--
-- Name: profiles; Type: TABLE; Schema: public; Owner: -
--

CREATE TABLE public.profiles (
    id uuid NOT NULL,
    email text NOT NULL,
    role text NOT NULL,
    display_name text,
    status text DEFAULT 'active'::text,
    deactivated_at timestamp with time zone,
    deactivated_by uuid,
    reactivated_at timestamp with time zone,
    reactivated_by uuid,
    created_at timestamp with time zone DEFAULT now(),
    updated_at timestamp with time zone DEFAULT now(),
    admin_role text,
    approval_status text DEFAULT 'approved'::text NOT NULL,
    staff_number text,
    CONSTRAINT profiles_role_check CHECK ((role = ANY (ARRAY['patient'::text, 'ophthalmologist'::text, 'admin'::text]))),
    CONSTRAINT profiles_status_check CHECK ((status = ANY (ARRAY['active'::text, 'deactivated'::text])))
);


--
-- Name: recovery_logs; Type: TABLE; Schema: public; Owner: -
--

CREATE TABLE public.recovery_logs (
    id uuid DEFAULT gen_random_uuid() NOT NULL,
    appointment_id uuid,
    patient_id uuid,
    ophthalmologist_id uuid,
    pain_level integer,
    swelling text,
    medication_taken boolean,
    notes text,
    date date,
    created_at timestamp with time zone DEFAULT now()
);


--
-- Name: reports; Type: TABLE; Schema: public; Owner: -
--

CREATE TABLE public.reports (
    id uuid DEFAULT gen_random_uuid() NOT NULL,
    patient_id uuid,
    eye_scan_id uuid,
    ophthalmologist_id uuid,
    ophthalmologist_name text,
    ai_analysis jsonb,
    final_diagnosis text,
    doctor_notes text,
    treatment_plan text,
    follow_up_date date,
    pdf_url text,
    status text DEFAULT 'pending'::text,
    report_date timestamp with time zone DEFAULT now(),
    created_at timestamp with time zone DEFAULT now(),
    updated_at timestamp with time zone DEFAULT now()
);


--
-- Name: typing_status; Type: TABLE; Schema: public; Owner: -
--

CREATE TABLE public.typing_status (
    user_id text NOT NULL,
    name text,
    is_typing boolean DEFAULT false,
    updated_at timestamp with time zone DEFAULT now()
);


--
-- Name: app_settings app_settings_pkey; Type: CONSTRAINT; Schema: private; Owner: -
--

ALTER TABLE ONLY private.app_settings
    ADD CONSTRAINT app_settings_pkey PRIMARY KEY (key);


--
-- Name: appointment_slot_reservations appointment_slot_reservations_pkey; Type: CONSTRAINT; Schema: private; Owner: -
--

ALTER TABLE ONLY private.appointment_slot_reservations
    ADD CONSTRAINT appointment_slot_reservations_pkey PRIMARY KEY (ophthalmologist_id, slot_at);


--
-- Name: announcements announcements_pkey; Type: CONSTRAINT; Schema: public; Owner: -
--

ALTER TABLE ONLY public.announcements
    ADD CONSTRAINT announcements_pkey PRIMARY KEY (id);


--
-- Name: appointments appointments_pkey; Type: CONSTRAINT; Schema: public; Owner: -
--

ALTER TABLE ONLY public.appointments
    ADD CONSTRAINT appointments_pkey PRIMARY KEY (id);


--
-- Name: beneficiaries beneficiaries_pkey; Type: CONSTRAINT; Schema: public; Owner: -
--

ALTER TABLE ONLY public.beneficiaries
    ADD CONSTRAINT beneficiaries_pkey PRIMARY KEY (id);


--
-- Name: enquiries enquiries_pkey; Type: CONSTRAINT; Schema: public; Owner: -
--

ALTER TABLE ONLY public.enquiries
    ADD CONSTRAINT enquiries_pkey PRIMARY KEY (id);


--
-- Name: eye_scans eye_scans_pkey; Type: CONSTRAINT; Schema: public; Owner: -
--

ALTER TABLE ONLY public.eye_scans
    ADD CONSTRAINT eye_scans_pkey PRIMARY KEY (id);


--
-- Name: feedback feedback_pkey; Type: CONSTRAINT; Schema: public; Owner: -
--

ALTER TABLE ONLY public.feedback
    ADD CONSTRAINT feedback_pkey PRIMARY KEY (id);


--
-- Name: messages messages_pkey; Type: CONSTRAINT; Schema: public; Owner: -
--

ALTER TABLE ONLY public.messages
    ADD CONSTRAINT messages_pkey PRIMARY KEY (id);


--
-- Name: ophthalmologists ophthalmologists_pkey; Type: CONSTRAINT; Schema: public; Owner: -
--

ALTER TABLE ONLY public.ophthalmologists
    ADD CONSTRAINT ophthalmologists_pkey PRIMARY KEY (id);


--
-- Name: patients patients_pkey; Type: CONSTRAINT; Schema: public; Owner: -
--

ALTER TABLE ONLY public.patients
    ADD CONSTRAINT patients_pkey PRIMARY KEY (id);


--
-- Name: profiles profiles_pkey; Type: CONSTRAINT; Schema: public; Owner: -
--

ALTER TABLE ONLY public.profiles
    ADD CONSTRAINT profiles_pkey PRIMARY KEY (id);


--
-- Name: recovery_logs recovery_logs_pkey; Type: CONSTRAINT; Schema: public; Owner: -
--

ALTER TABLE ONLY public.recovery_logs
    ADD CONSTRAINT recovery_logs_pkey PRIMARY KEY (id);


--
-- Name: reports reports_pkey; Type: CONSTRAINT; Schema: public; Owner: -
--

ALTER TABLE ONLY public.reports
    ADD CONSTRAINT reports_pkey PRIMARY KEY (id);


--
-- Name: typing_status typing_status_pkey; Type: CONSTRAINT; Schema: public; Owner: -
--

ALTER TABLE ONLY public.typing_status
    ADD CONSTRAINT typing_status_pkey PRIMARY KEY (user_id);


--
-- Name: appointment_slot_reservations_appointment_idx; Type: INDEX; Schema: private; Owner: -
--

CREATE INDEX appointment_slot_reservations_appointment_idx ON private.appointment_slot_reservations USING btree (appointment_id);


--
-- Name: appointments_unique_active_slot; Type: INDEX; Schema: public; Owner: -
--

CREATE UNIQUE INDEX appointments_unique_active_slot ON public.appointments USING btree (ophthalmologist_id, (((scheduled_date AT TIME ZONE 'Africa/Johannesburg'::text))::date), "left"(TRIM(BOTH FROM "time"), 5)) WHERE ((lower(COALESCE(status, ''::text)) <> 'cancelled'::text) AND ("time" IS NOT NULL) AND (ophthalmologist_id IS NOT NULL));


--
-- Name: eye_scans_appointment_id_idx; Type: INDEX; Schema: public; Owner: -
--

CREATE INDEX eye_scans_appointment_id_idx ON public.eye_scans USING btree (appointment_id);


--
-- Name: feedback_appointment_id_idx; Type: INDEX; Schema: public; Owner: -
--

CREATE INDEX feedback_appointment_id_idx ON public.feedback USING btree (appointment_id);


--
-- Name: feedback_ophthalmologist_id_idx; Type: INDEX; Schema: public; Owner: -
--

CREATE INDEX feedback_ophthalmologist_id_idx ON public.feedback USING btree (ophthalmologist_id);


--
-- Name: idx_appointments_ophth; Type: INDEX; Schema: public; Owner: -
--

CREATE INDEX idx_appointments_ophth ON public.appointments USING btree (ophthalmologist_id);


--
-- Name: idx_appointments_patient; Type: INDEX; Schema: public; Owner: -
--

CREATE INDEX idx_appointments_patient ON public.appointments USING btree (patient_id);


--
-- Name: idx_appointments_uid; Type: INDEX; Schema: public; Owner: -
--

CREATE INDEX idx_appointments_uid ON public.appointments USING btree (uid);


--
-- Name: idx_beneficiaries_uid; Type: INDEX; Schema: public; Owner: -
--

CREATE INDEX idx_beneficiaries_uid ON public.beneficiaries USING btree (uid);


--
-- Name: idx_eye_scans_ophthalmologist; Type: INDEX; Schema: public; Owner: -
--

CREATE INDEX idx_eye_scans_ophthalmologist ON public.eye_scans USING btree (ophthalmologist_id);


--
-- Name: idx_eye_scans_patient; Type: INDEX; Schema: public; Owner: -
--

CREATE INDEX idx_eye_scans_patient ON public.eye_scans USING btree (patient_id);


--
-- Name: idx_messages_receiver; Type: INDEX; Schema: public; Owner: -
--

CREATE INDEX idx_messages_receiver ON public.messages USING btree (receiver_id);


--
-- Name: idx_reports_patient; Type: INDEX; Schema: public; Owner: -
--

CREATE INDEX idx_reports_patient ON public.reports USING btree (patient_id);


--
-- Name: messages_receiver_unread_idx; Type: INDEX; Schema: public; Owner: -
--

CREATE INDEX messages_receiver_unread_idx ON public.messages USING btree (receiver_id) WHERE ((COALESCE(read, false) = false) AND (COALESCE(deleted_for_everyone, false) = false));


--
-- Name: messages_reply_to_idx; Type: INDEX; Schema: public; Owner: -
--

CREATE INDEX messages_reply_to_idx ON public.messages USING btree (reply_to_id) WHERE (reply_to_id IS NOT NULL);


--
-- Name: ophthalmologists_registration_number_unique; Type: INDEX; Schema: public; Owner: -
--

CREATE UNIQUE INDEX ophthalmologists_registration_number_unique ON public.ophthalmologists USING btree (public.normalize_identifier(registration_number)) WHERE (public.normalize_identifier(registration_number) IS NOT NULL);


--
-- Name: profiles_single_super_admin; Type: INDEX; Schema: public; Owner: -
--

CREATE UNIQUE INDEX profiles_single_super_admin ON public.profiles USING btree ((true)) WHERE (admin_role = 'super_admin'::text);


--
-- Name: profiles_staff_number_unique; Type: INDEX; Schema: public; Owner: -
--

CREATE UNIQUE INDEX profiles_staff_number_unique ON public.profiles USING btree (public.normalize_identifier(staff_number)) WHERE (public.normalize_identifier(staff_number) IS NOT NULL);


--
-- Name: profiles enforce_single_super_admin; Type: TRIGGER; Schema: public; Owner: -
--

CREATE TRIGGER enforce_single_super_admin BEFORE INSERT OR UPDATE ON public.profiles FOR EACH ROW EXECUTE FUNCTION public.enforce_single_super_admin();


--
-- Name: appointments guard_appointment_changes; Type: TRIGGER; Schema: public; Owner: -
--

CREATE TRIGGER guard_appointment_changes BEFORE INSERT OR UPDATE ON public.appointments FOR EACH ROW EXECUTE FUNCTION public.guard_appointment_changes();


--
-- Name: appointments guard_appointment_ownership; Type: TRIGGER; Schema: public; Owner: -
--

CREATE TRIGGER guard_appointment_ownership BEFORE INSERT OR UPDATE ON public.appointments FOR EACH ROW EXECUTE FUNCTION public.guard_appointment_ownership();


--
-- Name: appointments guard_bookable_doctor; Type: TRIGGER; Schema: public; Owner: -
--

CREATE TRIGGER guard_bookable_doctor BEFORE INSERT OR UPDATE ON public.appointments FOR EACH ROW EXECUTE FUNCTION public.guard_bookable_doctor();


--
-- Name: eye_scans guard_eye_scan_ownership; Type: TRIGGER; Schema: public; Owner: -
--

CREATE TRIGGER guard_eye_scan_ownership BEFORE INSERT OR UPDATE ON public.eye_scans FOR EACH ROW EXECUTE FUNCTION public.guard_eye_scan_ownership();


--
-- Name: messages guard_message_changes; Type: TRIGGER; Schema: public; Owner: -
--

CREATE TRIGGER guard_message_changes BEFORE INSERT OR UPDATE ON public.messages FOR EACH ROW EXECUTE FUNCTION public.guard_message_changes();


--
-- Name: appointments guard_patient_reschedule; Type: TRIGGER; Schema: public; Owner: -
--

CREATE TRIGGER guard_patient_reschedule BEFORE INSERT OR UPDATE ON public.appointments FOR EACH ROW EXECUTE FUNCTION public.guard_patient_reschedule();


--
-- Name: profiles guard_profile_columns; Type: TRIGGER; Schema: public; Owner: -
--

CREATE TRIGGER guard_profile_columns BEFORE INSERT OR UPDATE ON public.profiles FOR EACH ROW EXECUTE FUNCTION public.guard_profile_columns();


--
-- Name: ophthalmologists guard_registration_number; Type: TRIGGER; Schema: public; Owner: -
--

CREATE TRIGGER guard_registration_number BEFORE UPDATE ON public.ophthalmologists FOR EACH ROW EXECUTE FUNCTION public.guard_registration_number();


--
-- Name: reports guard_report_ownership; Type: TRIGGER; Schema: public; Owner: -
--

CREATE TRIGGER guard_report_ownership BEFORE INSERT OR UPDATE ON public.reports FOR EACH ROW EXECUTE FUNCTION public.guard_report_ownership();


--
-- Name: appointments sync_appointment_slots; Type: TRIGGER; Schema: public; Owner: -
--

CREATE TRIGGER sync_appointment_slots AFTER INSERT OR UPDATE ON public.appointments FOR EACH ROW EXECUTE FUNCTION public.sync_appointment_slots();


--
-- Name: profiles sync_auth_ban; Type: TRIGGER; Schema: public; Owner: -
--

CREATE TRIGGER sync_auth_ban AFTER UPDATE ON public.profiles FOR EACH ROW EXECUTE FUNCTION public.sync_auth_ban();


--
-- Name: appointment_slot_reservations appointment_slot_reservations_appointment_id_fkey; Type: FK CONSTRAINT; Schema: private; Owner: -
--

ALTER TABLE ONLY private.appointment_slot_reservations
    ADD CONSTRAINT appointment_slot_reservations_appointment_id_fkey FOREIGN KEY (appointment_id) REFERENCES public.appointments(id) ON DELETE CASCADE;


--
-- Name: announcements announcements_created_by_fkey; Type: FK CONSTRAINT; Schema: public; Owner: -
--

ALTER TABLE ONLY public.announcements
    ADD CONSTRAINT announcements_created_by_fkey FOREIGN KEY (created_by) REFERENCES public.profiles(id);


--
-- Name: appointments appointments_beneficiary_id_fkey; Type: FK CONSTRAINT; Schema: public; Owner: -
--

ALTER TABLE ONLY public.appointments
    ADD CONSTRAINT appointments_beneficiary_id_fkey FOREIGN KEY (beneficiary_id) REFERENCES public.beneficiaries(id) ON DELETE SET NULL;


--
-- Name: appointments appointments_cancelled_by_fkey; Type: FK CONSTRAINT; Schema: public; Owner: -
--

ALTER TABLE ONLY public.appointments
    ADD CONSTRAINT appointments_cancelled_by_fkey FOREIGN KEY (cancelled_by) REFERENCES public.profiles(id);


--
-- Name: appointments appointments_confirmed_by_fkey; Type: FK CONSTRAINT; Schema: public; Owner: -
--

ALTER TABLE ONLY public.appointments
    ADD CONSTRAINT appointments_confirmed_by_fkey FOREIGN KEY (confirmed_by) REFERENCES public.profiles(id);


--
-- Name: appointments appointments_ophthalmologist_id_fkey; Type: FK CONSTRAINT; Schema: public; Owner: -
--

ALTER TABLE ONLY public.appointments
    ADD CONSTRAINT appointments_ophthalmologist_id_fkey FOREIGN KEY (ophthalmologist_id) REFERENCES public.ophthalmologists(id) ON DELETE SET NULL;


--
-- Name: appointments appointments_patient_id_fkey; Type: FK CONSTRAINT; Schema: public; Owner: -
--

ALTER TABLE ONLY public.appointments
    ADD CONSTRAINT appointments_patient_id_fkey FOREIGN KEY (patient_id) REFERENCES public.patients(id) ON DELETE SET NULL;


--
-- Name: appointments appointments_reschedule_approved_by_fkey; Type: FK CONSTRAINT; Schema: public; Owner: -
--

ALTER TABLE ONLY public.appointments
    ADD CONSTRAINT appointments_reschedule_approved_by_fkey FOREIGN KEY (reschedule_approved_by) REFERENCES public.profiles(id);


--
-- Name: appointments appointments_reschedule_declined_by_fkey; Type: FK CONSTRAINT; Schema: public; Owner: -
--

ALTER TABLE ONLY public.appointments
    ADD CONSTRAINT appointments_reschedule_declined_by_fkey FOREIGN KEY (reschedule_declined_by) REFERENCES public.profiles(id);


--
-- Name: appointments appointments_uid_fkey; Type: FK CONSTRAINT; Schema: public; Owner: -
--

ALTER TABLE ONLY public.appointments
    ADD CONSTRAINT appointments_uid_fkey FOREIGN KEY (uid) REFERENCES public.patients(id) ON DELETE SET NULL;


--
-- Name: beneficiaries beneficiaries_uid_fkey; Type: FK CONSTRAINT; Schema: public; Owner: -
--

ALTER TABLE ONLY public.beneficiaries
    ADD CONSTRAINT beneficiaries_uid_fkey FOREIGN KEY (uid) REFERENCES public.patients(id) ON DELETE CASCADE;


--
-- Name: eye_scans eye_scans_appointment_id_fkey; Type: FK CONSTRAINT; Schema: public; Owner: -
--

ALTER TABLE ONLY public.eye_scans
    ADD CONSTRAINT eye_scans_appointment_id_fkey FOREIGN KEY (appointment_id) REFERENCES public.appointments(id) ON DELETE SET NULL;


--
-- Name: eye_scans eye_scans_beneficiary_id_fkey; Type: FK CONSTRAINT; Schema: public; Owner: -
--

ALTER TABLE ONLY public.eye_scans
    ADD CONSTRAINT eye_scans_beneficiary_id_fkey FOREIGN KEY (beneficiary_id) REFERENCES public.beneficiaries(id) ON DELETE SET NULL;


--
-- Name: eye_scans eye_scans_ophthalmologist_id_fkey; Type: FK CONSTRAINT; Schema: public; Owner: -
--

ALTER TABLE ONLY public.eye_scans
    ADD CONSTRAINT eye_scans_ophthalmologist_id_fkey FOREIGN KEY (ophthalmologist_id) REFERENCES public.ophthalmologists(id) ON DELETE SET NULL;


--
-- Name: eye_scans eye_scans_patient_id_fkey; Type: FK CONSTRAINT; Schema: public; Owner: -
--

ALTER TABLE ONLY public.eye_scans
    ADD CONSTRAINT eye_scans_patient_id_fkey FOREIGN KEY (patient_id) REFERENCES public.patients(id) ON DELETE CASCADE;


--
-- Name: feedback feedback_appointment_id_fkey; Type: FK CONSTRAINT; Schema: public; Owner: -
--

ALTER TABLE ONLY public.feedback
    ADD CONSTRAINT feedback_appointment_id_fkey FOREIGN KEY (appointment_id) REFERENCES public.appointments(id) ON DELETE SET NULL;


--
-- Name: feedback feedback_ophthalmologist_id_fkey; Type: FK CONSTRAINT; Schema: public; Owner: -
--

ALTER TABLE ONLY public.feedback
    ADD CONSTRAINT feedback_ophthalmologist_id_fkey FOREIGN KEY (ophthalmologist_id) REFERENCES public.ophthalmologists(id) ON DELETE SET NULL;


--
-- Name: feedback feedback_patient_id_fkey; Type: FK CONSTRAINT; Schema: public; Owner: -
--

ALTER TABLE ONLY public.feedback
    ADD CONSTRAINT feedback_patient_id_fkey FOREIGN KEY (patient_id) REFERENCES public.patients(id) ON DELETE SET NULL;


--
-- Name: ophthalmologists ophthalmologists_id_fkey; Type: FK CONSTRAINT; Schema: public; Owner: -
--

ALTER TABLE ONLY public.ophthalmologists
    ADD CONSTRAINT ophthalmologists_id_fkey FOREIGN KEY (id) REFERENCES public.profiles(id) ON DELETE CASCADE;


--
-- Name: patients patients_id_fkey; Type: FK CONSTRAINT; Schema: public; Owner: -
--

ALTER TABLE ONLY public.patients
    ADD CONSTRAINT patients_id_fkey FOREIGN KEY (id) REFERENCES public.profiles(id) ON DELETE CASCADE;


--
-- Name: profiles profiles_deactivated_by_fkey; Type: FK CONSTRAINT; Schema: public; Owner: -
--

ALTER TABLE ONLY public.profiles
    ADD CONSTRAINT profiles_deactivated_by_fkey FOREIGN KEY (deactivated_by) REFERENCES public.profiles(id);


--
-- Name: profiles profiles_id_fkey; Type: FK CONSTRAINT; Schema: public; Owner: -
--

ALTER TABLE ONLY public.profiles
    ADD CONSTRAINT profiles_id_fkey FOREIGN KEY (id) REFERENCES auth.users(id) ON DELETE CASCADE;


--
-- Name: profiles profiles_reactivated_by_fkey; Type: FK CONSTRAINT; Schema: public; Owner: -
--

ALTER TABLE ONLY public.profiles
    ADD CONSTRAINT profiles_reactivated_by_fkey FOREIGN KEY (reactivated_by) REFERENCES public.profiles(id);


--
-- Name: recovery_logs recovery_logs_appointment_id_fkey; Type: FK CONSTRAINT; Schema: public; Owner: -
--

ALTER TABLE ONLY public.recovery_logs
    ADD CONSTRAINT recovery_logs_appointment_id_fkey FOREIGN KEY (appointment_id) REFERENCES public.appointments(id) ON DELETE CASCADE;


--
-- Name: recovery_logs recovery_logs_ophthalmologist_id_fkey; Type: FK CONSTRAINT; Schema: public; Owner: -
--

ALTER TABLE ONLY public.recovery_logs
    ADD CONSTRAINT recovery_logs_ophthalmologist_id_fkey FOREIGN KEY (ophthalmologist_id) REFERENCES public.ophthalmologists(id) ON DELETE SET NULL;


--
-- Name: recovery_logs recovery_logs_patient_id_fkey; Type: FK CONSTRAINT; Schema: public; Owner: -
--

ALTER TABLE ONLY public.recovery_logs
    ADD CONSTRAINT recovery_logs_patient_id_fkey FOREIGN KEY (patient_id) REFERENCES public.patients(id) ON DELETE CASCADE;


--
-- Name: reports reports_eye_scan_id_fkey; Type: FK CONSTRAINT; Schema: public; Owner: -
--

ALTER TABLE ONLY public.reports
    ADD CONSTRAINT reports_eye_scan_id_fkey FOREIGN KEY (eye_scan_id) REFERENCES public.eye_scans(id) ON DELETE SET NULL;


--
-- Name: reports reports_ophthalmologist_id_fkey; Type: FK CONSTRAINT; Schema: public; Owner: -
--

ALTER TABLE ONLY public.reports
    ADD CONSTRAINT reports_ophthalmologist_id_fkey FOREIGN KEY (ophthalmologist_id) REFERENCES public.ophthalmologists(id) ON DELETE SET NULL;


--
-- Name: reports reports_patient_id_fkey; Type: FK CONSTRAINT; Schema: public; Owner: -
--

ALTER TABLE ONLY public.reports
    ADD CONSTRAINT reports_patient_id_fkey FOREIGN KEY (patient_id) REFERENCES public.patients(id) ON DELETE CASCADE;


--
-- Name: app_settings; Type: ROW SECURITY; Schema: private; Owner: -
--

ALTER TABLE private.app_settings ENABLE ROW LEVEL SECURITY;

--
-- Name: appointment_slot_reservations; Type: ROW SECURITY; Schema: private; Owner: -
--

ALTER TABLE private.appointment_slot_reservations ENABLE ROW LEVEL SECURITY;

--
-- Name: enquiries Admins can read enquiries; Type: POLICY; Schema: public; Owner: -
--

CREATE POLICY "Admins can read enquiries" ON public.enquiries FOR SELECT TO authenticated USING ((EXISTS ( SELECT 1
   FROM public.profiles p
  WHERE ((p.id = auth.uid()) AND (p.role = 'admin'::text)))));


--
-- Name: enquiries Admins can update enquiries; Type: POLICY; Schema: public; Owner: -
--

CREATE POLICY "Admins can update enquiries" ON public.enquiries FOR UPDATE TO authenticated USING ((EXISTS ( SELECT 1
   FROM public.profiles p
  WHERE ((p.id = auth.uid()) AND (p.role = 'admin'::text))))) WITH CHECK ((EXISTS ( SELECT 1
   FROM public.profiles p
  WHERE ((p.id = auth.uid()) AND (p.role = 'admin'::text)))));


--
-- Name: announcements DeepSight active accounts only; Type: POLICY; Schema: public; Owner: -
--

CREATE POLICY "DeepSight active accounts only" ON public.announcements AS RESTRICTIVE TO authenticated USING (public.is_active_account()) WITH CHECK (public.is_active_account());


--
-- Name: appointments DeepSight active accounts only; Type: POLICY; Schema: public; Owner: -
--

CREATE POLICY "DeepSight active accounts only" ON public.appointments AS RESTRICTIVE TO authenticated USING (public.is_active_account()) WITH CHECK (public.is_active_account());


--
-- Name: beneficiaries DeepSight active accounts only; Type: POLICY; Schema: public; Owner: -
--

CREATE POLICY "DeepSight active accounts only" ON public.beneficiaries AS RESTRICTIVE TO authenticated USING (public.is_active_account()) WITH CHECK (public.is_active_account());


--
-- Name: enquiries DeepSight active accounts only; Type: POLICY; Schema: public; Owner: -
--

CREATE POLICY "DeepSight active accounts only" ON public.enquiries AS RESTRICTIVE TO authenticated USING (public.is_active_account()) WITH CHECK (public.is_active_account());


--
-- Name: eye_scans DeepSight active accounts only; Type: POLICY; Schema: public; Owner: -
--

CREATE POLICY "DeepSight active accounts only" ON public.eye_scans AS RESTRICTIVE TO authenticated USING (public.is_active_account()) WITH CHECK (public.is_active_account());


--
-- Name: feedback DeepSight active accounts only; Type: POLICY; Schema: public; Owner: -
--

CREATE POLICY "DeepSight active accounts only" ON public.feedback AS RESTRICTIVE TO authenticated USING (public.is_active_account()) WITH CHECK (public.is_active_account());


--
-- Name: messages DeepSight active accounts only; Type: POLICY; Schema: public; Owner: -
--

CREATE POLICY "DeepSight active accounts only" ON public.messages AS RESTRICTIVE TO authenticated USING (public.is_active_account()) WITH CHECK (public.is_active_account());


--
-- Name: ophthalmologists DeepSight active accounts only; Type: POLICY; Schema: public; Owner: -
--

CREATE POLICY "DeepSight active accounts only" ON public.ophthalmologists AS RESTRICTIVE TO authenticated USING (public.is_active_account()) WITH CHECK (public.is_active_account());


--
-- Name: patients DeepSight active accounts only; Type: POLICY; Schema: public; Owner: -
--

CREATE POLICY "DeepSight active accounts only" ON public.patients AS RESTRICTIVE TO authenticated USING (public.is_active_account()) WITH CHECK (public.is_active_account());


--
-- Name: recovery_logs DeepSight active accounts only; Type: POLICY; Schema: public; Owner: -
--

CREATE POLICY "DeepSight active accounts only" ON public.recovery_logs AS RESTRICTIVE TO authenticated USING (public.is_active_account()) WITH CHECK (public.is_active_account());


--
-- Name: reports DeepSight active accounts only; Type: POLICY; Schema: public; Owner: -
--

CREATE POLICY "DeepSight active accounts only" ON public.reports AS RESTRICTIVE TO authenticated USING (public.is_active_account()) WITH CHECK (public.is_active_account());


--
-- Name: typing_status DeepSight active accounts only; Type: POLICY; Schema: public; Owner: -
--

CREATE POLICY "DeepSight active accounts only" ON public.typing_status AS RESTRICTIVE TO authenticated USING (public.is_active_account()) WITH CHECK (public.is_active_account());


--
-- Name: beneficiaries DeepSight beneficiary deletion ownership; Type: POLICY; Schema: public; Owner: -
--

CREATE POLICY "DeepSight beneficiary deletion ownership" ON public.beneficiaries AS RESTRICTIVE FOR DELETE TO authenticated USING (((auth.uid() = uid) OR public.is_admin()));


--
-- Name: beneficiaries DeepSight doctor assigned beneficiaries; Type: POLICY; Schema: public; Owner: -
--

CREATE POLICY "DeepSight doctor assigned beneficiaries" ON public.beneficiaries FOR SELECT TO authenticated USING (((public.current_app_role() = 'ophthalmologist'::text) AND ((EXISTS ( SELECT 1
   FROM public.appointments a
  WHERE ((a.ophthalmologist_id = auth.uid()) AND (a.beneficiary_id = beneficiaries.id) AND (COALESCE(a.patient_id, a.uid) = beneficiaries.uid)))) OR (EXISTS ( SELECT 1
   FROM public.eye_scans s
  WHERE ((s.ophthalmologist_id = auth.uid()) AND (s.beneficiary_id = beneficiaries.id) AND (s.patient_id = beneficiaries.uid)))))));


--
-- Name: recovery_logs DeepSight doctors read recovery logs; Type: POLICY; Schema: public; Owner: -
--

CREATE POLICY "DeepSight doctors read recovery logs" ON public.recovery_logs FOR SELECT TO authenticated USING (((EXISTS ( SELECT 1
   FROM public.appointments a
  WHERE ((a.id = recovery_logs.appointment_id) AND (a.ophthalmologist_id = auth.uid())))) OR public.is_admin()));


--
-- Name: ophthalmologists DeepSight ophthalmologist role required for insert; Type: POLICY; Schema: public; Owner: -
--

CREATE POLICY "DeepSight ophthalmologist role required for insert" ON public.ophthalmologists AS RESTRICTIVE FOR INSERT TO authenticated WITH CHECK (((public.current_app_role() = 'ophthalmologist'::text) AND (auth.uid() = id)));


--
-- Name: patients DeepSight patient role required for insert; Type: POLICY; Schema: public; Owner: -
--

CREATE POLICY "DeepSight patient role required for insert" ON public.patients AS RESTRICTIVE FOR INSERT TO authenticated WITH CHECK (((public.current_app_role() = 'patient'::text) AND (auth.uid() = id)));


--
-- Name: eye_scans DeepSight patient scan visibility; Type: POLICY; Schema: public; Owner: -
--

CREATE POLICY "DeepSight patient scan visibility" ON public.eye_scans AS RESTRICTIVE FOR SELECT TO authenticated USING (((public.current_app_role() <> 'patient'::text) OR ((auth.uid() = patient_id) AND (status IS DISTINCT FROM 'discarded'::text) AND (COALESCE((ai_analysis ->> 'discarded'::text), 'false'::text) <> 'true'::text) AND ((lower(COALESCE((ai_analysis ->> 'condition'::text), ''::text)) <> 'not_eye'::text) OR (COALESCE((ai_analysis ->> 'clinician_confirmed_eye'::text), 'false'::text) = 'true'::text) OR (NULLIF(TRIM(BOTH FROM diagnosis), ''::text) IS NOT NULL)))));


--
-- Name: enquiries DeepSight public enquiry insert; Type: POLICY; Schema: public; Owner: -
--

CREATE POLICY "DeepSight public enquiry insert" ON public.enquiries FOR INSERT TO authenticated, anon WITH CHECK (((COALESCE(status, 'new'::text) = 'new'::text) AND ((char_length(COALESCE(name, ''::text)) >= 2) AND (char_length(COALESCE(name, ''::text)) <= 200)) AND ((char_length(COALESCE(email, ''::text)) >= 3) AND (char_length(COALESCE(email, ''::text)) <= 320)) AND ((char_length(COALESCE(message, ''::text)) >= 1) AND (char_length(COALESCE(message, ''::text)) <= 5000))));


--
-- Name: announcements DeepSight viewers read-only delete; Type: POLICY; Schema: public; Owner: -
--

CREATE POLICY "DeepSight viewers read-only delete" ON public.announcements AS RESTRICTIVE FOR DELETE TO authenticated USING ((NOT public.is_admin_viewer()));


--
-- Name: appointments DeepSight viewers read-only delete; Type: POLICY; Schema: public; Owner: -
--

CREATE POLICY "DeepSight viewers read-only delete" ON public.appointments AS RESTRICTIVE FOR DELETE TO authenticated USING ((NOT public.is_admin_viewer()));


--
-- Name: beneficiaries DeepSight viewers read-only delete; Type: POLICY; Schema: public; Owner: -
--

CREATE POLICY "DeepSight viewers read-only delete" ON public.beneficiaries AS RESTRICTIVE FOR DELETE TO authenticated USING ((NOT public.is_admin_viewer()));


--
-- Name: enquiries DeepSight viewers read-only delete; Type: POLICY; Schema: public; Owner: -
--

CREATE POLICY "DeepSight viewers read-only delete" ON public.enquiries AS RESTRICTIVE FOR DELETE TO authenticated USING ((NOT public.is_admin_viewer()));


--
-- Name: eye_scans DeepSight viewers read-only delete; Type: POLICY; Schema: public; Owner: -
--

CREATE POLICY "DeepSight viewers read-only delete" ON public.eye_scans AS RESTRICTIVE FOR DELETE TO authenticated USING ((NOT public.is_admin_viewer()));


--
-- Name: feedback DeepSight viewers read-only delete; Type: POLICY; Schema: public; Owner: -
--

CREATE POLICY "DeepSight viewers read-only delete" ON public.feedback AS RESTRICTIVE FOR DELETE TO authenticated USING ((NOT public.is_admin_viewer()));


--
-- Name: messages DeepSight viewers read-only delete; Type: POLICY; Schema: public; Owner: -
--

CREATE POLICY "DeepSight viewers read-only delete" ON public.messages AS RESTRICTIVE FOR DELETE TO authenticated USING ((NOT public.is_admin_viewer()));


--
-- Name: ophthalmologists DeepSight viewers read-only delete; Type: POLICY; Schema: public; Owner: -
--

CREATE POLICY "DeepSight viewers read-only delete" ON public.ophthalmologists AS RESTRICTIVE FOR DELETE TO authenticated USING ((NOT public.is_admin_viewer()));


--
-- Name: patients DeepSight viewers read-only delete; Type: POLICY; Schema: public; Owner: -
--

CREATE POLICY "DeepSight viewers read-only delete" ON public.patients AS RESTRICTIVE FOR DELETE TO authenticated USING ((NOT public.is_admin_viewer()));


--
-- Name: recovery_logs DeepSight viewers read-only delete; Type: POLICY; Schema: public; Owner: -
--

CREATE POLICY "DeepSight viewers read-only delete" ON public.recovery_logs AS RESTRICTIVE FOR DELETE TO authenticated USING ((NOT public.is_admin_viewer()));


--
-- Name: reports DeepSight viewers read-only delete; Type: POLICY; Schema: public; Owner: -
--

CREATE POLICY "DeepSight viewers read-only delete" ON public.reports AS RESTRICTIVE FOR DELETE TO authenticated USING ((NOT public.is_admin_viewer()));


--
-- Name: announcements DeepSight viewers read-only insert; Type: POLICY; Schema: public; Owner: -
--

CREATE POLICY "DeepSight viewers read-only insert" ON public.announcements AS RESTRICTIVE FOR INSERT TO authenticated WITH CHECK ((NOT public.is_admin_viewer()));


--
-- Name: appointments DeepSight viewers read-only insert; Type: POLICY; Schema: public; Owner: -
--

CREATE POLICY "DeepSight viewers read-only insert" ON public.appointments AS RESTRICTIVE FOR INSERT TO authenticated WITH CHECK ((NOT public.is_admin_viewer()));


--
-- Name: beneficiaries DeepSight viewers read-only insert; Type: POLICY; Schema: public; Owner: -
--

CREATE POLICY "DeepSight viewers read-only insert" ON public.beneficiaries AS RESTRICTIVE FOR INSERT TO authenticated WITH CHECK ((NOT public.is_admin_viewer()));


--
-- Name: enquiries DeepSight viewers read-only insert; Type: POLICY; Schema: public; Owner: -
--

CREATE POLICY "DeepSight viewers read-only insert" ON public.enquiries AS RESTRICTIVE FOR INSERT TO authenticated WITH CHECK ((NOT public.is_admin_viewer()));


--
-- Name: eye_scans DeepSight viewers read-only insert; Type: POLICY; Schema: public; Owner: -
--

CREATE POLICY "DeepSight viewers read-only insert" ON public.eye_scans AS RESTRICTIVE FOR INSERT TO authenticated WITH CHECK ((NOT public.is_admin_viewer()));


--
-- Name: feedback DeepSight viewers read-only insert; Type: POLICY; Schema: public; Owner: -
--

CREATE POLICY "DeepSight viewers read-only insert" ON public.feedback AS RESTRICTIVE FOR INSERT TO authenticated WITH CHECK ((NOT public.is_admin_viewer()));


--
-- Name: messages DeepSight viewers read-only insert; Type: POLICY; Schema: public; Owner: -
--

CREATE POLICY "DeepSight viewers read-only insert" ON public.messages AS RESTRICTIVE FOR INSERT TO authenticated WITH CHECK ((NOT public.is_admin_viewer()));


--
-- Name: ophthalmologists DeepSight viewers read-only insert; Type: POLICY; Schema: public; Owner: -
--

CREATE POLICY "DeepSight viewers read-only insert" ON public.ophthalmologists AS RESTRICTIVE FOR INSERT TO authenticated WITH CHECK ((NOT public.is_admin_viewer()));


--
-- Name: patients DeepSight viewers read-only insert; Type: POLICY; Schema: public; Owner: -
--

CREATE POLICY "DeepSight viewers read-only insert" ON public.patients AS RESTRICTIVE FOR INSERT TO authenticated WITH CHECK ((NOT public.is_admin_viewer()));


--
-- Name: recovery_logs DeepSight viewers read-only insert; Type: POLICY; Schema: public; Owner: -
--

CREATE POLICY "DeepSight viewers read-only insert" ON public.recovery_logs AS RESTRICTIVE FOR INSERT TO authenticated WITH CHECK ((NOT public.is_admin_viewer()));


--
-- Name: reports DeepSight viewers read-only insert; Type: POLICY; Schema: public; Owner: -
--

CREATE POLICY "DeepSight viewers read-only insert" ON public.reports AS RESTRICTIVE FOR INSERT TO authenticated WITH CHECK ((NOT public.is_admin_viewer()));


--
-- Name: announcements DeepSight viewers read-only update; Type: POLICY; Schema: public; Owner: -
--

CREATE POLICY "DeepSight viewers read-only update" ON public.announcements AS RESTRICTIVE FOR UPDATE TO authenticated USING ((NOT public.is_admin_viewer())) WITH CHECK ((NOT public.is_admin_viewer()));


--
-- Name: appointments DeepSight viewers read-only update; Type: POLICY; Schema: public; Owner: -
--

CREATE POLICY "DeepSight viewers read-only update" ON public.appointments AS RESTRICTIVE FOR UPDATE TO authenticated USING ((NOT public.is_admin_viewer())) WITH CHECK ((NOT public.is_admin_viewer()));


--
-- Name: beneficiaries DeepSight viewers read-only update; Type: POLICY; Schema: public; Owner: -
--

CREATE POLICY "DeepSight viewers read-only update" ON public.beneficiaries AS RESTRICTIVE FOR UPDATE TO authenticated USING ((NOT public.is_admin_viewer())) WITH CHECK ((NOT public.is_admin_viewer()));


--
-- Name: enquiries DeepSight viewers read-only update; Type: POLICY; Schema: public; Owner: -
--

CREATE POLICY "DeepSight viewers read-only update" ON public.enquiries AS RESTRICTIVE FOR UPDATE TO authenticated USING ((NOT public.is_admin_viewer())) WITH CHECK ((NOT public.is_admin_viewer()));


--
-- Name: eye_scans DeepSight viewers read-only update; Type: POLICY; Schema: public; Owner: -
--

CREATE POLICY "DeepSight viewers read-only update" ON public.eye_scans AS RESTRICTIVE FOR UPDATE TO authenticated USING ((NOT public.is_admin_viewer())) WITH CHECK ((NOT public.is_admin_viewer()));


--
-- Name: feedback DeepSight viewers read-only update; Type: POLICY; Schema: public; Owner: -
--

CREATE POLICY "DeepSight viewers read-only update" ON public.feedback AS RESTRICTIVE FOR UPDATE TO authenticated USING ((NOT public.is_admin_viewer())) WITH CHECK ((NOT public.is_admin_viewer()));


--
-- Name: messages DeepSight viewers read-only update; Type: POLICY; Schema: public; Owner: -
--

CREATE POLICY "DeepSight viewers read-only update" ON public.messages AS RESTRICTIVE FOR UPDATE TO authenticated USING ((NOT public.is_admin_viewer())) WITH CHECK ((NOT public.is_admin_viewer()));


--
-- Name: ophthalmologists DeepSight viewers read-only update; Type: POLICY; Schema: public; Owner: -
--

CREATE POLICY "DeepSight viewers read-only update" ON public.ophthalmologists AS RESTRICTIVE FOR UPDATE TO authenticated USING ((NOT public.is_admin_viewer())) WITH CHECK ((NOT public.is_admin_viewer()));


--
-- Name: patients DeepSight viewers read-only update; Type: POLICY; Schema: public; Owner: -
--

CREATE POLICY "DeepSight viewers read-only update" ON public.patients AS RESTRICTIVE FOR UPDATE TO authenticated USING ((NOT public.is_admin_viewer())) WITH CHECK ((NOT public.is_admin_viewer()));


--
-- Name: recovery_logs DeepSight viewers read-only update; Type: POLICY; Schema: public; Owner: -
--

CREATE POLICY "DeepSight viewers read-only update" ON public.recovery_logs AS RESTRICTIVE FOR UPDATE TO authenticated USING ((NOT public.is_admin_viewer())) WITH CHECK ((NOT public.is_admin_viewer()));


--
-- Name: reports DeepSight viewers read-only update; Type: POLICY; Schema: public; Owner: -
--

CREATE POLICY "DeepSight viewers read-only update" ON public.reports AS RESTRICTIVE FOR UPDATE TO authenticated USING ((NOT public.is_admin_viewer())) WITH CHECK ((NOT public.is_admin_viewer()));


--
-- Name: ophthalmologists Users can insert own ophthalmologist row; Type: POLICY; Schema: public; Owner: -
--

CREATE POLICY "Users can insert own ophthalmologist row" ON public.ophthalmologists FOR INSERT TO authenticated WITH CHECK ((auth.uid() = id));


--
-- Name: patients Users can insert own patient row; Type: POLICY; Schema: public; Owner: -
--

CREATE POLICY "Users can insert own patient row" ON public.patients FOR INSERT TO authenticated WITH CHECK ((auth.uid() = id));


--
-- Name: ophthalmologists Users can select own ophthalmologist row; Type: POLICY; Schema: public; Owner: -
--

CREATE POLICY "Users can select own ophthalmologist row" ON public.ophthalmologists FOR SELECT TO authenticated USING ((auth.uid() = id));


--
-- Name: patients Users can select own patient row; Type: POLICY; Schema: public; Owner: -
--

CREATE POLICY "Users can select own patient row" ON public.patients FOR SELECT TO authenticated USING ((auth.uid() = id));


--
-- Name: profiles Users can select own profile; Type: POLICY; Schema: public; Owner: -
--

CREATE POLICY "Users can select own profile" ON public.profiles FOR SELECT TO authenticated USING ((auth.uid() = id));


--
-- Name: ophthalmologists Users can update own ophthalmologist row; Type: POLICY; Schema: public; Owner: -
--

CREATE POLICY "Users can update own ophthalmologist row" ON public.ophthalmologists FOR UPDATE TO authenticated USING ((auth.uid() = id)) WITH CHECK ((auth.uid() = id));


--
-- Name: patients Users can update own patient row; Type: POLICY; Schema: public; Owner: -
--

CREATE POLICY "Users can update own patient row" ON public.patients FOR UPDATE TO authenticated USING ((auth.uid() = id)) WITH CHECK ((auth.uid() = id));


--
-- Name: profiles Users can update own profile; Type: POLICY; Schema: public; Owner: -
--

CREATE POLICY "Users can update own profile" ON public.profiles FOR UPDATE TO authenticated USING ((auth.uid() = id)) WITH CHECK ((auth.uid() = id));


--
-- Name: announcements; Type: ROW SECURITY; Schema: public; Owner: -
--

ALTER TABLE public.announcements ENABLE ROW LEVEL SECURITY;

--
-- Name: announcements announcements_select_all; Type: POLICY; Schema: public; Owner: -
--

CREATE POLICY announcements_select_all ON public.announcements FOR SELECT USING (true);


--
-- Name: announcements announcements_write_admin; Type: POLICY; Schema: public; Owner: -
--

CREATE POLICY announcements_write_admin ON public.announcements USING ((public.jwt_role() = 'admin'::text)) WITH CHECK ((public.jwt_role() = 'admin'::text));


--
-- Name: appointments; Type: ROW SECURITY; Schema: public; Owner: -
--

ALTER TABLE public.appointments ENABLE ROW LEVEL SECURITY;

--
-- Name: appointments appointments_insert; Type: POLICY; Schema: public; Owner: -
--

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


--
-- Name: appointments appointments_select; Type: POLICY; Schema: public; Owner: -
--

CREATE POLICY appointments_select ON public.appointments FOR SELECT USING (((auth.uid() = patient_id) OR (auth.uid() = uid) OR (auth.uid() = ophthalmologist_id) OR (public.jwt_role() = 'admin'::text)));


--
-- Name: appointments appointments_update; Type: POLICY; Schema: public; Owner: -
--

CREATE POLICY appointments_update ON public.appointments FOR UPDATE USING (((auth.uid() = patient_id) OR (auth.uid() = uid) OR (auth.uid() = ophthalmologist_id) OR (public.jwt_role() = 'admin'::text)));


--
-- Name: beneficiaries; Type: ROW SECURITY; Schema: public; Owner: -
--

ALTER TABLE public.beneficiaries ENABLE ROW LEVEL SECURITY;

--
-- Name: beneficiaries beneficiaries_owner_all; Type: POLICY; Schema: public; Owner: -
--

CREATE POLICY beneficiaries_owner_all ON public.beneficiaries TO authenticated USING (((auth.uid() = uid) OR public.is_admin())) WITH CHECK (((auth.uid() = uid) OR public.is_admin()));


--
-- Name: enquiries; Type: ROW SECURITY; Schema: public; Owner: -
--

ALTER TABLE public.enquiries ENABLE ROW LEVEL SECURITY;

--
-- Name: enquiries enquiries_select_admin; Type: POLICY; Schema: public; Owner: -
--

CREATE POLICY enquiries_select_admin ON public.enquiries FOR SELECT USING ((public.jwt_role() = 'admin'::text));


--
-- Name: enquiries enquiries_update_admin; Type: POLICY; Schema: public; Owner: -
--

CREATE POLICY enquiries_update_admin ON public.enquiries FOR UPDATE USING ((public.jwt_role() = 'admin'::text));


--
-- Name: eye_scans; Type: ROW SECURITY; Schema: public; Owner: -
--

ALTER TABLE public.eye_scans ENABLE ROW LEVEL SECURITY;

--
-- Name: eye_scans eye_scans_insert; Type: POLICY; Schema: public; Owner: -
--

CREATE POLICY eye_scans_insert ON public.eye_scans FOR INSERT WITH CHECK ((public.jwt_role() = ANY (ARRAY['ophthalmologist'::text, 'admin'::text])));


--
-- Name: eye_scans eye_scans_select; Type: POLICY; Schema: public; Owner: -
--

CREATE POLICY eye_scans_select ON public.eye_scans FOR SELECT USING (((auth.uid() = patient_id) OR (auth.uid() = ophthalmologist_id) OR (public.jwt_role() = 'admin'::text)));


--
-- Name: eye_scans eye_scans_update; Type: POLICY; Schema: public; Owner: -
--

CREATE POLICY eye_scans_update ON public.eye_scans FOR UPDATE USING (((auth.uid() = ophthalmologist_id) OR (public.jwt_role() = 'admin'::text)));


--
-- Name: feedback; Type: ROW SECURITY; Schema: public; Owner: -
--

ALTER TABLE public.feedback ENABLE ROW LEVEL SECURITY;

--
-- Name: feedback feedback_insert; Type: POLICY; Schema: public; Owner: -
--

CREATE POLICY feedback_insert ON public.feedback FOR INSERT WITH CHECK (((auth.uid() = patient_id) OR (patient_id IS NULL)));


--
-- Name: feedback feedback_select_admin; Type: POLICY; Schema: public; Owner: -
--

CREATE POLICY feedback_select_admin ON public.feedback FOR SELECT USING (((public.jwt_role() = 'admin'::text) OR (auth.uid() = patient_id)));


--
-- Name: feedback feedback_update_admin; Type: POLICY; Schema: public; Owner: -
--

CREATE POLICY feedback_update_admin ON public.feedback FOR UPDATE USING ((public.jwt_role() = 'admin'::text));


--
-- Name: messages; Type: ROW SECURITY; Schema: public; Owner: -
--

ALTER TABLE public.messages ENABLE ROW LEVEL SECURITY;

--
-- Name: messages messages_insert_own; Type: POLICY; Schema: public; Owner: -
--

CREATE POLICY messages_insert_own ON public.messages FOR INSERT TO authenticated WITH CHECK ((sender_id = auth.uid()));


--
-- Name: messages messages_select_participants; Type: POLICY; Schema: public; Owner: -
--

CREATE POLICY messages_select_participants ON public.messages FOR SELECT TO authenticated USING (((sender_id = auth.uid()) OR (receiver_id = auth.uid())));


--
-- Name: messages messages_update_own; Type: POLICY; Schema: public; Owner: -
--

CREATE POLICY messages_update_own ON public.messages FOR UPDATE TO authenticated USING (((sender_id = auth.uid()) OR (receiver_id = auth.uid()))) WITH CHECK (((sender_id = auth.uid()) OR (receiver_id = auth.uid())));


--
-- Name: ophthalmologists; Type: ROW SECURITY; Schema: public; Owner: -
--

ALTER TABLE public.ophthalmologists ENABLE ROW LEVEL SECURITY;

--
-- Name: ophthalmologists ophthalmologists_insert_own; Type: POLICY; Schema: public; Owner: -
--

CREATE POLICY ophthalmologists_insert_own ON public.ophthalmologists FOR INSERT WITH CHECK ((auth.uid() = id));


--
-- Name: ophthalmologists ophthalmologists_select_all; Type: POLICY; Schema: public; Owner: -
--

CREATE POLICY ophthalmologists_select_all ON public.ophthalmologists FOR SELECT USING (true);


--
-- Name: ophthalmologists ophthalmologists_update; Type: POLICY; Schema: public; Owner: -
--

CREATE POLICY ophthalmologists_update ON public.ophthalmologists FOR UPDATE USING (((auth.uid() = id) OR (public.jwt_role() = 'admin'::text)));


--
-- Name: patients; Type: ROW SECURITY; Schema: public; Owner: -
--

ALTER TABLE public.patients ENABLE ROW LEVEL SECURITY;

--
-- Name: patients patients_insert_own; Type: POLICY; Schema: public; Owner: -
--

CREATE POLICY patients_insert_own ON public.patients FOR INSERT WITH CHECK ((auth.uid() = id));


--
-- Name: patients patients_select; Type: POLICY; Schema: public; Owner: -
--

CREATE POLICY patients_select ON public.patients FOR SELECT TO authenticated USING (((auth.uid() = id) OR public.is_admin() OR ((public.current_app_role() = 'ophthalmologist'::text) AND ((EXISTS ( SELECT 1
   FROM public.appointments a
  WHERE ((a.ophthalmologist_id = auth.uid()) AND (COALESCE(a.patient_id, a.uid) = patients.id)))) OR (EXISTS ( SELECT 1
   FROM public.eye_scans s
  WHERE ((s.ophthalmologist_id = auth.uid()) AND (s.patient_id = patients.id))))))));


--
-- Name: patients patients_update; Type: POLICY; Schema: public; Owner: -
--

CREATE POLICY patients_update ON public.patients FOR UPDATE USING (((auth.uid() = id) OR (public.jwt_role() = 'admin'::text)));


--
-- Name: profiles; Type: ROW SECURITY; Schema: public; Owner: -
--

ALTER TABLE public.profiles ENABLE ROW LEVEL SECURITY;

--
-- Name: profiles profiles_select_own_or_staff; Type: POLICY; Schema: public; Owner: -
--

CREATE POLICY profiles_select_own_or_staff ON public.profiles FOR SELECT TO authenticated USING (((auth.uid() = id) OR public.is_admin() OR ((public.current_app_role() = 'ophthalmologist'::text) AND (role = 'patient'::text) AND (EXISTS ( SELECT 1
   FROM public.appointments a
  WHERE ((a.ophthalmologist_id = auth.uid()) AND (COALESCE(a.patient_id, a.uid) = profiles.id)))))));


--
-- Name: profiles profiles_update_own_or_admin; Type: POLICY; Schema: public; Owner: -
--

CREATE POLICY profiles_update_own_or_admin ON public.profiles FOR UPDATE USING (((auth.uid() = id) OR (public.jwt_role() = 'admin'::text)));


--
-- Name: recovery_logs; Type: ROW SECURITY; Schema: public; Owner: -
--

ALTER TABLE public.recovery_logs ENABLE ROW LEVEL SECURITY;

--
-- Name: recovery_logs recovery_logs_insert; Type: POLICY; Schema: public; Owner: -
--

CREATE POLICY recovery_logs_insert ON public.recovery_logs FOR INSERT WITH CHECK ((auth.uid() = patient_id));


--
-- Name: recovery_logs recovery_logs_select; Type: POLICY; Schema: public; Owner: -
--

CREATE POLICY recovery_logs_select ON public.recovery_logs FOR SELECT USING (((auth.uid() = patient_id) OR (auth.uid() = ophthalmologist_id) OR (public.jwt_role() = 'admin'::text)));


--
-- Name: reports; Type: ROW SECURITY; Schema: public; Owner: -
--

ALTER TABLE public.reports ENABLE ROW LEVEL SECURITY;

--
-- Name: reports reports_insert; Type: POLICY; Schema: public; Owner: -
--

CREATE POLICY reports_insert ON public.reports FOR INSERT WITH CHECK ((public.jwt_role() = ANY (ARRAY['ophthalmologist'::text, 'admin'::text])));


--
-- Name: reports reports_select; Type: POLICY; Schema: public; Owner: -
--

CREATE POLICY reports_select ON public.reports FOR SELECT USING (((auth.uid() = patient_id) OR (auth.uid() = ophthalmologist_id) OR (public.jwt_role() = 'admin'::text)));


--
-- Name: reports reports_update; Type: POLICY; Schema: public; Owner: -
--

CREATE POLICY reports_update ON public.reports FOR UPDATE USING (((auth.uid() = ophthalmologist_id) OR (public.jwt_role() = 'admin'::text)));


--
-- Name: typing_status; Type: ROW SECURITY; Schema: public; Owner: -
--

ALTER TABLE public.typing_status ENABLE ROW LEVEL SECURITY;

--
-- Name: SCHEMA public; Type: ACL; Schema: -; Owner: -
--

-- Reset inherited client permissions before restoring explicit grants.
REVOKE ALL PRIVILEGES ON ALL TABLES IN SCHEMA public
FROM PUBLIC, anon, authenticated;

REVOKE ALL PRIVILEGES ON ALL FUNCTIONS IN SCHEMA public
FROM PUBLIC, anon, authenticated;

REVOKE ALL PRIVILEGES ON SCHEMA private
FROM PUBLIC, anon, authenticated;

REVOKE ALL PRIVILEGES ON ALL TABLES IN SCHEMA private
FROM PUBLIC, anon, authenticated;
GRANT USAGE ON SCHEMA public TO postgres;
GRANT USAGE ON SCHEMA public TO anon;
GRANT USAGE ON SCHEMA public TO authenticated;
GRANT USAGE ON SCHEMA public TO service_role;


--
-- Name: FUNCTION admin_update_user_access(p_user_id uuid, p_status text, p_approval_status text, p_admin_role text); Type: ACL; Schema: public; Owner: -
--

REVOKE ALL ON FUNCTION public.admin_update_user_access(p_user_id uuid, p_status text, p_approval_status text, p_admin_role text) FROM PUBLIC;
GRANT ALL ON FUNCTION public.admin_update_user_access(p_user_id uuid, p_status text, p_approval_status text, p_admin_role text) TO authenticated;
GRANT ALL ON FUNCTION public.admin_update_user_access(p_user_id uuid, p_status text, p_approval_status text, p_admin_role text) TO service_role;


--
-- Name: FUNCTION appointment_slot_hhmm(raw text); Type: ACL; Schema: public; Owner: -
--

GRANT ALL ON FUNCTION public.appointment_slot_hhmm(raw text) TO anon;
GRANT ALL ON FUNCTION public.appointment_slot_hhmm(raw text) TO authenticated;
GRANT ALL ON FUNCTION public.appointment_slot_hhmm(raw text) TO service_role;


--
-- Name: FUNCTION current_app_role(); Type: ACL; Schema: public; Owner: -
--

GRANT ALL ON FUNCTION public.current_app_role() TO anon;
GRANT ALL ON FUNCTION public.current_app_role() TO authenticated;
GRANT ALL ON FUNCTION public.current_app_role() TO service_role;


--
-- Name: FUNCTION enforce_single_super_admin(); Type: ACL; Schema: public; Owner: -
--

REVOKE ALL ON FUNCTION public.enforce_single_super_admin() FROM PUBLIC;
GRANT ALL ON FUNCTION public.enforce_single_super_admin() TO service_role;


--
-- Name: FUNCTION get_bookable_ophthalmologist_ids(); Type: ACL; Schema: public; Owner: -
--

REVOKE ALL ON FUNCTION public.get_bookable_ophthalmologist_ids() FROM PUBLIC;
GRANT ALL ON FUNCTION public.get_bookable_ophthalmologist_ids() TO authenticated;
GRANT ALL ON FUNCTION public.get_bookable_ophthalmologist_ids() TO service_role;


--
-- Name: FUNCTION get_booked_appointment_times(p_ophthalmologist_id uuid, p_day date); Type: ACL; Schema: public; Owner: -
--

REVOKE ALL ON FUNCTION public.get_booked_appointment_times(p_ophthalmologist_id uuid, p_day date) FROM PUBLIC;
GRANT ALL ON FUNCTION public.get_booked_appointment_times(p_ophthalmologist_id uuid, p_day date) TO service_role;
GRANT ALL ON FUNCTION public.get_booked_appointment_times(p_ophthalmologist_id uuid, p_day date) TO authenticated;


--
-- Name: FUNCTION guard_appointment_changes(); Type: ACL; Schema: public; Owner: -
--

REVOKE ALL ON FUNCTION public.guard_appointment_changes() FROM PUBLIC;
GRANT ALL ON FUNCTION public.guard_appointment_changes() TO service_role;


--
-- Name: FUNCTION guard_appointment_ownership(); Type: ACL; Schema: public; Owner: -
--

REVOKE ALL ON FUNCTION public.guard_appointment_ownership() FROM PUBLIC;
GRANT ALL ON FUNCTION public.guard_appointment_ownership() TO service_role;


--
-- Name: FUNCTION guard_bookable_doctor(); Type: ACL; Schema: public; Owner: -
--

REVOKE ALL ON FUNCTION public.guard_bookable_doctor() FROM PUBLIC;
GRANT ALL ON FUNCTION public.guard_bookable_doctor() TO service_role;


--
-- Name: FUNCTION guard_eye_scan_ownership(); Type: ACL; Schema: public; Owner: -
--

REVOKE ALL ON FUNCTION public.guard_eye_scan_ownership() FROM PUBLIC;
GRANT ALL ON FUNCTION public.guard_eye_scan_ownership() TO service_role;


--
-- Name: FUNCTION guard_message_changes(); Type: ACL; Schema: public; Owner: -
--

REVOKE ALL ON FUNCTION public.guard_message_changes() FROM PUBLIC;
GRANT ALL ON FUNCTION public.guard_message_changes() TO service_role;


--
-- Name: FUNCTION guard_patient_reschedule(); Type: ACL; Schema: public; Owner: -
--

REVOKE ALL ON FUNCTION public.guard_patient_reschedule() FROM PUBLIC;
GRANT ALL ON FUNCTION public.guard_patient_reschedule() TO service_role;


--
-- Name: FUNCTION guard_profile_columns(); Type: ACL; Schema: public; Owner: -
--

REVOKE ALL ON FUNCTION public.guard_profile_columns() FROM PUBLIC;
GRANT ALL ON FUNCTION public.guard_profile_columns() TO service_role;


--
-- Name: FUNCTION guard_registration_number(); Type: ACL; Schema: public; Owner: -
--

REVOKE ALL ON FUNCTION public.guard_registration_number() FROM PUBLIC;
GRANT ALL ON FUNCTION public.guard_registration_number() TO service_role;


--
-- Name: FUNCTION guard_report_ownership(); Type: ACL; Schema: public; Owner: -
--

REVOKE ALL ON FUNCTION public.guard_report_ownership() FROM PUBLIC;
GRANT ALL ON FUNCTION public.guard_report_ownership() TO service_role;


--
-- Name: FUNCTION handle_new_user(); Type: ACL; Schema: public; Owner: -
--

REVOKE ALL ON FUNCTION public.handle_new_user() FROM PUBLIC;
GRANT ALL ON FUNCTION public.handle_new_user() TO service_role;


--
-- Name: FUNCTION is_active_account(); Type: ACL; Schema: public; Owner: -
--

GRANT ALL ON FUNCTION public.is_active_account() TO anon;
GRANT ALL ON FUNCTION public.is_active_account() TO authenticated;
GRANT ALL ON FUNCTION public.is_active_account() TO service_role;


--
-- Name: FUNCTION is_admin(); Type: ACL; Schema: public; Owner: -
--

GRANT ALL ON FUNCTION public.is_admin() TO anon;
GRANT ALL ON FUNCTION public.is_admin() TO authenticated;
GRANT ALL ON FUNCTION public.is_admin() TO service_role;


--
-- Name: FUNCTION is_admin_viewer(); Type: ACL; Schema: public; Owner: -
--

GRANT ALL ON FUNCTION public.is_admin_viewer() TO anon;
GRANT ALL ON FUNCTION public.is_admin_viewer() TO authenticated;
GRANT ALL ON FUNCTION public.is_admin_viewer() TO service_role;


--
-- Name: FUNCTION is_staff_identifier_taken(p_role text, p_value text); Type: ACL; Schema: public; Owner: -
--

REVOKE ALL ON FUNCTION public.is_staff_identifier_taken(p_role text, p_value text) FROM PUBLIC;
GRANT ALL ON FUNCTION public.is_staff_identifier_taken(p_role text, p_value text) TO anon;
GRANT ALL ON FUNCTION public.is_staff_identifier_taken(p_role text, p_value text) TO authenticated;
GRANT ALL ON FUNCTION public.is_staff_identifier_taken(p_role text, p_value text) TO service_role;


--
-- Name: FUNCTION is_super_admin(); Type: ACL; Schema: public; Owner: -
--

GRANT ALL ON FUNCTION public.is_super_admin() TO anon;
GRANT ALL ON FUNCTION public.is_super_admin() TO authenticated;
GRANT ALL ON FUNCTION public.is_super_admin() TO service_role;


--
-- Name: FUNCTION jwt_role(); Type: ACL; Schema: public; Owner: -
--

GRANT ALL ON FUNCTION public.jwt_role() TO anon;
GRANT ALL ON FUNCTION public.jwt_role() TO authenticated;
GRANT ALL ON FUNCTION public.jwt_role() TO service_role;


--
-- Name: FUNCTION normalize_identifier(p_value text); Type: ACL; Schema: public; Owner: -
--

GRANT ALL ON FUNCTION public.normalize_identifier(p_value text) TO anon;
GRANT ALL ON FUNCTION public.normalize_identifier(p_value text) TO authenticated;
GRANT ALL ON FUNCTION public.normalize_identifier(p_value text) TO service_role;


--
-- Name: FUNCTION purge_stale_unverified_signups(); Type: ACL; Schema: public; Owner: -
--

REVOKE ALL ON FUNCTION public.purge_stale_unverified_signups() FROM PUBLIC;
GRANT ALL ON FUNCTION public.purge_stale_unverified_signups() TO service_role;


--
-- Name: FUNCTION purge_unverified_user(p_user_id uuid); Type: ACL; Schema: public; Owner: -
--

REVOKE ALL ON FUNCTION public.purge_unverified_user(p_user_id uuid) FROM PUBLIC;
GRANT ALL ON FUNCTION public.purge_unverified_user(p_user_id uuid) TO service_role;


--
-- Name: FUNCTION release_unverified_signup(p_email text); Type: ACL; Schema: public; Owner: -
--

REVOKE ALL ON FUNCTION public.release_unverified_signup(p_email text) FROM PUBLIC;
GRANT ALL ON FUNCTION public.release_unverified_signup(p_email text) TO service_role;


--
-- Name: FUNCTION sync_appointment_slots(); Type: ACL; Schema: public; Owner: -
--

REVOKE ALL ON FUNCTION public.sync_appointment_slots() FROM PUBLIC;
GRANT ALL ON FUNCTION public.sync_appointment_slots() TO service_role;


--
-- Name: FUNCTION sync_auth_ban(); Type: ACL; Schema: public; Owner: -
--

REVOKE ALL ON FUNCTION public.sync_auth_ban() FROM PUBLIC;
GRANT ALL ON FUNCTION public.sync_auth_ban() TO service_role;


--
-- Name: FUNCTION validate_signup_metadata(); Type: ACL; Schema: public; Owner: -
--

REVOKE ALL ON FUNCTION public.validate_signup_metadata() FROM PUBLIC;
GRANT ALL ON FUNCTION public.validate_signup_metadata() TO service_role;


--
-- Name: FUNCTION verify_registration_code(p_role text, p_code text); Type: ACL; Schema: public; Owner: -
--

REVOKE ALL ON FUNCTION public.verify_registration_code(p_role text, p_code text) FROM PUBLIC;
GRANT ALL ON FUNCTION public.verify_registration_code(p_role text, p_code text) TO anon;
GRANT ALL ON FUNCTION public.verify_registration_code(p_role text, p_code text) TO authenticated;
GRANT ALL ON FUNCTION public.verify_registration_code(p_role text, p_code text) TO service_role;


--
-- Name: TABLE announcements; Type: ACL; Schema: public; Owner: -
--

GRANT SELECT,INSERT,DELETE,UPDATE ON TABLE public.announcements TO anon;
GRANT SELECT,INSERT,DELETE,UPDATE ON TABLE public.announcements TO authenticated;
GRANT ALL ON TABLE public.announcements TO service_role;


--
-- Name: TABLE appointments; Type: ACL; Schema: public; Owner: -
--

GRANT SELECT,INSERT,DELETE,UPDATE ON TABLE public.appointments TO anon;
GRANT SELECT,INSERT,DELETE,UPDATE ON TABLE public.appointments TO authenticated;
GRANT ALL ON TABLE public.appointments TO service_role;


--
-- Name: TABLE beneficiaries; Type: ACL; Schema: public; Owner: -
--

GRANT SELECT,INSERT,DELETE,UPDATE ON TABLE public.beneficiaries TO anon;
GRANT SELECT,INSERT,DELETE,UPDATE ON TABLE public.beneficiaries TO authenticated;
GRANT ALL ON TABLE public.beneficiaries TO service_role;


--
-- Name: TABLE enquiries; Type: ACL; Schema: public; Owner: -
--

GRANT SELECT,INSERT,DELETE,UPDATE ON TABLE public.enquiries TO anon;
GRANT SELECT,INSERT,DELETE,UPDATE ON TABLE public.enquiries TO authenticated;
GRANT ALL ON TABLE public.enquiries TO service_role;


--
-- Name: TABLE eye_scans; Type: ACL; Schema: public; Owner: -
--

GRANT SELECT,INSERT,DELETE,UPDATE ON TABLE public.eye_scans TO anon;
GRANT SELECT,INSERT,DELETE,UPDATE ON TABLE public.eye_scans TO authenticated;
GRANT ALL ON TABLE public.eye_scans TO service_role;


--
-- Name: TABLE feedback; Type: ACL; Schema: public; Owner: -
--

GRANT SELECT,INSERT,DELETE,UPDATE ON TABLE public.feedback TO anon;
GRANT SELECT,INSERT,DELETE,UPDATE ON TABLE public.feedback TO authenticated;
GRANT ALL ON TABLE public.feedback TO service_role;


--
-- Name: TABLE messages; Type: ACL; Schema: public; Owner: -
--

GRANT SELECT,INSERT,UPDATE ON TABLE public.messages TO anon;
GRANT SELECT,INSERT,UPDATE ON TABLE public.messages TO authenticated;
GRANT ALL ON TABLE public.messages TO service_role;


--
-- Name: TABLE ophthalmologists; Type: ACL; Schema: public; Owner: -
--

GRANT INSERT,DELETE,UPDATE ON TABLE public.ophthalmologists TO anon;
GRANT SELECT,INSERT,DELETE,UPDATE ON TABLE public.ophthalmologists TO authenticated;
GRANT ALL ON TABLE public.ophthalmologists TO service_role;


--
-- Name: TABLE patients; Type: ACL; Schema: public; Owner: -
--

GRANT SELECT,INSERT,DELETE,UPDATE ON TABLE public.patients TO anon;
GRANT SELECT,INSERT,DELETE,UPDATE ON TABLE public.patients TO authenticated;
GRANT ALL ON TABLE public.patients TO service_role;


--
-- Name: TABLE profiles; Type: ACL; Schema: public; Owner: -
--

GRANT SELECT,DELETE,UPDATE ON TABLE public.profiles TO anon;
GRANT SELECT,DELETE,UPDATE ON TABLE public.profiles TO authenticated;
GRANT ALL ON TABLE public.profiles TO service_role;


--
-- Name: TABLE recovery_logs; Type: ACL; Schema: public; Owner: -
--

GRANT SELECT,INSERT,DELETE,UPDATE ON TABLE public.recovery_logs TO anon;
GRANT SELECT,INSERT,DELETE,UPDATE ON TABLE public.recovery_logs TO authenticated;
GRANT ALL ON TABLE public.recovery_logs TO service_role;


--
-- Name: TABLE reports; Type: ACL; Schema: public; Owner: -
--

GRANT SELECT,INSERT,DELETE,UPDATE ON TABLE public.reports TO anon;
GRANT SELECT,INSERT,DELETE,UPDATE ON TABLE public.reports TO authenticated;
GRANT ALL ON TABLE public.reports TO service_role;


--
-- Name: TABLE typing_status; Type: ACL; Schema: public; Owner: -
--

GRANT ALL ON TABLE public.typing_status TO service_role;


--
-- Name: DEFAULT PRIVILEGES FOR SEQUENCES; Type: DEFAULT ACL; Schema: public; Owner: -
--



--
-- Name: DEFAULT PRIVILEGES FOR SEQUENCES; Type: DEFAULT ACL; Schema: public; Owner: -
--



--
-- Name: DEFAULT PRIVILEGES FOR FUNCTIONS; Type: DEFAULT ACL; Schema: public; Owner: -
--



--
-- Name: DEFAULT PRIVILEGES FOR FUNCTIONS; Type: DEFAULT ACL; Schema: public; Owner: -
--



--
-- Name: DEFAULT PRIVILEGES FOR TABLES; Type: DEFAULT ACL; Schema: public; Owner: -
--



--
-- Name: DEFAULT PRIVILEGES FOR TABLES; Type: DEFAULT ACL; Schema: public; Owner: -
--



--
-- PostgreSQL database dump complete
--




-- DeepSight explicit client permission hardening.

REVOKE ALL ON ALL TABLES IN SCHEMA public FROM anon;

GRANT SELECT ON public.announcements TO anon;
GRANT INSERT ON public.enquiries, public.feedback TO anon;

REVOKE ALL ON public.typing_status FROM PUBLIC, anon, authenticated;
REVOKE INSERT ON public.profiles FROM PUBLIC, anon, authenticated;
REVOKE DELETE ON public.messages FROM PUBLIC, anon, authenticated;

REVOKE TRUNCATE, TRIGGER, REFERENCES, MAINTAIN
ON ALL TABLES IN SCHEMA public
FROM PUBLIC, anon, authenticated;

ALTER DEFAULT PRIVILEGES FOR ROLE postgres
IN SCHEMA public
REVOKE ALL ON TABLES FROM anon, authenticated;

ALTER DEFAULT PRIVILEGES FOR ROLE postgres
IN SCHEMA public
REVOKE ALL ON FUNCTIONS FROM anon, authenticated;

ALTER DEFAULT PRIVILEGES FOR ROLE postgres
REVOKE EXECUTE ON FUNCTIONS FROM PUBLIC;


-- Message and recovery-log security hardening

SET LOCAL search_path = public, extensions;

CREATE OR REPLACE FUNCTION public.guard_message_changes()
 RETURNS trigger
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO ''
AS $function$
DECLARE
    caller uuid := auth.uid();
    caller_role text;
    receiver_role text;
    patient_uuid uuid;
    doctor_uuid uuid;
    old_deleted uuid[];
    new_deleted uuid[];
BEGIN
    IF caller IS NULL THEN
        RETURN NEW;
    END IF;

    IF NOT public.is_active_account() THEN
        RAISE EXCEPTION 'An active account is required.';
    END IF;

    IF TG_OP = 'INSERT' THEN

        IF NEW.sender_id IS DISTINCT FROM caller THEN
            RAISE EXCEPTION 'You can only send messages as yourself.';
        END IF;

        IF NEW.receiver_id IS NULL
           OR NEW.receiver_id = caller THEN
            RAISE EXCEPTION 'Invalid message recipient.';
        END IF;

        caller_role := public.current_app_role();

        SELECT p.role
        INTO receiver_role
        FROM public.profiles p
        JOIN auth.users u ON u.id = p.id
        WHERE p.id = NEW.receiver_id
          AND p.status = 'active'
          AND p.approval_status = 'approved'
          AND u.email_confirmed_at IS NOT NULL;

        IF receiver_role IS NULL THEN
            RAISE EXCEPTION 'This recipient is unavailable.';
        END IF;

        IF caller_role = 'patient'
           AND receiver_role = 'ophthalmologist' THEN

            patient_uuid := caller;
            doctor_uuid := NEW.receiver_id;

        ELSIF caller_role = 'ophthalmologist'
           AND receiver_role = 'patient' THEN

            patient_uuid := NEW.receiver_id;
            doctor_uuid := caller;

        ELSE
            RAISE EXCEPTION 'This conversation is not permitted.';
        END IF;

        IF NOT EXISTS (
            SELECT 1
            FROM public.appointments a
            WHERE COALESCE(a.patient_id, a.uid) = patient_uuid
              AND a.ophthalmologist_id = doctor_uuid
              AND a.status IN ('confirmed', 'completed')
        ) THEN
            RAISE EXCEPTION 'An eligible appointment is required to send messages.';
        END IF;

        IF NEW.content IS NULL
           OR btrim(NEW.content) = ''
           OR NEW.content = '__DEEPSIGHT_DELETED__' THEN
            RAISE EXCEPTION 'Enter a valid message.';
        END IF;

        -- Replies must belong to the same conversation.
        IF NEW.reply_to_id IS NOT NULL
           AND NOT EXISTS (
               SELECT 1
               FROM public.messages m
               WHERE m.id = NEW.reply_to_id
               AND (
                   (m.sender_id = NEW.sender_id
                    AND m.receiver_id = NEW.receiver_id)
                   OR
                   (m.sender_id = NEW.receiver_id
                    AND m.receiver_id = NEW.sender_id)
               )
           ) THEN
            RAISE EXCEPTION 'Invalid message reply reference.';
        END IF;

        -- Server-controlled metadata.
        NEW.created_at := now();
        NEW.read := false;
        NEW.delivered := true;
        NEW.delivered_at := now();
        NEW.edited_at := NULL;
        NEW.deleted_at := NULL;
        NEW.deleted_for_everyone := false;
        NEW.deleted_for := ARRAY[]::uuid[];

        RETURN NEW;
    END IF;

    -- Protect permanent message fields.
    IF NEW.id IS DISTINCT FROM OLD.id
       OR NEW.sender_id IS DISTINCT FROM OLD.sender_id
       OR NEW.receiver_id IS DISTINCT FROM OLD.receiver_id
       OR NEW.created_at IS DISTINCT FROM OLD.created_at
       OR NEW.reply_to_id IS DISTINCT FROM OLD.reply_to_id
       OR NEW.delivered IS DISTINCT FROM OLD.delivered
       OR NEW.delivered_at IS DISTINCT FROM OLD.delivered_at THEN

        RAISE EXCEPTION 'Protected message fields cannot be changed.';
    END IF;

    IF caller <> OLD.sender_id
       AND caller <> OLD.receiver_id THEN
        RAISE EXCEPTION 'You are not part of this conversation.';
    END IF;

    -- Delete for me: users may only add themselves.
    old_deleted := COALESCE(
        OLD.deleted_for,
        ARRAY[]::uuid[]
    );

    new_deleted := COALESCE(
        NEW.deleted_for,
        ARRAY[]::uuid[]
    );

    IF NEW.deleted_for IS DISTINCT FROM OLD.deleted_for THEN

        IF NOT (
            new_deleted @> old_deleted
            AND new_deleted <@ array_append(old_deleted, caller)
            AND caller = ANY(new_deleted)
        ) THEN
            RAISE EXCEPTION 'You can only hide messages for yourself.';
        END IF;

        NEW.deleted_for := ARRAY(
            SELECT DISTINCT x
            FROM unnest(array_append(old_deleted, caller)) AS x
        );
    END IF;

    -- Only the receiver controls read receipts.
    IF caller = OLD.sender_id
       AND NEW.read IS DISTINCT FROM OLD.read THEN
        RAISE EXCEPTION 'Only the receiver can mark a message as read.';
    END IF;

    IF caller = OLD.receiver_id THEN

        IF NEW.read IS DISTINCT FROM OLD.read
           AND NEW.read IS DISTINCT FROM true THEN
            RAISE EXCEPTION 'Read receipts cannot be reversed.';
        END IF;

        IF NEW.content IS DISTINCT FROM OLD.content
           OR NEW.deleted_for_everyone IS DISTINCT FROM OLD.deleted_for_everyone
           OR NEW.edited_at IS DISTINCT FROM OLD.edited_at
           OR NEW.deleted_at IS DISTINCT FROM OLD.deleted_at THEN

            RAISE EXCEPTION 'Only the sender can edit or delete this message.';
        END IF;

        RETURN NEW;
    END IF;

    -- Deleted messages cannot be restored.
    IF COALESCE(OLD.deleted_for_everyone, false)
       OR OLD.content = '__DEEPSIGHT_DELETED__' THEN

        IF NEW.content IS DISTINCT FROM OLD.content
           OR NEW.deleted_for_everyone IS DISTINCT FROM OLD.deleted_for_everyone
           OR NEW.edited_at IS DISTINCT FROM OLD.edited_at
           OR NEW.deleted_at IS DISTINCT FROM OLD.deleted_at THEN

            RAISE EXCEPTION 'Deleted messages cannot be restored or edited.';
        END IF;

        RETURN NEW;
    END IF;

    -- Preserve the existing 15-minute restriction.
    IF NEW.content IS DISTINCT FROM OLD.content
       OR NEW.deleted_for_everyone IS DISTINCT FROM OLD.deleted_for_everyone
       OR NEW.edited_at IS DISTINCT FROM OLD.edited_at
       OR NEW.deleted_at IS DISTINCT FROM OLD.deleted_at THEN

        IF OLD.created_at IS NULL
           OR OLD.created_at < now() - interval '15 minutes' THEN

            RAISE EXCEPTION 'Messages can only be edited or deleted within 15 minutes.';
        END IF;

        IF COALESCE(NEW.deleted_for_everyone, false)
           OR NEW.content = '__DEEPSIGHT_DELETED__' THEN

            NEW.deleted_for_everyone := true;
            NEW.content := '__DEEPSIGHT_DELETED__';
            NEW.deleted_at := now();
            NEW.edited_at := OLD.edited_at;

        ELSIF NEW.content IS DISTINCT FROM OLD.content THEN

            IF NEW.content IS NULL OR btrim(NEW.content) = '' THEN
                RAISE EXCEPTION 'A message cannot be empty.';
            END IF;

            NEW.edited_at := now();
            NEW.deleted_at := OLD.deleted_at;
            NEW.deleted_for_everyone := OLD.deleted_for_everyone;

        ELSE
            RAISE EXCEPTION 'Message metadata cannot be changed directly.';
        END IF;
    END IF;

    RETURN NEW;
END;
$function$
;

CREATE OR REPLACE FUNCTION public.guard_recovery_log()
 RETURNS trigger
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO ''
AS $function$
DECLARE
    caller uuid := auth.uid();
    visit_patient uuid;
    visit_doctor uuid;
    visit_date date;
    visit_status text;
BEGIN
    IF caller IS NULL THEN
        RETURN NEW;
    END IF;

    IF NOT public.is_active_account()
       OR public.current_app_role() IS DISTINCT FROM 'patient' THEN

        RAISE EXCEPTION 'Only active patients can submit recovery updates.';
    END IF;

    IF NEW.patient_id IS DISTINCT FROM caller THEN
        RAISE EXCEPTION 'You can only submit your own recovery updates.';
    END IF;

    IF NEW.appointment_id IS NULL THEN
        RAISE EXCEPTION 'An appointment is required.';
    END IF;

    SELECT
        COALESCE(a.patient_id, a.uid),
        a.ophthalmologist_id,
        a.scheduled_date,
        a.status
    INTO
        visit_patient,
        visit_doctor,
        visit_date,
        visit_status
    FROM public.appointments a
    WHERE a.id = NEW.appointment_id;

    IF NOT FOUND
       OR visit_patient IS DISTINCT FROM caller THEN

        RAISE EXCEPTION 'This appointment is unavailable.';
    END IF;

    IF visit_doctor IS NULL
       OR NEW.ophthalmologist_id IS DISTINCT FROM visit_doctor THEN

        RAISE EXCEPTION 'Invalid ophthalmologist for this appointment.';
    END IF;

    IF visit_status IS DISTINCT FROM 'completed' THEN
        RAISE EXCEPTION 'Recovery updates require a completed appointment.';
    END IF;

    IF NEW.pain_level IS NULL
       OR NEW.pain_level NOT BETWEEN 1 AND 10 THEN

        RAISE EXCEPTION 'Pain level must be between 1 and 10.';
    END IF;

    IF NEW.date IS NULL
       OR visit_date IS NULL
       OR NEW.date < visit_date
       OR NEW.date > (now() AT TIME ZONE 'Africa/Johannesburg')::date THEN

        RAISE EXCEPTION 'Invalid recovery update date.';
    END IF;

    NEW.created_at := now();

    RETURN NEW;
END;
$function$
;

DROP TRIGGER IF EXISTS guard_recovery_log
         ON public.recovery_logs;

CREATE TRIGGER guard_recovery_log BEFORE INSERT ON public.recovery_logs FOR EACH ROW EXECUTE FUNCTION guard_recovery_log();

DROP POLICY IF EXISTS recovery_logs_insert
         ON public.recovery_logs;

         DROP POLICY IF EXISTS recovery_logs_select
         ON public.recovery_logs;

         DROP POLICY IF EXISTS "DeepSight doctors read recovery logs"
         ON public.recovery_logs;

CREATE POLICY recovery_logs_insert ON public.recovery_logs AS PERMISSIVE FOR INSERT TO authenticated WITH CHECK ((is_active_account() AND (current_app_role() = 'patient'::text) AND (patient_id = auth.uid())));

CREATE POLICY recovery_logs_select ON public.recovery_logs AS PERMISSIVE FOR SELECT TO authenticated USING ((is_active_account() AND (is_admin() OR ((current_app_role() = 'patient'::text) AND (patient_id = auth.uid())) OR ((current_app_role() = 'ophthalmologist'::text) AND (ophthalmologist_id = auth.uid()) AND (EXISTS ( SELECT 1
   FROM appointments a
  WHERE ((a.id = recovery_logs.appointment_id) AND (a.ophthalmologist_id = auth.uid()) AND (COALESCE(a.patient_id, a.uid) = recovery_logs.patient_id))))))));

REVOKE EXECUTE ON FUNCTION
         public.guard_message_changes()
         FROM PUBLIC, anon, authenticated;

         REVOKE EXECUTE ON FUNCTION
         public.guard_recovery_log()
         FROM PUBLIC, anon, authenticated;

         REVOKE UPDATE, DELETE
         ON public.recovery_logs
         FROM PUBLIC, anon, authenticated;

         REVOKE ALL PRIVILEGES
         ON public.messages, public.recovery_logs
         FROM anon;

COMMIT;
