BEGIN;

DROP POLICY IF EXISTS appointments_insert
ON public.appointments;

CREATE POLICY appointments_insert
ON public.appointments
AS PERMISSIVE
FOR INSERT TO authenticated
WITH CHECK (
    public.is_active_account()
    AND (
        (
            public.current_app_role() = 'patient'
            AND auth.uid() = patient_id
            AND (uid IS NULL OR uid = auth.uid())
        )
        OR public.is_admin()
    )
);

DO $$
DECLARE
    definition text;
    updated_definition text;
BEGIN
    SELECT pg_get_functiondef(
        'public.guard_appointment_ownership()'::regprocedure
    ) INTO definition;

    IF position(
        'Doctors cannot create appointments.'
        IN definition
    ) = 0 THEN

        updated_definition := replace(
            definition,
            'IF TG_OP = ''INSERT'' THEN',
            'IF TG_OP = ''INSERT'' THEN
            IF public.current_app_role() = ''ophthalmologist'' THEN
                RAISE EXCEPTION ''Doctors cannot create appointments.'';
            END IF;'
        );

        IF updated_definition = definition THEN
            RAISE EXCEPTION 'Expected trigger code not found.';
        END IF;

        EXECUTE updated_definition;
    END IF;
END;
$$;

REVOKE EXECUTE
ON FUNCTION public.guard_appointment_ownership()
FROM PUBLIC, anon, authenticated;

COMMIT;
