-- Restore public Contact form inserts.
-- Safe to rerun in Supabase Dashboard -> SQL Editor.

grant usage on schema public to anon, authenticated;
grant insert on table public.enquiries to anon, authenticated;

alter table public.enquiries enable row level security;

drop policy if exists "Public can insert enquiries" on public.enquiries;
drop policy if exists "DeepSight public enquiry insert" on public.enquiries;

create policy "DeepSight public enquiry insert"
  on public.enquiries
  for insert
  to anon, authenticated
  with check (
    coalesce(status, 'new') = 'new'
    and char_length(coalesce(name, '')) between 2 and 200
    and char_length(coalesce(email, '')) between 3 and 320
    and char_length(coalesce(message, '')) between 1 and 5000
  );
