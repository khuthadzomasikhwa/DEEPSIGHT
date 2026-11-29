-- Read-only installation checks.
-- Every passed value should be true.

SELECT 'Required tables exist' AS check_name,
(
    SELECT count(*) = 13
    FROM information_schema.tables
    WHERE table_schema = 'public'
    AND table_name IN (
        'announcements', 'appointments', 'beneficiaries',
        'enquiries', 'eye_scans', 'feedback', 'messages',
        'ophthalmologists', 'patients', 'profiles',
        'recovery_logs', 'reports', 'typing_status'
    )
) AS passed

UNION ALL

SELECT 'Row level security enabled',
NOT EXISTS (
    SELECT 1 FROM pg_class c
    JOIN pg_namespace n ON n.oid = c.relnamespace
    WHERE n.nspname IN ('public', 'private')
    AND c.relkind = 'r'
    AND NOT c.relrowsecurity
)

UNION ALL

SELECT 'Private storage configured',
EXISTS (
    SELECT 1 FROM storage.buckets
    WHERE id = 'eye-scans'
    AND public = false
    AND file_size_limit = 10485760
)

UNION ALL

SELECT 'Storage policies installed',
(
    SELECT count(*) = 4
    FROM pg_policies
    WHERE schemaname = 'storage'
    AND tablename = 'objects'
    AND policyname IN (
        'DeepSight eye scans patient read',
        'DeepSight eye scans staff read',
        'DeepSight eye scans doctor upload',
        'DeepSight eye scans doctor delete own'
    )
)

UNION ALL

SELECT 'Registration codes generated',
(
    SELECT count(*) = 2
    FROM private.app_settings
    WHERE key IN (
        'admin_registration_code',
        'ophthalmologist_registration_code'
    )
    AND length(value) >= 64
)

UNION ALL

SELECT 'Authentication triggers enabled',
(
    SELECT count(*) = 4
    FROM pg_trigger
    WHERE tgrelid = 'auth.users'::regclass
    AND tgenabled = 'O'
    AND tgname IN (
        'before_auth_user_created',
        'before_auth_user_resignup',
        'on_auth_user_created',
        'on_auth_user_confirmed'
    )
)

UNION ALL

SELECT 'Appointment reservation table exists',
to_regclass('private.appointment_slot_reservations') IS NOT NULL

UNION ALL

SELECT 'Anonymous profile access blocked',
NOT has_table_privilege('anon', 'public.profiles', 'SELECT')

UNION ALL

SELECT 'Client profile creation blocked',
NOT has_table_privilege('authenticated', 'public.profiles', 'INSERT')
AND NOT has_table_privilege('anon', 'public.profiles', 'INSERT')

UNION ALL

SELECT 'Physical message deletion blocked',
NOT has_table_privilege('authenticated', 'public.messages', 'DELETE')
AND NOT has_table_privilege('anon', 'public.messages', 'DELETE')

UNION ALL

SELECT 'Unsafe cleanup RPC blocked',
NOT has_function_privilege(
    'anon', 'public.release_unverified_signup(text)', 'EXECUTE'
)
AND NOT has_function_privilege(
    'authenticated', 'public.release_unverified_signup(text)', 'EXECUTE'
)

UNION ALL

SELECT 'Private schema inaccessible to clients',
NOT has_schema_privilege('anon', 'private', 'USAGE')
AND NOT has_schema_privilege('authenticated', 'private', 'USAGE')

UNION ALL

SELECT 'Dangerous table privileges blocked',
NOT EXISTS (
    SELECT 1
    FROM pg_class c
    JOIN pg_namespace n ON n.oid = c.relnamespace
    CROSS JOIN (
        VALUES ('anon'), ('authenticated')
    ) AS roles(role_name)
    WHERE n.nspname = 'public'
    AND c.relkind = 'r'
    AND (
        has_table_privilege(roles.role_name, c.oid, 'TRUNCATE')
        OR has_table_privilege(roles.role_name, c.oid, 'TRIGGER')
        OR has_table_privilege(roles.role_name, c.oid, 'REFERENCES')
        OR has_table_privilege(roles.role_name, c.oid, 'MAINTAIN')
    )
)

UNION ALL

SELECT 'Realtime tables configured',
(
    SELECT count(*) = 7
    FROM pg_publication_tables
    WHERE pubname = 'supabase_realtime'
    AND schemaname = 'public'
    AND tablename IN (
        'appointments', 'eye_scans', 'reports',
        'messages', 'feedback', 'enquiries',
        'recovery_logs'
    )
)

UNION ALL

SELECT 'Unused typing status excluded',
NOT EXISTS (
    SELECT 1 FROM pg_publication_tables
    WHERE pubname = 'supabase_realtime'
    AND schemaname = 'public'
    AND tablename = 'typing_status'
);