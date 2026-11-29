BEGIN;

SET LOCAL search_path = public, extensions;

CREATE OR REPLACE FUNCTION public.guard_message_changes()
 RETURNS trigger
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO ''
AS $function$
DECLARE
    caller uuid := auth.uid();
    caller_role text;
    receiver_role text;
    patient_uuid uuid;
    doctor_uuid uuid;
    old_deleted uuid[];
    new_deleted uuid[];
BEGIN
    IF caller IS NULL THEN
        RETURN NEW;
    END IF;

    IF NOT public.is_active_account() THEN
        RAISE EXCEPTION 'An active account is required.';
    END IF;

    IF TG_OP = 'INSERT' THEN

        IF NEW.sender_id IS DISTINCT FROM caller THEN
            RAISE EXCEPTION 'You can only send messages as yourself.';
        END IF;

        IF NEW.receiver_id IS NULL
           OR NEW.receiver_id = caller THEN
            RAISE EXCEPTION 'Invalid message recipient.';
        END IF;

        caller_role := public.current_app_role();

        SELECT p.role
        INTO receiver_role
        FROM public.profiles p
        JOIN auth.users u ON u.id = p.id
        WHERE p.id = NEW.receiver_id
          AND p.status = 'active'
          AND p.approval_status = 'approved'
          AND u.email_confirmed_at IS NOT NULL;

        IF receiver_role IS NULL THEN
            RAISE EXCEPTION 'This recipient is unavailable.';
        END IF;

        IF caller_role = 'patient'
           AND receiver_role = 'ophthalmologist' THEN

            patient_uuid := caller;
            doctor_uuid := NEW.receiver_id;

        ELSIF caller_role = 'ophthalmologist'
           AND receiver_role = 'patient' THEN

            patient_uuid := NEW.receiver_id;
            doctor_uuid := caller;

        ELSE
            RAISE EXCEPTION 'This conversation is not permitted.';
        END IF;

        IF NOT EXISTS (
            SELECT 1
            FROM public.appointments a
            WHERE COALESCE(a.patient_id, a.uid) = patient_uuid
              AND a.ophthalmologist_id = doctor_uuid
              AND a.status IN ('confirmed', 'completed')
        ) THEN
            RAISE EXCEPTION 'An eligible appointment is required to send messages.';
        END IF;

        IF NEW.content IS NULL
           OR btrim(NEW.content) = ''
           OR NEW.content = '__DEEPSIGHT_DELETED__' THEN
            RAISE EXCEPTION 'Enter a valid message.';
        END IF;

        -- Replies must belong to the same conversation.
        IF NEW.reply_to_id IS NOT NULL
           AND NOT EXISTS (
               SELECT 1
               FROM public.messages m
               WHERE m.id = NEW.reply_to_id
               AND (
                   (m.sender_id = NEW.sender_id
                    AND m.receiver_id = NEW.receiver_id)
                   OR
                   (m.sender_id = NEW.receiver_id
                    AND m.receiver_id = NEW.sender_id)
               )
           ) THEN
            RAISE EXCEPTION 'Invalid message reply reference.';
        END IF;

        -- Server-controlled metadata.
        NEW.created_at := now();
        NEW.read := false;
        NEW.delivered := true;
        NEW.delivered_at := now();
        NEW.edited_at := NULL;
        NEW.deleted_at := NULL;
        NEW.deleted_for_everyone := false;
        NEW.deleted_for := ARRAY[]::uuid[];

        RETURN NEW;
    END IF;

    -- Protect permanent message fields.
    IF NEW.id IS DISTINCT FROM OLD.id
       OR NEW.sender_id IS DISTINCT FROM OLD.sender_id
       OR NEW.receiver_id IS DISTINCT FROM OLD.receiver_id
       OR NEW.created_at IS DISTINCT FROM OLD.created_at
       OR NEW.reply_to_id IS DISTINCT FROM OLD.reply_to_id
       OR NEW.delivered IS DISTINCT FROM OLD.delivered
       OR NEW.delivered_at IS DISTINCT FROM OLD.delivered_at THEN

        RAISE EXCEPTION 'Protected message fields cannot be changed.';
    END IF;

    IF caller <> OLD.sender_id
       AND caller <> OLD.receiver_id THEN
        RAISE EXCEPTION 'You are not part of this conversation.';
    END IF;

    -- Delete for me: users may only add themselves.
    old_deleted := COALESCE(
        OLD.deleted_for,
        ARRAY[]::uuid[]
    );

    new_deleted := COALESCE(
        NEW.deleted_for,
        ARRAY[]::uuid[]
    );

    IF NEW.deleted_for IS DISTINCT FROM OLD.deleted_for THEN

        IF NOT (
            new_deleted @> old_deleted
            AND new_deleted <@ array_append(old_deleted, caller)
            AND caller = ANY(new_deleted)
        ) THEN
            RAISE EXCEPTION 'You can only hide messages for yourself.';
        END IF;

        NEW.deleted_for := ARRAY(
            SELECT DISTINCT x
            FROM unnest(array_append(old_deleted, caller)) AS x
        );
    END IF;

    -- Only the receiver controls read receipts.
    IF caller = OLD.sender_id
       AND NEW.read IS DISTINCT FROM OLD.read THEN
        RAISE EXCEPTION 'Only the receiver can mark a message as read.';
    END IF;

    IF caller = OLD.receiver_id THEN

        IF NEW.read IS DISTINCT FROM OLD.read
           AND NEW.read IS DISTINCT FROM true THEN
            RAISE EXCEPTION 'Read receipts cannot be reversed.';
        END IF;

        IF NEW.content IS DISTINCT FROM OLD.content
           OR NEW.deleted_for_everyone IS DISTINCT FROM OLD.deleted_for_everyone
           OR NEW.edited_at IS DISTINCT FROM OLD.edited_at
           OR NEW.deleted_at IS DISTINCT FROM OLD.deleted_at THEN

            RAISE EXCEPTION 'Only the sender can edit or delete this message.';
        END IF;

        RETURN NEW;
    END IF;

    -- Deleted messages cannot be restored.
    IF COALESCE(OLD.deleted_for_everyone, false)
       OR OLD.content = '__DEEPSIGHT_DELETED__' THEN

        IF NEW.content IS DISTINCT FROM OLD.content
           OR NEW.deleted_for_everyone IS DISTINCT FROM OLD.deleted_for_everyone
           OR NEW.edited_at IS DISTINCT FROM OLD.edited_at
           OR NEW.deleted_at IS DISTINCT FROM OLD.deleted_at THEN

            RAISE EXCEPTION 'Deleted messages cannot be restored or edited.';
        END IF;

        RETURN NEW;
    END IF;

    -- Preserve the existing 15-minute restriction.
    IF NEW.content IS DISTINCT FROM OLD.content
       OR NEW.deleted_for_everyone IS DISTINCT FROM OLD.deleted_for_everyone
       OR NEW.edited_at IS DISTINCT FROM OLD.edited_at
       OR NEW.deleted_at IS DISTINCT FROM OLD.deleted_at THEN

        IF OLD.created_at IS NULL
           OR OLD.created_at < now() - interval '15 minutes' THEN

            RAISE EXCEPTION 'Messages can only be edited or deleted within 15 minutes.';
        END IF;

        IF COALESCE(NEW.deleted_for_everyone, false)
           OR NEW.content = '__DEEPSIGHT_DELETED__' THEN

            NEW.deleted_for_everyone := true;
            NEW.content := '__DEEPSIGHT_DELETED__';
            NEW.deleted_at := now();
            NEW.edited_at := OLD.edited_at;

        ELSIF NEW.content IS DISTINCT FROM OLD.content THEN

            IF NEW.content IS NULL OR btrim(NEW.content) = '' THEN
                RAISE EXCEPTION 'A message cannot be empty.';
            END IF;

            NEW.edited_at := now();
            NEW.deleted_at := OLD.deleted_at;
            NEW.deleted_for_everyone := OLD.deleted_for_everyone;

        ELSE
            RAISE EXCEPTION 'Message metadata cannot be changed directly.';
        END IF;
    END IF;

    RETURN NEW;
