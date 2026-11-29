-- DeepSight: security + data fixes (2026-09-27)
-- Run once in Supabase Dashboard -> SQL Editor. Safe to re-run.
--
-- What this does
--   1. Adds columns the app already writes to but the database was missing.
--   2. Moves registration codes out of the browser into a private table.
--   3. Signup trigger: only valid codes can create ophthalmologist/admin accounts,
--      they start as "pending" until a Super Admin approves them, and admins start
--      as read-only "viewer".
--   4. Users can no longer change their own role / approval / admin level.
--   5. Deactivated or unapproved accounts are blocked by the database (not only the UI),
--      and deactivation also blocks sign-in at the Auth level.
--   6. Admin "viewer" accounts are read-only at the database level.
--   7. Patients can only cancel / accept / decline / edit-pending on appointments.
--   8. Chat: only the sender edits/deletes (within 24h); the receiver can only mark read.
--   9. Eye-scan images become private (signed URLs), with storage policies.
--  10. Anonymous visitors can no longer read the ophthalmologists table.
--
-- Change the registration codes after running (the old ones were visible in the browser):
--   update private.app_settings set value = 'NEW-DOCTOR-CODE' where key = 'ophthalmologist_registration_code';
--   update private.app_settings set value = 'NEW-ADMIN-CODE'  where key = 'admin_registration_code';

-- ---------------------------------------------------------------------------
-- 1. Missing columns
-- ---------------------------------------------------------------------------
alter table public.profiles
  add column if not exists admin_role text,
  add column if not exists approval_status text not null default 'approved',
  add column if not exists deactivated_at timestamptz,
  add column if not exists staff_number text;

alter table public.ophthalmologists
  add column if not exists registration_number text;

alter table public.patients
  add column if not exists medical_history text,
  add column if not exists allergies text,
  add column if not exists current_medications text,
  add column if not exists insurance_provider text,
  add column if not exists insurance_number text;

alter table public.feedback
  add column if not exists is_anonymous boolean not null default false;

alter table public.eye_scans
  add column if not exists appointment_id uuid references public.appointments(id) on delete set null,
  add column if not exists beneficiary_id uuid references public.beneficiaries(id) on delete set null;

create index if not exists eye_scans_appointment_id_idx on public.eye_scans (appointment_id);

-- Existing admins keep the level they chose; anything unknown becomes super_admin
-- so nobody who already runs the system is locked out.
update public.profiles p
set admin_role = case
    when lower(coalesce(u.raw_user_meta_data->>'adminRole', '')) in ('super_admin', 'viewer')
      then lower(u.raw_user_meta_data->>'adminRole')
    else 'super_admin'
  end
from auth.users u
where u.id = p.id
  and p.role = 'admin'
  and (p.admin_role is null or p.admin_role not in ('super_admin', 'viewer'));

update public.profiles set approval_status = 'approved' where approval_status is null;

-- ---------------------------------------------------------------------------
-- 2. Private settings (registration codes)
-- ---------------------------------------------------------------------------
create schema if not exists private;
revoke all on schema private from public;
revoke all on schema private from anon, authenticated;

create table if not exists private.app_settings (
  key text primary key,
  value text not null
);
alter table private.app_settings enable row level security;

insert into private.app_settings (key, value) values
  ('ophthalmologist_registration_code', ('DOCTOR-' || replace(gen_random_uuid()::text, '-', '') || replace(gen_random_uuid()::text, '-', ''))),
  ('admin_registration_code', ('ADMIN-' || replace(gen_random_uuid()::text, '-', '') || replace(gen_random_uuid()::text, '-', '')))
on conflict (key) do nothing;

create or replace function public.verify_registration_code(p_role text, p_code text)
returns boolean
language sql
stable
security definer
set search_path = public, private
as $$
  select exists (
    select 1
    from private.app_settings
    where key = lower(coalesce(p_role, '')) || '_registration_code'
      and value = trim(coalesce(p_code, ''))
      and lower(coalesce(p_role, '')) in ('ophthalmologist', 'admin')
  );
$$;

revoke all on function public.verify_registration_code(text, text) from public;
grant execute on function public.verify_registration_code(text, text) to anon, authenticated;

-- ---------------------------------------------------------------------------
-- 3. Helper functions used by policies and triggers
-- ---------------------------------------------------------------------------
create or replace function public.current_app_role()
returns text
language sql
stable
security definer
set search_path = public
as $$
  select lower(role) from public.profiles where id = auth.uid();
$$;

