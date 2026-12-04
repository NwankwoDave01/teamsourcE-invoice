ALTER TABLE public.invoices ADD COLUMN IF NOT EXISTS invoice_kind text;
ALTER TABLE public.invoices ADD COLUMN IF NOT EXISTS nrs_validated_at timestamptz;
ALTER TABLE public.invoices ADD COLUMN IF NOT EXISTS nrs_signed_at timestamptz;

ALTER TABLE public.nrs_taxpayer_crypto ENABLE ROW LEVEL SECURITY;
REVOKE ALL ON TABLE public.nrs_taxpayer_crypto FROM anon, authenticated;
GRANT ALL ON TABLE public.nrs_taxpayer_crypto TO service_role;

DROP POLICY IF EXISTS "No client access to taxpayer crypto" ON public.nrs_taxpayer_crypto;

CREATE INDEX IF NOT EXISTS idx_nrs_taxpayer_crypto_company_env_active
  ON public.nrs_taxpayer_crypto(company_id, environment, active);

CREATE INDEX IF NOT EXISTS idx_invoices_company_irn
  ON public.invoices(company_id, irn)
  WHERE irn IS NOT NULL;

COMMENT ON COLUMN public.invoices.invoice_kind IS 'NRS SI invoice kind carried in the NRS payload; populated from invoice transaction type unless explicitly set.';
COMMENT ON COLUMN public.invoices.nrs_validated_at IS 'Timestamp when the NRS SI validate endpoint accepted the invoice.';
COMMENT ON COLUMN public.invoices.nrs_signed_at IS 'Timestamp when the NRS SI sign endpoint accepted the invoice.';
COMMENT ON TABLE public.nrs_taxpayer_crypto IS 'Per-taxpayer NRS cryptographic public key/certificate; server-side only. Raw values must never be exposed to client roles.';;
