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
     AND tc.environment = CASE WHEN lower(coalesce(c.nrs_environment, 'sandbox')) = 'production' THEN 'production' ELSE 'sandbox' END
     AND tc.active = true
    WHERE c.id = _company_id
      AND NULLIF(btrim(c.nrs_business_id), '') IS NOT NULL
      AND NULLIF(btrim(c.nrs_service_id), '') IS NOT NULL
      AND NULLIF(btrim(CASE WHEN lower(coalesce(c.nrs_environment, 'sandbox')) = 'production' THEN c.nrs_production_base_url ELSE c.nrs_sandbox_base_url END), '') IS NOT NULL
      AND nc.api_key_secret_id IS NOT NULL
      AND nc.api_secret_secret_id IS NOT NULL
  );
$$;
REVOKE ALL ON FUNCTION public.nrs_si_configuration_ready(uuid) FROM anon, authenticated;
GRANT EXECUTE ON FUNCTION public.nrs_si_configuration_ready(uuid) TO service_role;;