create or replace function public.is_active_account()
returns boolean
language sql
stable
security definer
set search_path = public
as $$
  select exists (
    select 1 from public.profiles
    where id = auth.uid()
      and lower(coalesce(status, 'active')) not in ('deactivated', 'inactive', 'suspended', 'disabled')
      and coalesce(approval_status, 'approved') = 'approved'
  );
$$;

create or replace function public.is_admin()
returns boolean
language sql
stable
security definer
set search_path = public
as $$
  select exists (
    select 1 from public.profiles
    where id = auth.uid()
      and role = 'admin'
      and coalesce(approval_status, 'approved') = 'approved'
      and lower(coalesce(status, 'active')) not in ('deactivated', 'inactive', 'suspended', 'disabled')
  );
$$;

create or replace function public.is_super_admin()
returns boolean
language sql
stable
security definer
set search_path = public
as $$
  select exists (
    select 1 from public.profiles
    where id = auth.uid()
      and role = 'admin'
      and admin_role = 'super_admin'
      and coalesce(approval_status, 'approved') = 'approved'
      and lower(coalesce(status, 'active')) not in ('deactivated', 'inactive', 'suspended', 'disabled')
  );
$$;

create or replace function public.is_admin_viewer()
returns boolean
language sql
stable
security definer
set search_path = public
as $$
  select exists (
    select 1 from public.profiles
    where id = auth.uid()
      and role = 'admin'
      and coalesce(admin_role, 'viewer') <> 'super_admin'
  );
$$;

grant execute on function public.current_app_role() to authenticated;
grant execute on function public.is_active_account() to authenticated;
grant execute on function public.is_admin() to authenticated;
grant execute on function public.is_super_admin() to authenticated;
grant execute on function public.is_admin_viewer() to authenticated;

-- ---------------------------------------------------------------------------
-- 4. Signup: validate codes before the auth user is created, strip the code
-- ---------------------------------------------------------------------------
create or replace function public.validate_signup_metadata()
returns trigger
language plpgsql
security definer
set search_path = public, private
as $$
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

drop trigger if exists before_auth_user_created on auth.users;
create trigger before_auth_user_created
  before insert on auth.users
  for each row
  execute function public.validate_signup_metadata();

create or replace function public.handle_new_user()
returns trigger
language plpgsql
security definer
set search_path = public
as $$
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
  on conflict (id) do update
  set
    email = excluded.email,
    role = excluded.role,
    display_name = excluded.display_name,
    status = coalesce(public.profiles.status, 'active'),
    approval_status = excluded.approval_status,
    admin_role = excluded.admin_role,
    staff_number = excluded.staff_number,
    updated_at = now();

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

drop trigger if exists on_auth_user_created on auth.users;
create trigger on_auth_user_created
  after insert on auth.users
  for each row
  execute function public.handle_new_user();

-- ---------------------------------------------------------------------------
-- 5. Profiles: users cannot change role / approval / admin level / status
-- ---------------------------------------------------------------------------
create or replace function public.guard_profile_columns()
returns trigger
language plpgsql
security definer
set search_path = public
as $$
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

drop trigger if exists guard_profile_columns on public.profiles;
create trigger guard_profile_columns
  before insert or update on public.profiles
  for each row
  execute function public.guard_profile_columns();

-- The registration number an admin approved cannot be swapped afterwards by the doctor.
create or replace function public.guard_registration_number()
returns trigger
language plpgsql
security definer
set search_path = public
as $$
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

drop trigger if exists guard_registration_number on public.ophthalmologists;
create trigger guard_registration_number
  before update on public.ophthalmologists
  for each row
  execute function public.guard_registration_number();

-- Deactivating (or rejecting) a profile also blocks sign-in at the Auth level.
create or replace function public.sync_auth_ban()
returns trigger
language plpgsql
security definer
set search_path = public, auth
as $$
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

drop trigger if exists sync_auth_ban on public.profiles;
create trigger sync_auth_ban
  after update on public.profiles
  for each row
  execute function public.sync_auth_ban();

-- Super Admin actions from Manage Users (approve / reject / deactivate / change level).
create or replace function public.admin_update_user_access(
  p_user_id uuid,
  p_status text default null,
  p_approval_status text default null,
  p_admin_role text default null
)
returns void
language plpgsql
security definer
set search_path = public
as $$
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

revoke all on function public.admin_update_user_access(uuid, text, text, text) from public, anon;
grant execute on function public.admin_update_user_access(uuid, text, text, text) to authenticated;

