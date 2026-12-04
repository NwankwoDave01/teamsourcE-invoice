
ALTER TABLE public.companies
  DROP COLUMN IF EXISTS nrs_api_key,
  DROP COLUMN IF EXISTS nrs_api_secret,
  DROP COLUMN IF EXISTS nrs_portal_password;

COMMENT ON TABLE public.companies IS
  'Company profile and non-secret NRS configuration. NRS API credentials are stored in Supabase Vault and referenced through restricted server-side credential tables.';
;
