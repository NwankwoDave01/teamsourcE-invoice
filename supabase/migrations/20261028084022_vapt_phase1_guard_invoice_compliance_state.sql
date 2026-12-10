-- Keep privileged compliance guards outside exposed schemas.
CREATE SCHEMA IF NOT EXISTS private;
REVOKE ALL ON SCHEMA private FROM PUBLIC, anon, authenticated;

CREATE OR REPLACE FUNCTION private.guard_invoice_compliance_state()
RETURNS trigger
LANGUAGE plpgsql
SET search_path = ''
AS $$
DECLARE
  v_jwt_role text := coalesce(auth.jwt() ->> 'role', '');
BEGIN
  IF v_jwt_role = 'service_role' THEN
    RETURN NEW;
  END IF;

  IF NEW.status IS DISTINCT FROM OLD.status
     AND (
       OLD.status::text IN ('Submitted', 'Validated', 'Signed', 'Confirmed', 'Rejected')
       OR NEW.status::text IN ('Submitted', 'Validated', 'Signed', 'Confirmed', 'Rejected')
     ) THEN
    RAISE EXCEPTION 'Invoice compliance status can only be changed by the trusted NRS server workflow'
      USING ERRCODE = '42501';
  END IF;

  IF NEW.irn IS DISTINCT FROM OLD.irn
     OR NEW.submission_status IS DISTINCT FROM OLD.submission_status
     OR NEW.submission_response IS DISTINCT FROM OLD.submission_response
     OR NEW.submitted_at IS DISTINCT FROM OLD.submitted_at
     OR NEW.validated_at IS DISTINCT FROM OLD.validated_at
     OR NEW.nrs_validated_at IS DISTINCT FROM OLD.nrs_validated_at
     OR NEW.nrs_signed_at IS DISTINCT FROM OLD.nrs_signed_at
     OR NEW.qr_code IS DISTINCT FROM OLD.qr_code
     OR NEW.qr_code_data IS DISTINCT FROM OLD.qr_code_data
     OR NEW.csid IS DISTINCT FROM OLD.csid THEN
    RAISE EXCEPTION 'NRS compliance evidence can only be changed by the trusted NRS server workflow'
      USING ERRCODE = '42501';
  END IF;

  RETURN NEW;
END;
$$;

REVOKE ALL ON FUNCTION private.guard_invoice_compliance_state() FROM PUBLIC, anon, authenticated;

DROP TRIGGER IF EXISTS trg_guard_invoice_compliance_state ON public.invoices;
CREATE TRIGGER trg_guard_invoice_compliance_state
BEFORE UPDATE ON public.invoices
FOR EACH ROW
EXECUTE FUNCTION private.guard_invoice_compliance_state();;
