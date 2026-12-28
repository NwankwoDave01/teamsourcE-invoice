ALTER TABLE public.nrs_submission_attempts
  ADD COLUMN IF NOT EXISTS request_payload jsonb;

COMMENT ON COLUMN public.nrs_submission_attempts.request_payload IS
  'Exact canonical JSON body sent to NRS validate/sign for this attempt. Contains taxpayer and buyer PII; access remains server-only unless an explicit restricted read policy is added.';

CREATE INDEX IF NOT EXISTS nrs_submission_attempts_company_created_idx
  ON public.nrs_submission_attempts (company_id, created_at DESC);

DO $$
BEGIN
  IF NOT EXISTS (
    SELECT 1
    FROM pg_constraint
    WHERE conrelid = 'public.nrs_submission_attempts'::regclass
      AND conname = 'nrs_submission_attempts_request_payload_object'
  ) THEN
    ALTER TABLE public.nrs_submission_attempts
      ADD CONSTRAINT nrs_submission_attempts_request_payload_object
      CHECK (request_payload IS NULL OR jsonb_typeof(request_payload) = 'object');
  END IF;
END
$$;
