ALTER TABLE public.messages
  ADD COLUMN IF NOT EXISTS delivered boolean DEFAULT true,
  ADD COLUMN IF NOT EXISTS delivered_at timestamptz,
  ADD COLUMN IF NOT EXISTS edited_at timestamptz,
  ADD COLUMN IF NOT EXISTS deleted_for_everyone boolean DEFAULT false,
  ADD COLUMN IF NOT EXISTS deleted_for uuid[] DEFAULT '{}',
  ADD COLUMN IF NOT EXISTS deleted_at timestamptz,
  ADD COLUMN IF NOT EXISTS reply_to_id uuid REFERENCES public.messages(id) ON DELETE SET NULL;

CREATE INDEX IF NOT EXISTS messages_receiver_unread_idx
  ON public.messages (receiver_id)
  WHERE COALESCE(read, false) = false
    AND COALESCE(deleted_for_everyone, false) = false;

CREATE INDEX IF NOT EXISTS messages_reply_to_idx
  ON public.messages (reply_to_id)
  WHERE reply_to_id IS NOT NULL;
