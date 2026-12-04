CREATE OR REPLACE FUNCTION public.nrs_store_taxpayer_secret(
  _company_id uuid,
  _environment text,
  _kind text,
  _value text
)
RETURNS void
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = public, vault
AS $$
DECLARE
  v_old_secret_id uuid;
  v_new_secret_id uuid;
  v_name text;
  v_description text;
BEGIN
  IF _company_id IS NULL OR _value IS NULL OR btrim(_value) = '' THEN
    RAISE EXCEPTION 'Invalid taxpayer credential input';
  END IF;
  IF _environment NOT IN ('sandbox','production') THEN
    RAISE EXCEPTION 'Unsupported NRS environment';
  END IF;
  IF _kind NOT IN ('api_key','api_secret') THEN
    RAISE EXCEPTION 'Unsupported taxpayer credential type';
  END IF;

  v_name := format('nrs:taxpayer:%s:%s:%s', _company_id, _environment, _kind);
  v_description := format('NRS taxpayer %s %s', _environment, replace(_kind, '_', ' '));

  INSERT INTO public.nrs_taxpayer_credentials(company_id, environment)
  VALUES (_company_id, _environment)
  ON CONFLICT (company_id, environment) DO NOTHING;

  SELECT CASE _kind
    WHEN 'api_key' THEN api_key_secret_id
    ELSE api_secret_secret_id
  END
  INTO v_old_secret_id
  FROM public.nrs_taxpayer_credentials
  WHERE company_id = _company_id
    AND environment = _environment
  FOR UPDATE;

  -- Rotate by creating a fresh Vault secret and repointing the reference.
  v_new_secret_id := vault.create_secret(
    btrim(_value),
    v_name,
    v_description,
    NULL
  );

  UPDATE public.nrs_taxpayer_credentials
  SET api_key_secret_id = CASE
        WHEN _kind = 'api_key' THEN v_new_secret_id
        ELSE api_key_secret_id
      END,
      api_secret_secret_id = CASE
        WHEN _kind = 'api_secret' THEN v_new_secret_id
        ELSE api_secret_secret_id
      END,
      verified = false,
      verified_at = NULL,
      last_verification_error = NULL,
      updated_at = now()
  WHERE company_id = _company_id
    AND environment = _environment;

  -- Remove the old secret only after the database reference has moved.
  IF v_old_secret_id IS NOT NULL
     AND v_old_secret_id <> v_new_secret_id THEN
    DELETE FROM vault.secrets
    WHERE id = v_old_secret_id;
  END IF;
END;
$$;

REVOKE ALL ON FUNCTION public.nrs_store_taxpayer_secret(uuid,text,text,text) FROM anon, authenticated;
GRANT EXECUTE ON FUNCTION public.nrs_store_taxpayer_secret(uuid,text,text,text) TO service_role;;
