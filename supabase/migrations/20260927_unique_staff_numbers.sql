-- DeepSight: each HPCSA registration number and each staff number belongs to one account.
-- Numbers are compared without spaces, dashes or letter case ("MP 0123456" = "mp0123456").
-- Only verified accounts hold a number (see 20260927_verified_accounts_only.sql), so an
-- abandoned sign-up never blocks the number.
--
-- Run once in Supabase Dashboard -> SQL Editor (after 20260927_verified_accounts_only.sql).

create or replace function public.normalize_identifier(p_value text)
returns text
language sql
immutable
as $$
  select nullif(upper(regexp_replace(coalesce(p_value, ''), '[^A-Za-z0-9]', '', 'g')), '');
$$;

-- Stop with a readable message if duplicates already exist.
do $$
declare
  dup text;
begin
  select string_agg(distinct registration_number, ', ') into dup
  from public.ophthalmologists o
  where public.normalize_identifier(o.registration_number) is not null
    and exists (
      select 1 from public.ophthalmologists x
      where x.id <> o.id
        and public.normalize_identifier(x.registration_number) = public.normalize_identifier(o.registration_number)
    );
  if dup is not null then
    raise exception 'These HPCSA numbers are used by more than one ophthalmologist: %. Fix them first, then run this again.', dup;
  end if;

  select string_agg(distinct staff_number, ', ') into dup
  from public.profiles p
  where public.normalize_identifier(p.staff_number) is not null
    and exists (
      select 1 from public.profiles x
      where x.id <> p.id
        and public.normalize_identifier(x.staff_number) = public.normalize_identifier(p.staff_number)
    );
  if dup is not null then
    raise exception 'These staff numbers are used by more than one account: %. Fix them first, then run this again.', dup;
  end if;
end;
$$;

create unique index if not exists ophthalmologists_registration_number_unique
  on public.ophthalmologists (public.normalize_identifier(registration_number))
  where public.normalize_identifier(registration_number) is not null;

create unique index if not exists profiles_staff_number_unique
  on public.profiles (public.normalize_identifier(staff_number))
  where public.normalize_identifier(staff_number) is not null;

-- Lets the sign-up forms show a clear message before the account is created.
create or replace function public.is_staff_identifier_taken(p_role text, p_value text)
returns boolean
language sql
stable
security definer
set search_path = public
as $$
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

revoke all on function public.is_staff_identifier_taken(text, text) from public;
grant execute on function public.is_staff_identifier_taken(text, text) to anon, authenticated;

-- Same sign-up check as before, plus the duplicate-number check.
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

  if user_role = 'ophthalmologist' then
    if nullif(trim(coalesce(meta->>'registrationNumber', '')), '') is null then
      raise exception 'A professional registration number is required.';
    end if;
    if exists (
      select 1 from public.ophthalmologists
      where id <> new.id
        and public.normalize_identifier(registration_number) = public.normalize_identifier(meta->>'registrationNumber')
    ) then
      raise exception 'This HPCSA registration number is already registered to another account.';
    end if;
  end if;

  if user_role = 'admin' then
    if nullif(trim(coalesce(meta->>'staffNumber', '')), '') is null then
      raise exception 'A staff number is required.';
    end if;
    if exists (
      select 1 from public.profiles
      where id <> new.id
        and public.normalize_identifier(staff_number) = public.normalize_identifier(meta->>'staffNumber')
    ) then
      raise exception 'This staff number is already registered to another account.';
    end if;
  end if;

  new.raw_user_meta_data := (meta - 'registrationCode' - 'registeredWithCode' - 'adminRole')
    || jsonb_build_object('role', user_role);
  return new;
end;
$$;
