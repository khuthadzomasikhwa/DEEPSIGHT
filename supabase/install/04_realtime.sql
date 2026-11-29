-- Fresh DeepSight Supabase installation only.
BEGIN;

DO $$
DECLARE
    table_name text;
BEGIN
    FOREACH table_name IN ARRAY ARRAY[
        'appointments',
        'eye_scans',
        'reports',
        'messages',
        'feedback',
        'enquiries',
        'recovery_logs'
    ]
    LOOP
        IF NOT EXISTS (
            SELECT 1
            FROM pg_publication_tables p
            WHERE p.pubname = 'supabase_realtime'
            AND p.schemaname = 'public'
            AND p.tablename = table_name
        ) THEN
            EXECUTE format(
                'ALTER PUBLICATION supabase_realtime ADD TABLE public.%I',
                table_name
            );
        END IF;
    END LOOP;
END;
$$;

COMMIT;