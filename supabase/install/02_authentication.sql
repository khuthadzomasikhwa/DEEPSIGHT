-- DeepSight authentication setup.
-- Fresh Supabase installation only.
BEGIN;

INSERT INTO private.app_settings (key, value)
VALUES
(
    'ophthalmologist_registration_code',
    'DOCTOR-' ||
    replace(gen_random_uuid()::text, '-', '') ||
    replace(gen_random_uuid()::text, '-', '')
),
(
    'admin_registration_code',
    'ADMIN-' ||
    replace(gen_random_uuid()::text, '-', '') ||
    replace(gen_random_uuid()::text, '-', '')
)
ON CONFLICT (key) DO NOTHING;

DROP TRIGGER IF EXISTS before_auth_user_created
ON auth.users;

CREATE TRIGGER before_auth_user_created
BEFORE INSERT ON auth.users
FOR EACH ROW
EXECUTE FUNCTION public.validate_signup_metadata();

DROP TRIGGER IF EXISTS before_auth_user_resignup
ON auth.users;

CREATE TRIGGER before_auth_user_resignup
BEFORE UPDATE ON auth.users
FOR EACH ROW
WHEN (
    OLD.email_confirmed_at IS NULL
    AND NEW.email_confirmed_at IS NULL
    AND NEW.raw_user_meta_data
        IS DISTINCT FROM OLD.raw_user_meta_data
)
EXECUTE FUNCTION public.validate_signup_metadata();

DROP TRIGGER IF EXISTS on_auth_user_created
ON auth.users;

CREATE TRIGGER on_auth_user_created
AFTER INSERT ON auth.users
FOR EACH ROW
EXECUTE FUNCTION public.handle_new_user();

DROP TRIGGER IF EXISTS on_auth_user_confirmed
ON auth.users;

CREATE TRIGGER on_auth_user_confirmed
AFTER UPDATE ON auth.users
FOR EACH ROW
WHEN (
    OLD.email_confirmed_at IS NULL
    AND NEW.email_confirmed_at IS NOT NULL
)
EXECUTE FUNCTION public.handle_new_user();

COMMIT;
