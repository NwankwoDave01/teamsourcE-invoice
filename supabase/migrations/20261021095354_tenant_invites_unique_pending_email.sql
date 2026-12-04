
-- This app's auth/session model intentionally uses one active tenant per login.
-- Prevent ambiguous email-based invitation acceptance across multiple tenants.
UPDATE public.company_invitations
SET status = 'revoked'
WHERE status = 'pending' AND expires_at <= now();

DROP INDEX IF EXISTS public.company_invitations_pending_email_company_uidx;
CREATE UNIQUE INDEX IF NOT EXISTS company_invitations_one_pending_per_email_uidx
  ON public.company_invitations (lower(email))
  WHERE status = 'pending';
;
