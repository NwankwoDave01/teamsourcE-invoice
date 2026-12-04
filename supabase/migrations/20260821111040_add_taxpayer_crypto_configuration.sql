CREATE TABLE IF NOT EXISTS public.nrs_taxpayer_crypto (
  company_id uuid NOT NULL REFERENCES public.companies(id) ON DELETE CASCADE,
  environment text NOT NULL DEFAULT 'sandbox' CHECK (environment IN ('sandbox','production')),
  public_key text NOT NULL,
  certificate text NOT NULL,
  active boolean NOT NULL DEFAULT true,
  verified_at timestamptz,
  created_at timestamptz NOT NULL DEFAULT now(),
  updated_at timestamptz NOT NULL DEFAULT now(),
  PRIMARY KEY (company_id, environment)
);

ALTER TABLE public.nrs_taxpayer_crypto ENABLE ROW LEVEL SECURITY;
REVOKE ALL ON public.nrs_taxpayer_crypto FROM anon, authenticated;
GRANT ALL ON public.nrs_taxpayer_crypto TO service_role;

CREATE OR REPLACE FUNCTION public.set_nrs_taxpayer_crypto_updated_at()
RETURNS trigger
LANGUAGE plpgsql
AS $$
BEGIN
  NEW.updated_at = now();
  RETURN NEW;
END;
$$;

DROP TRIGGER IF EXISTS trg_nrs_taxpayer_crypto_updated_at ON public.nrs_taxpayer_crypto;
CREATE TRIGGER trg_nrs_taxpayer_crypto_updated_at
BEFORE UPDATE ON public.nrs_taxpayer_crypto
FOR EACH ROW EXECUTE FUNCTION public.set_nrs_taxpayer_crypto_updated_at();;
