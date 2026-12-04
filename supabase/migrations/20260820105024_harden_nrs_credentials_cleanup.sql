CREATE OR REPLACE FUNCTION public.nrs_delete_credentials(p_company_id uuid)
RETURNS void
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = public, vault
AS $$
DECLARE
  v_row public.nrs_credentials%ROWTYPE;
BEGIN
  IF p_company_id IS NULL THEN
    RAISE EXCEPTION 'company_id is required';
  END IF;

  SELECT * INTO v_row
  FROM public.nrs_credentials
  WHERE company_id = p_company_id;

  IF v_row.company_id IS NULL THEN
    RETURN;
  END IF;

  -- Vault does not expose a public delete_secret helper in this project.
  -- Delete only the three secrets referenced by this company's credential row.
  DELETE FROM vault.secrets
  WHERE id IN (
    v_row.api_key_secret_id,
    v_row.api_secret_secret_id,
    v_row.taxpayer_password_secret_id
  );

  DELETE FROM public.nrs_credentials
  WHERE company_id = p_company_id;
END;
$$;

REVOKE ALL ON FUNCTION public.nrs_delete_credentials(uuid) FROM PUBLIC, anon, authenticated;
GRANT EXECUTE ON FUNCTION public.nrs_delete_credentials(uuid) TO service_role;;
