-- Separate taxpayer API credentials from SI credentials.
-- Existing public.nrs_credentials continues to represent the SI credential pair.
CREATE TABLE IF NOT EXISTS public.nrs_taxpayer_credentials (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  company_id uuid NOT NULL REFERENCES public.companies(id) ON DELETE CASCADE,
  environment text NOT NULL DEFAULT 'sandbox' CHECK (environment IN ('sandbox','production')),
  api_key_secret_id uuid,
  api_secret_secret_id uuid,
  verified boolean NOT NULL DEFAULT false,
  verified_at timestamptz,
  last_verification_error text,
  created_at timestamptz NOT NULL DEFAULT now(),
  updated_at timestamptz NOT NULL DEFAULT now(),
  UNIQUE (company_id, environment)
);

ALTER TABLE public.nrs_taxpayer_credentials ENABLE ROW LEVEL SECURITY;

-- No direct client access to credential references. Edge Functions use service role.
REVOKE ALL ON TABLE public.nrs_taxpayer_credentials FROM anon, authenticated;

CREATE INDEX IF NOT EXISTS idx_nrs_taxpayer_credentials_company_env
  ON public.nrs_taxpayer_credentials(company_id, environment);

CREATE OR REPLACE FUNCTION public.set_nrs_taxpayer_credentials_updated_at()
RETURNS trigger
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = public
AS $$
BEGIN
  NEW.updated_at := now();
  RETURN NEW;
END;
$$;
DROP TRIGGER IF EXISTS trg_nrs_taxpayer_credentials_updated_at ON public.nrs_taxpayer_credentials;
CREATE TRIGGER trg_nrs_taxpayer_credentials_updated_at
BEFORE UPDATE ON public.nrs_taxpayer_credentials
FOR EACH ROW EXECUTE FUNCTION public.set_nrs_taxpayer_credentials_updated_at();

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
  v_secret_id uuid;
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
  INTO v_secret_id
  FROM public.nrs_taxpayer_credentials
  WHERE company_id = _company_id AND environment = _environment;

  IF v_secret_id IS NULL THEN
    v_secret_id := vault.create_secret(btrim(_value), v_name, v_description, NULL);
    UPDATE public.nrs_taxpayer_credentials
    SET api_key_secret_id = CASE WHEN _kind = 'api_key' THEN v_secret_id ELSE api_key_secret_id END,
        api_secret_secret_id = CASE WHEN _kind = 'api_secret' THEN v_secret_id ELSE api_secret_secret_id END,
        verified = false,
        verified_at = NULL,
        last_verification_error = NULL,
        updated_at = now()
    WHERE company_id = _company_id AND environment = _environment;
  ELSE
    PERFORM vault.update_secret(v_secret_id, btrim(_value), v_name, v_description, NULL);
    UPDATE public.nrs_taxpayer_credentials
    SET verified = false,
        verified_at = NULL,
        last_verification_error = NULL,
        updated_at = now()
    WHERE company_id = _company_id AND environment = _environment;
  END IF;
END;
$$;

CREATE OR REPLACE FUNCTION public.nrs_read_taxpayer_secrets(
  _company_id uuid,
  _environment text
)
RETURNS TABLE(api_key text, api_secret text)
LANGUAGE sql
SECURITY DEFINER
SET search_path = public, vault
AS $$
  SELECT ak.decrypted_secret, ase.decrypted_secret
  FROM public.nrs_taxpayer_credentials c
  LEFT JOIN vault.decrypted_secrets ak ON ak.id = c.api_key_secret_id
  LEFT JOIN vault.decrypted_secrets ase ON ase.id = c.api_secret_secret_id
  WHERE c.company_id = _company_id
    AND c.environment = _environment;
$$;

CREATE OR REPLACE FUNCTION public.nrs_delete_taxpayer_credentials(_company_id uuid)
RETURNS void
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = public, vault
AS $$
DECLARE r record;
BEGIN
  FOR r IN SELECT api_key_secret_id, api_secret_secret_id FROM public.nrs_taxpayer_credentials WHERE company_id = _company_id LOOP
    DELETE FROM vault.secrets WHERE id IN (r.api_key_secret_id, r.api_secret_secret_id);
  END LOOP;
  DELETE FROM public.nrs_taxpayer_credentials WHERE company_id = _company_id;
END;
$$;

REVOKE ALL ON FUNCTION public.nrs_store_taxpayer_secret(uuid,text,text,text) FROM anon, authenticated;
REVOKE ALL ON FUNCTION public.nrs_read_taxpayer_secrets(uuid,text) FROM anon, authenticated;
REVOKE ALL ON FUNCTION public.nrs_delete_taxpayer_credentials(uuid) FROM anon, authenticated;
GRANT EXECUTE ON FUNCTION public.nrs_store_taxpayer_secret(uuid,text,text,text) TO service_role;
GRANT EXECUTE ON FUNCTION public.nrs_read_taxpayer_secrets(uuid,text) TO service_role;
GRANT EXECUTE ON FUNCTION public.nrs_delete_taxpayer_credentials(uuid) TO service_role;

-- Readiness for invoice operations requires taxpayer credentials and taxpayer crypto.
CREATE OR REPLACE FUNCTION public.nrs_si_configuration_ready(_company_id uuid)
RETURNS boolean
LANGUAGE sql
STABLE
SECURITY DEFINER
SET search_path = public
AS $$
  SELECT EXISTS (
    SELECT 1
    FROM public.companies c
    JOIN public.nrs_taxpayer_credentials tc
      ON tc.company_id = c.id
     AND tc.environment = CASE WHEN lower(coalesce(c.nrs_environment, 'sandbox')) = 'production' THEN 'production' ELSE 'sandbox' END
     AND tc.api_key_secret_id IS NOT NULL
     AND tc.api_secret_secret_id IS NOT NULL
    JOIN public.nrs_taxpayer_crypto cx
      ON cx.company_id = c.id
     AND cx.environment = CASE WHEN lower(coalesce(c.nrs_environment, 'sandbox')) = 'production' THEN 'production' ELSE 'sandbox' END
     AND cx.active = true
    WHERE c.id = _company_id
      AND NULLIF(btrim(c.nrs_business_id), '') IS NOT NULL
      AND NULLIF(btrim(c.nrs_service_id), '') IS NOT NULL
      AND NULLIF(btrim(CASE WHEN lower(coalesce(c.nrs_environment, 'sandbox')) = 'production' THEN c.nrs_production_base_url ELSE c.nrs_sandbox_base_url END), '') IS NOT NULL
  );
$$;
REVOKE ALL ON FUNCTION public.nrs_si_configuration_ready(uuid) FROM anon, authenticated;
GRANT EXECUTE ON FUNCTION public.nrs_si_configuration_ready(uuid) TO service_role;;
