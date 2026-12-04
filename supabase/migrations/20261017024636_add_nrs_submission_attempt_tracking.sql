CREATE TABLE IF NOT EXISTS public.nrs_submission_attempts (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  invoice_id uuid NOT NULL REFERENCES public.invoices(id) ON DELETE CASCADE,
  company_id uuid NOT NULL REFERENCES public.companies(id) ON DELETE CASCADE,
  environment text NOT NULL CHECK (environment IN ('sandbox','production','mock')),
  status text NOT NULL CHECK (status IN ('processing','succeeded','failed','unknown')),
  stage text NOT NULL DEFAULT 'start',
  irn text,
  request_fingerprint text,
  started_at timestamptz NOT NULL DEFAULT now(),
  finished_at timestamptz,
  http_status integer,
  response_summary jsonb,
  error_code text,
  error_message text,
  created_by uuid REFERENCES auth.users(id) ON DELETE SET NULL,
  created_at timestamptz NOT NULL DEFAULT now()
);
CREATE INDEX IF NOT EXISTS nrs_submission_attempts_invoice_created_idx
  ON public.nrs_submission_attempts(invoice_id, created_at DESC);
CREATE INDEX IF NOT EXISTS nrs_submission_attempts_company_created_idx
  ON public.nrs_submission_attempts(company_id, created_at DESC);
CREATE UNIQUE INDEX IF NOT EXISTS nrs_submission_attempts_one_processing_per_invoice
  ON public.nrs_submission_attempts(invoice_id)
  WHERE status = 'processing';
ALTER TABLE public.nrs_submission_attempts ENABLE ROW LEVEL SECURITY;
REVOKE ALL ON public.nrs_submission_attempts FROM anon, authenticated;
GRANT ALL ON public.nrs_submission_attempts TO service_role;
CREATE OR REPLACE FUNCTION public.nrs_claim_submission_attempt(
  _invoice_id uuid, _company_id uuid, _environment text, _created_by uuid
) RETURNS uuid
LANGUAGE plpgsql SECURITY DEFINER SET search_path = public
AS $$
DECLARE v_id uuid;
BEGIN
  IF _invoice_id IS NULL OR _company_id IS NULL OR _environment NOT IN ('sandbox','production','mock') THEN
    RAISE EXCEPTION 'Invalid submission attempt input';
  END IF;
  IF NOT EXISTS (SELECT 1 FROM public.invoices WHERE id=_invoice_id AND company_id=_company_id) THEN
    RAISE EXCEPTION 'Invoice/company mismatch';
  END IF;
  IF EXISTS (
    SELECT 1 FROM public.invoices
    WHERE id=_invoice_id AND company_id=_company_id
      AND status IN ('Signed','Confirmed')
      AND irn IS NOT NULL AND qr_code_data IS NOT NULL AND qr_code IS NOT NULL
  ) THEN
    RAISE EXCEPTION 'Invoice already completed';
  END IF;
  INSERT INTO public.nrs_submission_attempts(invoice_id,company_id,environment,status,created_by)
  VALUES (_invoice_id,_company_id,_environment,'processing',_created_by)
  RETURNING id INTO v_id;
  RETURN v_id;
EXCEPTION WHEN unique_violation THEN
  RAISE EXCEPTION 'A submission attempt is already processing for this invoice';
END;
$$;
REVOKE ALL ON FUNCTION public.nrs_claim_submission_attempt(uuid,uuid,text,uuid) FROM PUBLIC, anon, authenticated;
GRANT EXECUTE ON FUNCTION public.nrs_claim_submission_attempt(uuid,uuid,text,uuid) TO service_role;
CREATE OR REPLACE FUNCTION public.nrs_finish_submission_attempt(
  _attempt_id uuid, _status text, _stage text, _irn text DEFAULT NULL,
  _http_status integer DEFAULT NULL, _response_summary jsonb DEFAULT NULL,
  _error_code text DEFAULT NULL, _error_message text DEFAULT NULL
) RETURNS void
LANGUAGE plpgsql SECURITY DEFINER SET search_path = public
AS $$
BEGIN
  IF _status NOT IN ('succeeded','failed','unknown') THEN
    RAISE EXCEPTION 'Invalid final attempt status';
  END IF;
  UPDATE public.nrs_submission_attempts
  SET status=_status, stage=coalesce(_stage,'unknown'), irn=_irn,
      http_status=_http_status, response_summary=_response_summary,
      error_code=_error_code, error_message=_error_message, finished_at=now()
  WHERE id=_attempt_id AND status='processing';
  IF NOT FOUND THEN RAISE EXCEPTION 'Active submission attempt not found'; END IF;
END;
$$;
REVOKE ALL ON FUNCTION public.nrs_finish_submission_attempt(uuid,text,text,text,integer,jsonb,text,text) FROM PUBLIC, anon, authenticated;
GRANT EXECUTE ON FUNCTION public.nrs_finish_submission_attempt(uuid,text,text,text,integer,jsonb,text,text) TO service_role;;
