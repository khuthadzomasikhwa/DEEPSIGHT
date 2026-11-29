# DeepSight Database Installation

DeepSight is an academic clinic simulation and research
prototype. It is not a clinically validated medical system.
Use synthetic demonstration records only.

## Installation status

This installation package was reconstructed from the
project's database schema and security configuration.

A fresh installation has not yet been independently tested.
Passing the verification queries does not establish complete
application security or functionality.

## Requirements

- A new, dedicated Supabase project.
- PostgreSQL 17-compatible Supabase environment.
- Supabase Authentication, Storage and Realtime.
- Access to the Supabase SQL Editor.

Never execute the installation baseline against an existing
DeepSight database or a database containing valuable records.

## Installation order

Execute the following files individually, in order,
using the SQL Editor of the new project:

1. `01_database_schema.sql`
2. `02_authentication.sql`
3. `03_storage.sql`
4. `04_realtime.sql`
5. `05_verify_installation.sql`

Stop if any installation step fails.

All verification results should return `passed = true`.
Investigate any failed check before using the application.

Do not execute the historical migrations after installing
this baseline. They are retained for development history.

## Authentication configuration

In the Supabase dashboard:

- Enable email and password authentication.
- Enable email confirmation.
- Configure the application Site URL.
- Configure allowed authentication redirect URLs.
- Configure the supplied email templates.
- Configure your own SMTP provider if required.
- Keep SMTP credentials outside the repository.

The authentication installation generates random staff
registration codes inside the private database schema.

Retrieve these codes privately using the SQL Editor:

```sql
SELECT key, value
FROM private.app_settings
WHERE key IN (
    'admin_registration_code',
    'ophthalmologist_registration_code'
);
```

Never publish the results or include the codes in screenshots.

Register and verify the intended first administrator before
sharing registration access. Subsequent staff accounts must
follow the application's approval workflow.

## Storage

The `eye-scans` bucket is private and permits JPEG and PNG
images up to 10 MiB.

Access is controlled through Storage policies and signed URLs.

No patient images are included in this installation.

## Realtime

Realtime is configured for appointments, eye scans, reports,
messages, feedback, enquiries and recovery logs.

The unused typing-status table is not published.

## Application configuration

Copy the frontend and backend environment examples and
supply your own Supabase project URL and public client key.

Configure the Groq API key on the backend only, if required.

Do not expose service-role keys, database passwords,
registration codes or SMTP credentials.

## Known limitations

- Fresh database installation and end-to-end testing remain
  outstanding.
- Scheduled cleanup of unverified accounts is not configured.
- Existing appointment reservations prevent duplicate start
  times but do not guarantee that appointment durations
  never overlap.
- Historical doctor-patient relationships retain access
  to relevant records.
- The existing messaging model requires further integrity
  and access-control testing.
- Default privileges for platform-managed database roles
  are not modified by this installation.
- The installation does not include trained model weights,
  datasets, patient records or existing Storage objects.

This project is not intended for real patient information
or clinical deployment.