ALTER TABLE public.invoices
  ADD COLUMN IF NOT EXISTS nrs_auth_token text,
  ADD COLUMN IF NOT EXISTS nrs_clearance_status text,
  ADD COLUMN IF NOT EXISTS nrs_clearance_token text,
  ADD COLUMN IF NOT EXISTS nrs_response_payload jsonb;

COMMENT ON COLUMN public.invoices.nrs_auth_token IS 'Server-side NRS session token metadata; never expose through frontend queries.';
COMMENT ON COLUMN public.invoices.nrs_clearance_status IS 'NRS clearance/transmission status returned by NRS.';
COMMENT ON COLUMN public.invoices.nrs_clearance_token IS 'NRS clearance token/CSID returned by NRS when available.';
COMMENT ON COLUMN public.invoices.nrs_response_payload IS 'Sanitized NRS submission/clearance response retained for audit and troubleshooting.';;
