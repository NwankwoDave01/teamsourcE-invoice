CREATE OR REPLACE FUNCTION public.nrs_store_secret(
  _company_id uuid,
  _kind text,
  _value text
)
RETURNS void
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = public, vault
AS $$
DECLARE
  v_secret_id uuid;
  v_name text;
  v_description text;
BEGIN
  IF _company_id IS NULL OR _value IS NULL OR btrim(_value) = '' THEN
    RAISE EXCEPTION 'Invalid credential input';
  END IF;

  IF _kind NOT IN ('api_key','api_secret','taxpayer_password') THEN
    RAISE EXCEPTION 'Unsupported credential type';
  END IF;

  v_name := format('nrs:%s:%s', _company_id, _kind);
  v_description := format('TeamSource NRS %s', replace(_kind, '_', ' '));

  SELECT CASE _kind
    WHEN 'api_key' THEN api_key_secret_id
    WHEN 'api_secret' THEN api_secret_secret_id
    ELSE taxpayer_password_secret_id
  END INTO v_secret_id
  FROM public.nrs_credentials
  WHERE company_id = _company_id;

  IF v_secret_id IS NULL THEN
    v_secret_id := vault.create_secret(btrim(_value), v_name, v_description, NULL);

    IF EXISTS (SELECT 1 FROM public.nrs_credentials WHERE company_id = _company_id) THEN
      UPDATE public.nrs_credentials
      SET api_key_secret_id = CASE WHEN _kind='api_key' THEN v_secret_id ELSE api_key_secret_id END,
          api_secret_secret_id = CASE WHEN _kind='api_secret' THEN v_secret_id ELSE api_secret_secret_id END,
          taxpayer_password_secret_id = CASE WHEN _kind='taxpayer_password' THEN v_secret_id ELSE taxpayer_password_secret_id END,
          verified = false,
          verified_at = NULL,
          last_verification_error = NULL,
          updated_at = now()
      WHERE company_id = _company_id;
    ELSE
      INSERT INTO public.nrs_credentials (
        company_id, api_key_secret_id, api_secret_secret_id, taxpayer_password_secret_id, verified, updated_at
      ) VALUES (
        _company_id,
        CASE WHEN _kind='api_key' THEN v_secret_id ELSE NULL END,
        CASE WHEN _kind='api_secret' THEN v_secret_id ELSE NULL END,
        CASE WHEN _kind='taxpayer_password' THEN v_secret_id ELSE NULL END,
        false,
        now()
      );
    END IF;
  ELSE
    PERFORM vault.update_secret(v_secret_id, btrim(_value), v_name, v_description, NULL);
    UPDATE public.nrs_credentials
    SET verified = false,
        verified_at = NULL,
        last_verification_error = NULL,
        updated_at = now()
    WHERE company_id = _company_id;
  END IF;
END;
$$;

CREATE OR REPLACE FUNCTION public.nrs_read_secrets(_company_id uuid)
RETURNS TABLE(api_key text, api_secret text, taxpayer_password text)
LANGUAGE sql
SECURITY DEFINER
SET search_path = public, vault
AS $$
  SELECT
    ak.decrypted_secret,
    ase.decrypted_secret,
    pw.decrypted_secret
  FROM public.nrs_credentials c
  LEFT JOIN vault.decrypted_secrets ak ON ak.id = c.api_key_secret_id
  LEFT JOIN vault.decrypted_secrets ase ON ase.id = c.api_secret_secret_id
  LEFT JOIN vault.decrypted_secrets pw ON pw.id = c.taxpayer_password_secret_id
  WHERE c.company_id = _company_id;
$$;

CREATE OR REPLACE FUNCTION public.nrs_delete_secrets(_company_id uuid)
RETURNS void
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = public, vault
AS $$
DECLARE
  v_row public.nrs_credentials%ROWTYPE;
BEGIN
  SELECT * INTO v_row FROM public.nrs_credentials WHERE company_id = _company_id;
  IF v_row.company_id IS NULL THEN RETURN; END IF;

  DELETE FROM vault.secrets
  WHERE id IN (v_row.api_key_secret_id, v_row.api_secret_secret_id, v_row.taxpayer_password_secret_id);

  DELETE FROM public.nrs_credentials WHERE company_id = _company_id;
END;
$$;

REVOKE ALL ON FUNCTION public.nrs_store_secret(uuid,text,text) FROM PUBLIC, anon, authenticated;
REVOKE ALL ON FUNCTION public.nrs_read_secrets(uuid) FROM PUBLIC, anon, authenticated;
REVOKE ALL ON FUNCTION public.nrs_delete_secrets(uuid) FROM PUBLIC, anon, authenticated;
GRANT EXECUTE ON FUNCTION public.nrs_store_secret(uuid,text,text) TO service_role;
GRANT EXECUTE ON FUNCTION public.nrs_read_secrets(uuid) TO service_role;
GRANT EXECUTE ON FUNCTION public.nrs_delete_secrets(uuid) TO service_role;;
