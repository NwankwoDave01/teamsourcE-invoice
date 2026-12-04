ALTER TABLE public.nrs_credentials
  ADD COLUMN IF NOT EXISTS verified boolean NOT NULL DEFAULT false,
  ADD COLUMN IF NOT EXISTS verified_at timestamptz,
  ADD COLUMN IF NOT EXISTS last_verification_error text;

ALTER TABLE public.nrs_credentials
  ALTER COLUMN api_key_secret_id DROP NOT NULL,
  ALTER COLUMN api_secret_secret_id DROP NOT NULL,
  ALTER COLUMN taxpayer_password_secret_id DROP NOT NULL;

CREATE OR REPLACE FUNCTION public.nrs_set_verification(
  p_company_id uuid,
  p_verified boolean,
  p_error text DEFAULT NULL
)
RETURNS void
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = public
AS $$
BEGIN
  UPDATE public.nrs_credentials
  SET verified = p_verified,
      verified_at = CASE WHEN p_verified THEN now() ELSE NULL END,
      last_verification_error = CASE WHEN p_verified THEN NULL ELSE NULLIF(left(coalesce(p_error, ''), 1000), '') END,
      updated_at = now()
  WHERE company_id = p_company_id;
END;
$$;

REVOKE ALL ON FUNCTION public.nrs_set_verification(uuid,boolean,text) FROM PUBLIC, anon, authenticated;
GRANT EXECUTE ON FUNCTION public.nrs_set_verification(uuid,boolean,text) TO service_role;;
