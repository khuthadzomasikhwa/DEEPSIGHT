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
  first_names text := coalesce(
    nullif(trim(new.raw_user_meta_data->>'firstNames'), ''),
    nullif(trim(new.raw_user_meta_data->>'firstName'), ''),
    ''
  );
  last_name text := coalesce(
    nullif(trim(new.raw_user_meta_data->>'lastName'), ''),
    ''
  );
  admin_role_val text := nullif(trim(new.raw_user_meta_data->>'adminRole'), '');
  dob date := null;
begin
  begin
    if nullif(trim(coalesce(new.raw_user_meta_data->>'dateOfBirth', '')), '') is not null then
      dob := (new.raw_user_meta_data->>'dateOfBirth')::date;
    end if;
  exception
    when others then
      dob := null;
  end;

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

  if user_role = 'admin' and admin_role_val is not null then
    begin
      update public.profiles
      set admin_role = admin_role_val, updated_at = now()
      where id = new.id;
    exception
      when undefined_column then
        null;
    end;
  end if;

  if user_role = 'ophthalmologist' then
    insert into public.ophthalmologists (
      id, email, first_name, last_name, specialization, phone, created_at, updated_at
    )
    values (
      new.id,
      new.email,
      first_names,
      last_name,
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

  elsif user_role = 'patient' then
    insert into public.patients (
      id, email, title, initials, first_name, last_name,
      phone, address, date_of_birth, gender, created_at, updated_at
    )
    values (
      new.id,
      new.email,
      coalesce(new.raw_user_meta_data->>'title', ''),
      coalesce(new.raw_user_meta_data->>'initials', ''),
      first_names,
      last_name,
      coalesce(new.raw_user_meta_data->>'phone', ''),
      coalesce(new.raw_user_meta_data->>'address', ''),
      dob,
      coalesce(nullif(new.raw_user_meta_data->>'gender', ''), 'prefer-not-to-say'),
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
