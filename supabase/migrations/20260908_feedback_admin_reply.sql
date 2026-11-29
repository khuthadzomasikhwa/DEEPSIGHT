-- Lets an admin reply to patient feedback, and lets the patient read that reply.
alter table public.feedback
  add column if not exists admin_reply text,
  add column if not exists replied_at timestamptz;
