-- Allow the public Contact form to insert enquiries.

alter table if exists public.enquiries enable row level security;

drop policy if exists "Public can insert enquiries" on public.enquiries;
create policy "Public can insert enquiries"
  on public.enquiries
  for insert
  to anon, authenticated
  with check (true);

grant usage on schema public to anon, authenticated;
grant insert on table public.enquiries to anon, authenticated;

alter table if exists public.enquiries
  add column if not exists subject text;

alter table if exists public.enquiries
  add column if not exists status text default 'new';

alter table if exists public.enquiries
  add column if not exists created_at timestamptz default now();
