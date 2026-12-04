ALTER TABLE public.invoices
  DROP COLUMN IF EXISTS nrs_clearance_status,
  DROP COLUMN IF EXISTS nrs_clearance_token,
  DROP COLUMN IF EXISTS nrs_response_payload;;
