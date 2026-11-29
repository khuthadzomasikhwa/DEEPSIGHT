-- DeepSight: exactly one Super Admin.
-- The first admin to sign up becomes the Super Admin (see handle_new_user); every other
-- admin is a read-only Viewer and nobody can be promoted. The Super Admin account cannot
-- be deactivated, rejected or demoted from the app.
-- To hand over the role later, run in the SQL editor (demote first, then promote):
--   update public.profiles set admin_role = 'viewer' where admin_role = 'super_admin';
--   update public.profiles set admin_role = 'super_admin', approval_status = 'approved', status = 'active'
--   where email = 'new.super.admin@example.com';

do $$
begin
  if (select count(*) from public.profiles where admin_role = 'super_admin') > 1 then
    raise exception 'More than one Super Admin exists. Set the extra ones to viewer first: update public.profiles set admin_role = ''viewer'' where email = ''...'';';
  end if;
end;
$$;

create or replace function public.enforce_single_super_admin()
returns trigger
language plpgsql
security definer
set search_path = public
as $$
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

drop trigger if exists enforce_single_super_admin on public.profiles;
create trigger enforce_single_super_admin
  before insert or update on public.profiles
  for each row
  execute function public.enforce_single_super_admin();

create unique index if not exists profiles_single_super_admin
  on public.profiles ((true))
  where admin_role = 'super_admin';
