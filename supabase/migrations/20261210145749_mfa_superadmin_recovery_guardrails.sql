-- A target account can never be one of the two recovery administrators.
-- When too few independent administrators exist, the attempt is audited and
-- blocked rather than permitting one-person or self-service factor deletion.
ALTER TABLE public.mfa_recovery_requests
  DROP CONSTRAINT IF EXISTS mfa_recovery_requests_status_check;

ALTER TABLE public.mfa_recovery_requests
  ADD CONSTRAINT mfa_recovery_requests_status_check
  CHECK (status IN ('pending', 'approved', 'completed', 'expired', 'failed', 'blocked'));

ALTER TABLE public.mfa_recovery_requests
  DROP CONSTRAINT IF EXISTS mfa_recovery_request_actors_distinct;

ALTER TABLE public.mfa_recovery_requests
  ADD CONSTRAINT mfa_recovery_request_actors_distinct
  CHECK (requested_by <> target_user_id AND (approved_by IS NULL OR approved_by <> target_user_id));
