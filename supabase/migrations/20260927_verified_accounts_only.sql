-- DeepSight: only verified accounts exist in the app.
--
-- * profiles / patients / ophthalmologists are created when the email is verified,
--   not at sign-up, so unverified sign-ups never appear anywhere in DeepSight.
-- * Signing up again with an email that was never verified replaces the old attempt
--   (no "email already registered" error).
-- * Unverified sign-ups older than 24 hours are deleted.
-- * The registration-code check also runs when an unverified sign-up is repeated,
--   so a second attempt cannot switch role without a valid code.
--
-- Run once in Supabase Dashboard -> SQL Editor (after 20260927_security_and_fixes.sql
-- and 20260927_single_super_admin.sql).

-- ---------------------------------------------------------------------------
-- 1. Removing unverified sign-ups
-- ---------------------------------------------------------------------------
create or replace function public.purge_unverified_user(p_user_id uuid)
returns void
language plpgsql
security definer
set search_path = public, auth
as $$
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
$$;

revoke all on function public.purge_unverified_user(uuid) from public, anon, authenticated;

create or replace function public.purge_stale_unverified_signups()
returns integer
language plpgsql
security definer
set search_path = public, auth
as $$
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

revoke all on function public.purge_stale_unverified_signups() from public, anon, authenticated;

-- Called by the sign-up forms just before signUp. Only ever removes an account that was
-- never verified, so a real (verified) account can never be affected.
create or replace function public.release_unverified_signup(p_email text)
returns void
language plpgsql
security definer
set search_path = public, auth
as $$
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

revoke all on function public.release_unverified_signup(text) from public;
revoke all on function public.release_unverified_signup(text) from public, anon, authenticated;

-- ---------------------------------------------------------------------------
-- 2. Create the DeepSight rows on verification instead of at sign-up
-- ---------------------------------------------------------------------------
drop trigger if exists on_auth_user_created on auth.users;
create trigger on_auth_user_created
  after insert on auth.users
  for each row
  when (new.email_confirmed_at is not null)
  execute function public.handle_new_user();

drop trigger if exists on_auth_user_confirmed on auth.users;
create trigger on_auth_user_confirmed
  after update on auth.users
  for each row
  when (old.email_confirmed_at is null and new.email_confirmed_at is not null)
  execute function public.handle_new_user();

-- A repeated sign-up for an unverified email updates the existing auth user instead of
-- inserting one, so run the same registration-code check then too.
drop trigger if exists before_auth_user_resignup on auth.users;
create trigger before_auth_user_resignup
  before update on auth.users
  for each row
  when (
    old.email_confirmed_at is null
    and new.email_confirmed_at is null
    and new.raw_user_meta_data is distinct from old.raw_user_meta_data
  )
  execute function public.validate_signup_metadata();

-- ---------------------------------------------------------------------------
-- 3. Tidy up what already exists
-- ---------------------------------------------------------------------------
-- Existing unverified sign-ups lose their early rows; they are recreated on verification.
do $$
declare
  t text;
begin
  foreach t in array array['patients', 'ophthalmologists'] loop
    if to_regclass('public.' || t) is not null then
      execute format(
        'delete from public.%I where id in (select id from auth.users where email_confirmed_at is null)', t
      );
    end if;
  end loop;
  delete from public.profiles
  where id in (select id from auth.users where email_confirmed_at is null);
end;
$$;

select public.purge_stale_unverified_signups() as stale_unverified_signups_removed;

-- Optional hourly clean-up (only if the pg_cron extension is enabled under
-- Database -> Extensions). Without it, clean-up still happens whenever someone signs up.
do $$
begin
  if exists (select 1 from pg_extension where extname = 'pg_cron') then
    perform cron.schedule(
      'deepsight-purge-unverified',
      '0 * * * *',
      'select public.purge_stale_unverified_signups();'
    );
  end if;
end;
$$;
