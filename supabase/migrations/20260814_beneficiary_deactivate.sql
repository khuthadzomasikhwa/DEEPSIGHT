alter table public.beneficiaries
  add column if not exists is_active boolean not null default true;

update public.beneficiaries
set is_active = true
where is_active is null;
