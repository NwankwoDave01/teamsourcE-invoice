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
  IF EXISTS (
    SELECT 1 FROM public.nrs_submission_attempts
    WHERE invoice_id=_invoice_id AND status='unknown'
  ) THEN
    RAISE EXCEPTION 'A prior signing outcome is unknown; reconcile before retrying';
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
GRANT EXECUTE ON FUNCTION public.nrs_claim_submission_attempt(uuid,uuid,text,uuid) TO service_role;;
