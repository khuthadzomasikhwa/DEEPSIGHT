create or replace function public.handle_new_user()
returns trigger
language plpgsql
security definer
set search_path = public
as $$
declare
  user_role text := lower(coalesce(new.raw_user_meta_data->>'role', 'patient'));
  display text := coalesce(
    nullif(trim(new.raw_user_meta_data->>'displayName'), ''),
    new.email
  );
begin
  insert into public.profiles (id, email, role, display_name, status, created_at, updated_at)
  values (
    new.id,
    new.email,
    user_role,
    display,
    'active',
    now(),
    now()
  )
  on conflict (id) do update
  set
    email = excluded.email,
    role = excluded.role,
    display_name = excluded.display_name,
    status = coalesce(public.profiles.status, 'active'),
    updated_at = now();

  if user_role = 'ophthalmologist' then
    insert into public.ophthalmologists (
      id,
      email,
      first_name,
      last_name,
      specialization,
      phone,
      created_at,
      updated_at
    )
    values (
      new.id,
      new.email,
      coalesce(new.raw_user_meta_data->>'firstNames', ''),
      coalesce(new.raw_user_meta_data->>'lastName', ''),
      coalesce(new.raw_user_meta_data->>'specialization', ''),
      coalesce(new.raw_user_meta_data->>'phone', ''),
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

-- Backup: allow a signed-in user to insert/update their own rows (if a session exists)
alter table if exists public.profiles enable row level security;
alter table if exists public.ophthalmologists enable row level security;

drop policy if exists "Users can insert own profile" on public.profiles;
create policy "Users can insert own profile"
  on public.profiles
  for insert
  to authenticated
  with check (auth.uid() = id);

drop policy if exists "Users can update own profile" on public.profiles;
create policy "Users can update own profile"
  on public.profiles
  for update
  to authenticated
  using (auth.uid() = id)
  with check (auth.uid() = id);

drop policy if exists "Users can select own profile" on public.profiles;
create policy "Users can select own profile"
  on public.profiles
  for select
  to authenticated
  using (auth.uid() = id);

drop policy if exists "Users can insert own ophthalmologist row" on public.ophthalmologists;
create policy "Users can insert own ophthalmologist row"
  on public.ophthalmologists
  for insert
  to authenticated
  with check (auth.uid() = id);

drop policy if exists "Users can update own ophthalmologist row" on public.ophthalmologists;
create policy "Users can update own ophthalmologist row"
  on public.ophthalmologists
  for update
  to authenticated
  using (auth.uid() = id)
  with check (auth.uid() = id);

drop policy if exists "Users can select own ophthalmologist row" on public.ophthalmologists;
create policy "Users can select own ophthalmologist row"
  on public.ophthalmologists
  for select
  to authenticated
  using (auth.uid() = id);
