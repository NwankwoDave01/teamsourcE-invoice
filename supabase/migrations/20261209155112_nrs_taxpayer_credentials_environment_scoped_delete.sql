
CREATE OR REPLACE FUNCTION public.nrs_delete_taxpayer_credentials(
  _company_id uuid,
  _environment text
)
RETURNS void
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path TO 'public', 'vault'
AS $function$
DECLARE
  v_api_key_secret_id uuid;
  v_api_secret_secret_id uuid;
BEGIN
  IF _company_id IS NULL THEN
    RAISE EXCEPTION 'company_id is required';
  END IF;

  IF _environment NOT IN ('sandbox', 'production') THEN
    RAISE EXCEPTION 'Unsupported NRS environment';
  END IF;

  SELECT api_key_secret_id, api_secret_secret_id
    INTO v_api_key_secret_id, v_api_secret_secret_id
  FROM public.nrs_taxpayer_credentials
  WHERE company_id = _company_id
    AND environment = _environment
  FOR UPDATE;

  DELETE FROM public.nrs_taxpayer_crypto
  WHERE company_id = _company_id
    AND environment = _environment;

  DELETE FROM public.nrs_taxpayer_credentials
  WHERE company_id = _company_id
    AND environment = _environment;

  -- Only remove Vault entries no longer referenced by either credential store.
  DELETE FROM vault.secrets s
  WHERE s.id IN (v_api_key_secret_id, v_api_secret_secret_id)
    AND s.id IS NOT NULL
    AND NOT EXISTS (
      SELECT 1
      FROM public.nrs_taxpayer_credentials tc
      WHERE tc.api_key_secret_id = s.id
         OR tc.api_secret_secret_id = s.id
    )
    AND NOT EXISTS (
      SELECT 1
      FROM public.nrs_credentials legacy
      WHERE legacy.api_key_secret_id = s.id
         OR legacy.api_secret_secret_id = s.id
         OR legacy.taxpayer_password_secret_id = s.id
    );
END;
$function$;

REVOKE ALL ON FUNCTION public.nrs_delete_taxpayer_credentials(uuid, text) FROM PUBLIC;
REVOKE ALL ON FUNCTION public.nrs_delete_taxpayer_credentials(uuid, text) FROM anon, authenticated;
GRANT EXECUTE ON FUNCTION public.nrs_delete_taxpayer_credentials(uuid, text) TO service_role;

-- Retire the unscoped company-wide taxpayer credential deletion entry point.
REVOKE ALL ON FUNCTION public.nrs_delete_taxpayer_credentials(uuid) FROM PUBLIC;
REVOKE ALL ON FUNCTION public.nrs_delete_taxpayer_credentials(uuid) FROM anon, authenticated, service_role;
