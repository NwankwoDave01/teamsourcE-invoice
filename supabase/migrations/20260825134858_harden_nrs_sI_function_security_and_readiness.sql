-- Harden NRS-only SECURITY DEFINER RPCs: they are called server-side by Edge Functions, not directly by clients.
REVOKE ALL ON FUNCTION public.nrs_read_secrets(uuid) FROM anon, authenticated;
REVOKE ALL ON FUNCTION public.nrs_store_secret(uuid, text, text) FROM anon, authenticated;
REVOKE ALL ON FUNCTION public.nrs_delete_credentials(uuid) FROM anon, authenticated;
REVOKE ALL ON FUNCTION public.can_manage_company(uuid, uuid) FROM anon, authenticated;
REVOKE ALL ON FUNCTION public.can_manage_invoices(uuid, uuid) FROM anon, authenticated;

-- Make trigger/function search paths explicit for NRS-owned functions.
ALTER FUNCTION public.nrs_validate_customer() SET search_path = public;
ALTER FUNCTION public.nrs_validate_company() SET search_path = public;
ALTER FUNCTION public.nrs_validate_invoice_line() SET search_path = public;
ALTER FUNCTION public.set_nrs_credentials_updated_at() SET search_path = public;
ALTER FUNCTION public.set_nrs_taxpayer_crypto_updated_at() SET search_path = public;

-- Keep the NRS readiness calculation truthful: the current environment's taxpayer crypto is required.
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
    JOIN public.nrs_credentials nc ON nc.company_id = c.id
    JOIN public.nrs_taxpayer_crypto tc
      ON tc.company_id = c.id
     AND tc.environment = CASE WHEN c.nrs_environment = 'production' THEN 'production' ELSE 'sandbox' END
     AND tc.active = true
    WHERE c.id = _company_id
      AND NULLIF(btrim(c.nrs_business_id), '') IS NOT NULL
      AND NULLIF(btrim(c.nrs_service_id), '') IS NOT NULL
      AND (CASE WHEN c.nrs_environment = 'production' THEN c.nrs_production_base_url ELSE c.nrs_sandbox_base_url END) IS NOT NULL
      AND nc.api_key_secret_id IS NOT NULL
      AND nc.api_secret_secret_id IS NOT NULL
  );
$$;
REVOKE ALL ON FUNCTION public.nrs_si_configuration_ready(uuid) FROM anon, authenticated;
GRANT EXECUTE ON FUNCTION public.nrs_si_configuration_ready(uuid) TO service_role;;