END;
$function$
;

CREATE OR REPLACE FUNCTION public.guard_recovery_log()
 RETURNS trigger
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO ''
AS $function$
DECLARE
    caller uuid := auth.uid();
    visit_patient uuid;
    visit_doctor uuid;
    visit_date date;
    visit_status text;
BEGIN
    IF caller IS NULL THEN
        RETURN NEW;
    END IF;

    IF NOT public.is_active_account()
       OR public.current_app_role() IS DISTINCT FROM 'patient' THEN

        RAISE EXCEPTION 'Only active patients can submit recovery updates.';
    END IF;

    IF NEW.patient_id IS DISTINCT FROM caller THEN
        RAISE EXCEPTION 'You can only submit your own recovery updates.';
    END IF;

    IF NEW.appointment_id IS NULL THEN
        RAISE EXCEPTION 'An appointment is required.';
    END IF;

    SELECT
        COALESCE(a.patient_id, a.uid),
        a.ophthalmologist_id,
        a.scheduled_date,
        a.status
    INTO
        visit_patient,
        visit_doctor,
        visit_date,
        visit_status
    FROM public.appointments a
    WHERE a.id = NEW.appointment_id;

    IF NOT FOUND
       OR visit_patient IS DISTINCT FROM caller THEN

        RAISE EXCEPTION 'This appointment is unavailable.';
    END IF;

    IF visit_doctor IS NULL
       OR NEW.ophthalmologist_id IS DISTINCT FROM visit_doctor THEN

        RAISE EXCEPTION 'Invalid ophthalmologist for this appointment.';
    END IF;

    IF visit_status IS DISTINCT FROM 'completed' THEN
        RAISE EXCEPTION 'Recovery updates require a completed appointment.';
    END IF;

    IF NEW.pain_level IS NULL
       OR NEW.pain_level NOT BETWEEN 1 AND 10 THEN

        RAISE EXCEPTION 'Pain level must be between 1 and 10.';
    END IF;

    IF NEW.date IS NULL
       OR visit_date IS NULL
       OR NEW.date < visit_date
       OR NEW.date > (now() AT TIME ZONE 'Africa/Johannesburg')::date THEN

        RAISE EXCEPTION 'Invalid recovery update date.';
    END IF;

    NEW.created_at := now();

    RETURN NEW;