-- ---------------------------------------------------------------------------
-- 6. Database-level blocks: inactive/unapproved accounts, and read-only viewers
--    (restrictive policies are ANDed with the existing ones)
-- ---------------------------------------------------------------------------
do $$
declare
  t text;
begin
  foreach t in array array[
    'patients', 'appointments', 'eye_scans', 'messages', 'beneficiaries',
    'recovery_logs', 'feedback', 'ophthalmologists', 'announcements', 'enquiries'
  ]
  loop
    if to_regclass('public.' || t) is null then
      continue;
    end if;

    execute format('drop policy if exists "DeepSight active accounts only" on public.%I', t);
    execute format(
      'create policy "DeepSight active accounts only" on public.%I as restrictive for all to authenticated '
      || 'using (public.is_active_account()) with check (public.is_active_account())', t);

    execute format('drop policy if exists "DeepSight viewers read-only insert" on public.%I', t);
    execute format('drop policy if exists "DeepSight viewers read-only update" on public.%I', t);
    execute format('drop policy if exists "DeepSight viewers read-only delete" on public.%I', t);
    execute format(
      'create policy "DeepSight viewers read-only insert" on public.%I as restrictive for insert to authenticated '
      || 'with check (not public.is_admin_viewer())', t);
    execute format(
      'create policy "DeepSight viewers read-only update" on public.%I as restrictive for update to authenticated '
      || 'using (not public.is_admin_viewer()) with check (not public.is_admin_viewer())', t);
    execute format(
      'create policy "DeepSight viewers read-only delete" on public.%I as restrictive for delete to authenticated '
      || 'using (not public.is_admin_viewer())', t);
  end loop;
end $$;

-- ---------------------------------------------------------------------------
-- 7. Appointments: what a patient is allowed to change
-- ---------------------------------------------------------------------------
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
        and left(coalesce(new.time::text, ''), 5) = left(coalesce(old.proposed_new_time::text, ''), 5))
  ) then
    raise exception 'Only pending appointments can be moved. Ask your ophthalmologist to reschedule.';
  end if;

  return new;
end;
$$;

drop trigger if exists guard_appointment_changes on public.appointments;
create trigger guard_appointment_changes
  before insert or update on public.appointments
  for each row
  execute function public.guard_appointment_changes();

-- ---------------------------------------------------------------------------
-- 8. Messages: sender edits/deletes within 24h, receiver only marks read
-- ---------------------------------------------------------------------------
create or replace function public.guard_message_changes()
returns trigger
language plpgsql
security definer
set search_path = public
as $$
declare
  caller uuid := auth.uid();
begin
  if caller is null then
    return new;
  end if;

  if tg_op = 'INSERT' then
    if new.sender_id is distinct from caller then
      raise exception 'You can only send messages as yourself.';
    end if;
    return new;
  end if;

  if new.sender_id is distinct from old.sender_id or new.receiver_id is distinct from old.receiver_id then
    raise exception 'Message participants cannot be changed.';
  end if;

  if caller = old.sender_id then
    if (new.content is distinct from old.content
        or new.deleted_for_everyone is distinct from old.deleted_for_everyone)
       and old.created_at < now() - interval '24 hours' then
      raise exception 'Messages can only be edited or deleted within 24 hours.';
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

drop trigger if exists guard_message_changes on public.messages;
create trigger guard_message_changes
  before insert or update on public.messages
  for each row
  execute function public.guard_message_changes();

-- ---------------------------------------------------------------------------
-- 9. Eye-scan images: private bucket + storage policies
--    Path format used by the app: eye_scans/<patient_id>/<timestamp>_<type>.<ext>
-- ---------------------------------------------------------------------------
update storage.buckets set public = false where id = 'eye-scans';

drop policy if exists "DeepSight eye scans staff read" on storage.objects;
drop policy if exists "DeepSight eye scans patient read own" on storage.objects;
drop policy if exists "DeepSight eye scans doctor upload" on storage.objects;
drop policy if exists "DeepSight eye scans doctor delete own" on storage.objects;

create policy "DeepSight eye scans staff read" on storage.objects
  for select to authenticated
  using (
    bucket_id = 'eye-scans'
    and public.current_app_role() in ('ophthalmologist', 'admin')
    and public.is_active_account()
  );

create policy "DeepSight eye scans patient read own" on storage.objects
  for select to authenticated
  using (
    bucket_id = 'eye-scans'
    and (storage.foldername(name))[2] = auth.uid()::text
    and public.is_active_account()
  );

create policy "DeepSight eye scans doctor upload" on storage.objects
  for insert to authenticated
  with check (
    bucket_id = 'eye-scans'
    and public.current_app_role() = 'ophthalmologist'
    and public.is_active_account()
  );

