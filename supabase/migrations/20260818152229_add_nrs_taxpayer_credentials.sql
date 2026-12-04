ALTER TABLE public.companies
  ADD COLUMN IF NOT EXISTS nrs_entity_id text,
  ADD COLUMN IF NOT EXISTS nrs_taxpayer_email text;

CREATE TABLE IF NOT EXISTS public.nrs_credentials (
  company_id uuid PRIMARY KEY REFERENCES public.companies(id) ON DELETE CASCADE,
  api_key_secret_id uuid NOT NULL,
  api_secret_secret_id uuid NOT NULL,
  taxpayer_password_secret_id uuid NOT NULL,
  created_at timestamptz NOT NULL DEFAULT now(),
  updated_at timestamptz NOT NULL DEFAULT now()
);

ALTER TABLE public.nrs_credentials ENABLE ROW LEVEL SECURITY;

REVOKE ALL ON public.nrs_credentials FROM anon, authenticated;
GRANT ALL ON public.nrs_credentials TO service_role;

CREATE OR REPLACE FUNCTION public.nrs_upsert_credentials(
  p_company_id uuid,
  p_api_key text,
  p_api_secret text,
  p_taxpayer_password text
)
RETURNS void
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = public, vault
AS $$
DECLARE
  v_row public.nrs_credentials%ROWTYPE;
  v_api_key_id uuid;
  v_api_secret_id uuid;
  v_password_id uuid;
BEGIN
  IF p_company_id IS NULL THEN
    RAISE EXCEPTION 'company_id is required';
  END IF;

  SELECT * INTO v_row
  FROM public.nrs_credentials
  WHERE company_id = p_company_id;

  IF v_row.company_id IS NULL THEN
    v_api_key_id := vault.create_secret(
      p_api_key,
      format('nrs:%s:api_key', p_company_id),
      'TeamSource NRS API key'
    );
    v_api_secret_id := vault.create_secret(
      p_api_secret,
      format('nrs:%s:api_secret', p_company_id),
      'TeamSource NRS API secret'
    );
    v_password_id := vault.create_secret(
      p_taxpayer_password,
      format('nrs:%s:taxpayer_password', p_company_id),
      'TeamSource NRS taxpayer password'
    );

    INSERT INTO public.nrs_credentials (
      company_id,
      api_key_secret_id,
      api_secret_secret_id,
      taxpayer_password_secret_id
    ) VALUES (
      p_company_id,
      v_api_key_id,
      v_api_secret_id,
      v_password_id
    );
  ELSE
    PERFORM vault.update_secret(
      v_row.api_key_secret_id,
      p_api_key,
      format('nrs:%s:api_key', p_company_id),
      'TeamSource NRS API key',
      NULL
    );
    PERFORM vault.update_secret(
      v_row.api_secret_secret_id,
      p_api_secret,
      format('nrs:%s:api_secret', p_company_id),
      'TeamSource NRS API secret',
      NULL
    );
    PERFORM vault.update_secret(
      v_row.taxpayer_password_secret_id,
      p_taxpayer_password,
      format('nrs:%s:taxpayer_password', p_company_id),
      'TeamSource NRS taxpayer password',
      NULL
    );

    UPDATE public.nrs_credentials
    SET updated_at = now()
    WHERE company_id = p_company_id;
  END IF;
END;
$$;

CREATE OR REPLACE FUNCTION public.nrs_get_credentials(p_company_id uuid)
RETURNS TABLE (
  api_key text,
  api_secret text,
  taxpayer_password text
)
LANGUAGE sql
SECURITY DEFINER
SET search_path = public, vault
AS $$
  SELECT
    ak.decrypted_secret,
    ase.decrypted_secret,
    pw.decrypted_secret
  FROM public.nrs_credentials c
  JOIN vault.decrypted_secrets ak ON ak.id = c.api_key_secret_id
  JOIN vault.decrypted_secrets ase ON ase.id = c.api_secret_secret_id
  JOIN vault.decrypted_secrets pw ON pw.id = c.taxpayer_password_secret_id
  WHERE c.company_id = p_company_id;
$$;

REVOKE ALL ON FUNCTION public.nrs_upsert_credentials(uuid,text,text,text) FROM PUBLIC, anon, authenticated;
REVOKE ALL ON FUNCTION public.nrs_get_credentials(uuid) FROM PUBLIC, anon, authenticated;
GRANT EXECUTE ON FUNCTION public.nrs_upsert_credentials(uuid,text,text,text) TO service_role;
GRANT EXECUTE ON FUNCTION public.nrs_get_credentials(uuid) TO service_role;

CREATE OR REPLACE FUNCTION public.set_nrs_credentials_updated_at()
RETURNS trigger
LANGUAGE plpgsql
AS $$
BEGIN
  NEW.updated_at = now();
  RETURN NEW;
END;
$$;

DROP TRIGGER IF EXISTS trg_nrs_credentials_updated_at ON public.nrs_credentials;
CREATE TRIGGER trg_nrs_credentials_updated_at
BEFORE UPDATE ON public.nrs_credentials
FOR EACH ROW EXECUTE FUNCTION public.set_nrs_credentials_updated_at();;