END;
$function$
;

DROP TRIGGER IF EXISTS guard_recovery_log
         ON public.recovery_logs;

CREATE TRIGGER guard_recovery_log BEFORE INSERT ON public.recovery_logs FOR EACH ROW EXECUTE FUNCTION guard_recovery_log();

DROP POLICY IF EXISTS recovery_logs_insert
         ON public.recovery_logs;

         DROP POLICY IF EXISTS recovery_logs_select
         ON public.recovery_logs;

         DROP POLICY IF EXISTS "DeepSight doctors read recovery logs"
         ON public.recovery_logs;

CREATE POLICY recovery_logs_insert ON public.recovery_logs AS PERMISSIVE FOR INSERT TO authenticated WITH CHECK ((is_active_account() AND (current_app_role() = 'patient'::text) AND (patient_id = auth.uid())));

CREATE POLICY recovery_logs_select ON public.recovery_logs AS PERMISSIVE FOR SELECT TO authenticated USING ((is_active_account() AND (is_admin() OR ((current_app_role() = 'patient'::text) AND (patient_id = auth.uid())) OR ((current_app_role() = 'ophthalmologist'::text) AND (ophthalmologist_id = auth.uid()) AND (EXISTS ( SELECT 1
   FROM appointments a
  WHERE ((a.id = recovery_logs.appointment_id) AND (a.ophthalmologist_id = auth.uid()) AND (COALESCE(a.patient_id, a.uid) = recovery_logs.patient_id))))))));

REVOKE EXECUTE ON FUNCTION
         public.guard_message_changes()
         FROM PUBLIC, anon, authenticated;

         REVOKE EXECUTE ON FUNCTION
         public.guard_recovery_log()
         FROM PUBLIC, anon, authenticated;

         REVOKE UPDATE, DELETE
         ON public.recovery_logs
         FROM PUBLIC, anon, authenticated;

         REVOKE ALL PRIVILEGES
         ON public.messages, public.recovery_logs
         FROM anon;

COMMIT;