create policy "DeepSight eye scans doctor delete own" on storage.objects
  for delete to authenticated
  using (bucket_id = 'eye-scans' and owner = auth.uid());

-- ---------------------------------------------------------------------------
-- 10. Anonymous visitors: no direct access to doctor records
-- ---------------------------------------------------------------------------
revoke select on public.ophthalmologists from anon;

-- Contact form: keep public inserts, but only sensible "new" enquiries.
do $$
begin
  if to_regclass('public.enquiries') is not null then
    drop policy if exists "Public can insert enquiries" on public.enquiries;
    drop policy if exists "DeepSight public enquiry insert" on public.enquiries;
    execute 'grant usage on schema public to anon, authenticated';
    execute 'grant insert on table public.enquiries to anon, authenticated';
    create policy "DeepSight public enquiry insert" on public.enquiries
      for insert to anon, authenticated
      with check (
        coalesce(status, 'new') = 'new'
        and char_length(coalesce(name, '')) between 2 and 200
        and char_length(coalesce(email, '')) between 3 and 320
        and char_length(coalesce(message, '')) between 1 and 5000
      );
  end if;
end $$;

-- ---------------------------------------------------------------------------
-- 10b. Doctors can read recovery logs for their own appointments
-- ---------------------------------------------------------------------------
do $$
begin
  if to_regclass('public.recovery_logs') is not null
     and exists (
       select 1 from information_schema.columns
       where table_schema = 'public' and table_name = 'recovery_logs' and column_name = 'appointment_id'
     ) then
    drop policy if exists "DeepSight doctors read recovery logs" on public.recovery_logs;
    create policy "DeepSight doctors read recovery logs" on public.recovery_logs
      for select to authenticated
      using (
        exists (
          select 1 from public.appointments a
          where a.id = recovery_logs.appointment_id
            and a.ophthalmologist_id = auth.uid()
        )
        or public.is_admin()
      );
  end if;
end $$;

-- ---------------------------------------------------------------------------
-- 10c. Booked slots: a time the doctor has proposed (awaiting the patient) is taken too
-- ---------------------------------------------------------------------------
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
  select distinct slot_time
  from (
    select left(trim(both from a.time::text), 5) as slot_time, a.scheduled_date, a.status
    from public.appointments a
    where a.ophthalmologist_id = p_ophthalmologist_id
      and a.time is not null
    union all
    select left(trim(both from a.proposed_new_time::text), 5), a.scheduled_date, a.status
    from public.appointments a
    where a.ophthalmologist_id = p_ophthalmologist_id
      and a.status = 'pending_approval'
      and a.proposed_new_time is not null
  ) s
  where lower(coalesce(s.status, '')) not in ('cancelled', 'rejected')
    and (s.scheduled_date at time zone 'Africa/Johannesburg')::date = p_day;
$$;

revoke all on function public.get_booked_appointment_times(uuid, date) from public;
grant execute on function public.get_booked_appointment_times(uuid, date) to authenticated;

-- ---------------------------------------------------------------------------
-- 10d. Patients only see approved, active ophthalmologists when booking
-- ---------------------------------------------------------------------------
create or replace function public.get_bookable_ophthalmologist_ids()
returns table (id uuid)
language sql
stable
security definer
set search_path = public
as $$
  select o.id
  from public.ophthalmologists o
  join public.profiles p on p.id = o.id
  where p.role = 'ophthalmologist'
    and coalesce(p.approval_status, 'approved') = 'approved'
    and lower(coalesce(p.status, 'active')) not in ('deactivated', 'inactive', 'suspended', 'disabled');
$$;

revoke all on function public.get_bookable_ophthalmologist_ids() from public, anon;
grant execute on function public.get_bookable_ophthalmologist_ids() to authenticated;

-- ---------------------------------------------------------------------------
-- 11. Realtime: live updates for appointments, scans, enquiries and feedback
-- ---------------------------------------------------------------------------
do $$
declare
  t text;
begin
  foreach t in array array['appointments', 'eye_scans', 'enquiries', 'feedback', 'messages', 'recovery_logs']
  loop
    if to_regclass('public.' || t) is not null
       and not exists (
         select 1 from pg_publication_tables
         where pubname = 'supabase_realtime' and schemaname = 'public' and tablename = t
       ) then
      begin
        execute format('alter publication supabase_realtime add table public.%I', t);
      exception
        when others then null;
      end;
    end if;
  end loop;
end $$;
