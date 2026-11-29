-- Fresh DeepSight Supabase installation only.
BEGIN;

INSERT INTO storage.buckets (
    id, name, public, file_size_limit, allowed_mime_types
)
VALUES (
    'eye-scans',
    'eye-scans',
    false,
    10485760,
    ARRAY['image/jpeg', 'image/jpg', 'image/png']
)
ON CONFLICT (id) DO UPDATE SET
    public = false,
    file_size_limit = EXCLUDED.file_size_limit,
    allowed_mime_types = EXCLUDED.allowed_mime_types;

CREATE POLICY "DeepSight eye scans patient read"
ON storage.objects
FOR SELECT TO authenticated
USING (
    bucket_id = 'eye-scans'
    AND public.current_app_role() = 'patient'
    AND public.is_active_account()
    AND EXISTS (
        SELECT 1 FROM public.eye_scans s
        WHERE s.image_path = storage.objects.name
        AND s.patient_id = auth.uid()
        AND s.status IS DISTINCT FROM 'discarded'
        AND COALESCE(s.ai_analysis->>'discarded', 'false') <> 'true'
        AND (
            lower(COALESCE(s.ai_analysis->>'condition', '')) <> 'not_eye'
            OR s.ai_analysis->>'clinician_confirmed_eye' = 'true'
            OR NULLIF(TRIM(s.diagnosis), '') IS NOT NULL
        )
    )
);

CREATE POLICY "DeepSight eye scans staff read"
ON storage.objects
FOR SELECT TO authenticated
USING (
    bucket_id = 'eye-scans'
    AND public.is_active_account()
    AND (
        (
            public.current_app_role() = 'ophthalmologist'
            AND owner = auth.uid()
        )
        OR (
            public.is_admin()
            AND EXISTS (
                SELECT 1 FROM public.eye_scans s
                WHERE s.image_path = storage.objects.name
            )
        )
    )
);

CREATE POLICY "DeepSight eye scans doctor upload"
ON storage.objects
FOR INSERT TO authenticated
WITH CHECK (
    bucket_id = 'eye-scans'
    AND public.current_app_role() = 'ophthalmologist'
    AND public.is_active_account()
    AND array_length(storage.foldername(name), 1) = 2
    AND (storage.foldername(name))[1] = 'eye_scans'
    AND EXISTS (
        SELECT 1 FROM public.appointments a
        WHERE a.ophthalmologist_id = auth.uid()
        AND COALESCE(a.patient_id, a.uid)::text =
            (storage.foldername(name))[2]
        AND a.status IN ('confirmed', 'completed')
    )
);

CREATE POLICY "DeepSight eye scans doctor delete own"
ON storage.objects
FOR DELETE TO authenticated
USING (
    bucket_id = 'eye-scans'
    AND owner = auth.uid()
    AND public.current_app_role() = 'ophthalmologist'
    AND public.is_active_account()
    AND NOT EXISTS (
        SELECT 1 FROM public.eye_scans s
        WHERE s.image_path = storage.objects.name
        AND (
            NULLIF(TRIM(s.diagnosis), '') IS NOT NULL
            OR s.status = 'reviewed'
            OR EXISTS (
                SELECT 1 FROM public.reports r
                WHERE r.eye_scan_id = s.id
            )
        )
    )
);

COMMIT;