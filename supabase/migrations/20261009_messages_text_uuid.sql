-- Fix chat send: operator does not exist: text = uuid
-- messages.sender_id and receiver_id are TEXT, but ids everywhere else are UUID.
-- A foreign key / RLS check then compares text = uuid and the insert fails.
-- Paste this whole file into Supabase -> SQL Editor -> Run, then send a chat message again.

DO $$
DECLARE
  rec record;
BEGIN
  IF to_regclass('public.messages') IS NULL THEN
    RAISE EXCEPTION 'public.messages does not exist';
  END IF;

  FOR rec IN
    SELECT conname
    FROM pg_constraint
    WHERE conrelid = 'public.messages'::regclass
      AND contype = 'f'
  LOOP
    EXECUTE format('ALTER TABLE public.messages DROP CONSTRAINT IF EXISTS %I', rec.conname);
  END LOOP;

  FOR rec IN
    SELECT policyname
    FROM pg_policies
    WHERE schemaname = 'public' AND tablename = 'messages'
  LOOP
    EXECUTE format('DROP POLICY IF EXISTS %I ON public.messages', rec.policyname);
  END LOOP;
END $$;

DO $$
BEGIN
  IF EXISTS (
    SELECT 1 FROM information_schema.columns
    WHERE table_schema = 'public' AND table_name = 'messages'
      AND column_name = 'sender_id' AND data_type IN ('text', 'character varying')
  ) THEN
    ALTER TABLE public.messages
      ALTER COLUMN sender_id TYPE uuid
      USING NULLIF(btrim(sender_id::text), '')::uuid;
  END IF;

  IF EXISTS (
    SELECT 1 FROM information_schema.columns
    WHERE table_schema = 'public' AND table_name = 'messages'
      AND column_name = 'receiver_id' AND data_type IN ('text', 'character varying')
  ) THEN
    ALTER TABLE public.messages
      ALTER COLUMN receiver_id TYPE uuid
      USING NULLIF(btrim(receiver_id::text), '')::uuid;
  END IF;
END $$;

ALTER TABLE public.messages
  ALTER COLUMN sender_id SET NOT NULL,
  ALTER COLUMN receiver_id SET NOT NULL,
  ALTER COLUMN content SET NOT NULL;

ALTER TABLE public.messages ENABLE ROW LEVEL SECURITY;

CREATE POLICY messages_select_participants
  ON public.messages
  FOR SELECT
  TO authenticated
  USING (sender_id = auth.uid() OR receiver_id = auth.uid());

CREATE POLICY messages_insert_own
  ON public.messages
  FOR INSERT
  TO authenticated
  WITH CHECK (sender_id = auth.uid());

CREATE POLICY messages_update_own
  ON public.messages
  FOR UPDATE
  TO authenticated
  USING (sender_id = auth.uid() OR receiver_id = auth.uid())
  WITH CHECK (sender_id = auth.uid() OR receiver_id = auth.uid());

CREATE POLICY messages_delete_own
  ON public.messages
  FOR DELETE
  TO authenticated
  USING (sender_id = auth.uid());

GRANT SELECT, INSERT, UPDATE, DELETE ON public.messages TO authenticated;
