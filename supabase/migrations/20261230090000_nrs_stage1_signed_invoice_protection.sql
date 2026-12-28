-- NRS stage 1: keep what NRS signed exactly as it was signed, keep the record of
-- everything that was sent, and give rejected invoices a safe way back.
--
-- No existing row is changed by this migration.

-- ---------------------------------------------------------------------------
-- 1. How many times a rejected invoice was reopened for correction. The browser
--    uses it to tell a new submission round from an earlier one.
-- ---------------------------------------------------------------------------
-- The live database already has these three columns, but no earlier migration adds
-- them, so a database rebuilt from this repository lacked them.
ALTER TABLE public.invoices
  ADD COLUMN IF NOT EXISTS qr_code text,
  ADD COLUMN IF NOT EXISTS issue_time time without time zone,
  ADD COLUMN IF NOT EXISTS tax_currency_code text;

ALTER TABLE public.invoices
  ADD COLUMN IF NOT EXISTS nrs_reopen_count integer NOT NULL DEFAULT 0;

COMMENT ON COLUMN public.invoices.nrs_reopen_count IS
  'Number of times a rejected invoice was reopened through nrs_reopen_rejected_invoice. System-managed.';

-- ---------------------------------------------------------------------------
-- 2. Content lock.
-- ---------------------------------------------------------------------------
CREATE OR REPLACE FUNCTION private.nrs_invoice_content_locked(_invoice_id uuid)
RETURNS boolean
LANGUAGE sql
STABLE
SECURITY DEFINER
SET search_path TO ''
AS $function$
  SELECT EXISTS (
    SELECT 1
    FROM public.invoices i
    WHERE i.id = _invoice_id
      AND (
        i.status::text IN ('Submitted', 'Validated', 'Signed', 'Confirmed', 'Rejected')
        OR i.nrs_signed_at IS NOT NULL
        OR i.csid IS NOT NULL
        OR i.submission_status::text IN ('signed', 'timeout')
        OR EXISTS (
          SELECT 1
          FROM public.nrs_submission_attempts a
          WHERE a.invoice_id = i.id
            AND a.status IN ('processing', 'unknown', 'succeeded')
        )
      )
  );
$function$;

REVOKE ALL ON FUNCTION private.nrs_invoice_content_locked(uuid) FROM PUBLIC, anon, authenticated;

-- Applies to every caller, including the service role: the submission service only
-- writes the columns listed here. A column added later is locked unless it is added
-- to this list on purpose.
CREATE OR REPLACE FUNCTION private.guard_nrs_invoice_content()
RETURNS trigger
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path TO ''
AS $function$
DECLARE
  v_open_columns text[] := ARRAY[
    'updated_at', 'status', 'irn',
    'submission_status', 'submission_response', 'submitted_at',
    'validated_at', 'nrs_validated_at', 'nrs_signed_at',
    'csid', 'qr_code', 'qr_code_data',
    'nrs_payment_status', 'payment_status', 'amount_paid',
    'accounting_reconciliation_status', 'nrs_reopen_count'
  ];
BEGIN
  -- Deleting a customer or user clears its link here through the foreign key.
  -- customer_name stays on the invoice, so nothing NRS signed is lost.
  IF pg_catalog.pg_trigger_depth() > 1 THEN
    IF NEW.customer_id IS NULL THEN
      v_open_columns := v_open_columns || 'customer_id'::text;
    END IF;
    IF NEW.created_by IS NULL THEN
      v_open_columns := v_open_columns || 'created_by'::text;
    END IF;
  END IF;

  IF (pg_catalog.to_jsonb(NEW) - v_open_columns)
       IS NOT DISTINCT FROM (pg_catalog.to_jsonb(OLD) - v_open_columns) THEN
    RETURN NEW;
  END IF;

  IF private.nrs_invoice_content_locked(OLD.id) THEN
    RAISE EXCEPTION 'This invoice has been sent to NRS, so its details cannot be changed'
      USING ERRCODE = '23514';
  END IF;

  RETURN NEW;
END;
$function$;

REVOKE ALL ON FUNCTION private.guard_nrs_invoice_content() FROM PUBLIC, anon, authenticated;

DROP TRIGGER IF EXISTS trg_guard_nrs_invoice_content ON public.invoices;
CREATE TRIGGER trg_guard_nrs_invoice_content
  BEFORE UPDATE ON public.invoices
  FOR EACH ROW EXECUTE FUNCTION private.guard_nrs_invoice_content();

CREATE OR REPLACE FUNCTION private.guard_nrs_invoice_line_content()
RETURNS trigger
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path TO ''
AS $function$
DECLARE
  -- Accounting may still record which stock location a line was issued from.
  v_open_columns text[] := ARRAY['updated_at', 'inventory_location_id'];
  v_invoice_ids uuid[];
BEGIN
  IF TG_OP = 'UPDATE' THEN
    IF pg_catalog.pg_trigger_depth() > 1 AND NEW.product_id IS NULL THEN
      v_open_columns := v_open_columns || 'product_id'::text;
    END IF;
    IF (pg_catalog.to_jsonb(NEW) - v_open_columns)
         IS NOT DISTINCT FROM (pg_catalog.to_jsonb(OLD) - v_open_columns) THEN
      RETURN NEW;
    END IF;
    v_invoice_ids := ARRAY[OLD.invoice_id, NEW.invoice_id];
  ELSIF TG_OP = 'INSERT' THEN
    v_invoice_ids := ARRAY[NEW.invoice_id];
  ELSE
    v_invoice_ids := ARRAY[OLD.invoice_id];
  END IF;

  -- Wait for a submission that is being claimed right now, then look again.
  PERFORM 1 FROM public.invoices i WHERE i.id = ANY (v_invoice_ids) ORDER BY i.id FOR SHARE;

  IF EXISTS (
    SELECT 1 FROM pg_catalog.unnest(v_invoice_ids) AS ids(id)
    WHERE private.nrs_invoice_content_locked(ids.id)
  ) THEN
    RAISE EXCEPTION 'This invoice has been sent to NRS, so its lines cannot be changed'
      USING ERRCODE = '23514';
  END IF;

  RETURN CASE WHEN TG_OP = 'DELETE' THEN OLD ELSE NEW END;
END;
$function$;

REVOKE ALL ON FUNCTION private.guard_nrs_invoice_line_content() FROM PUBLIC, anon, authenticated;

DROP TRIGGER IF EXISTS trg_guard_nrs_invoice_line_content ON public.invoice_lines;
CREATE TRIGGER trg_guard_nrs_invoice_line_content
  BEFORE INSERT OR UPDATE OR DELETE ON public.invoice_lines
  FOR EACH ROW EXECUTE FUNCTION private.guard_nrs_invoice_line_content();

-- ---------------------------------------------------------------------------
-- 3. Nothing that was sent to NRS can be deleted, whatever happened to it.
-- ---------------------------------------------------------------------------
CREATE OR REPLACE FUNCTION private.guard_nrs_invoice_delete()
RETURNS trigger
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path TO ''
AS $function$
BEGIN
  IF OLD.status::text IN ('Submitted', 'Validated', 'Signed', 'Confirmed')
     OR OLD.irn IS NOT NULL
     OR OLD.nrs_signed_at IS NOT NULL
     OR OLD.csid IS NOT NULL
     OR EXISTS (SELECT 1 FROM public.nrs_submission_attempts a WHERE a.invoice_id = OLD.id)
     OR EXISTS (SELECT 1 FROM public.nrs_submissions s WHERE s.invoice_id = OLD.id) THEN
    RAISE EXCEPTION 'Invoice % was sent to NRS, so it must be kept and cannot be deleted', OLD.number
      USING ERRCODE = '23514';
  END IF;
  RETURN OLD;
END;
$function$;

REVOKE ALL ON FUNCTION private.guard_nrs_invoice_delete() FROM PUBLIC, anon, authenticated;

DROP TRIGGER IF EXISTS trg_guard_nrs_invoice_delete ON public.invoices;
CREATE TRIGGER trg_guard_nrs_invoice_delete
  BEFORE DELETE ON public.invoices
  FOR EACH ROW EXECUTE FUNCTION private.guard_nrs_invoice_delete();

-- ---------------------------------------------------------------------------
-- 4. Claiming an attempt: only a Ready invoice with no signing evidence, with the
--    invoice row held so an edit and a submission cannot cross each other.
-- ---------------------------------------------------------------------------
CREATE OR REPLACE FUNCTION public.nrs_claim_submission_attempt(
  _invoice_id uuid, _company_id uuid, _environment text, _created_by uuid
)
RETURNS uuid
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path TO 'public'
AS $function$
DECLARE
  v_id uuid;
  v_invoice public.invoices%ROWTYPE;
BEGIN
  IF _invoice_id IS NULL OR _company_id IS NULL OR _environment NOT IN ('sandbox','production','mock') THEN
    RAISE EXCEPTION 'Invalid submission attempt input';
  END IF;

  SELECT * INTO v_invoice
  FROM public.invoices
  WHERE id=_invoice_id AND company_id=_company_id
  FOR UPDATE;
  IF NOT FOUND THEN
    RAISE EXCEPTION 'Invoice/company mismatch';
  END IF;

  IF v_invoice.status IN ('Signed','Confirmed')
     OR v_invoice.nrs_signed_at IS NOT NULL
     OR v_invoice.csid IS NOT NULL
     OR v_invoice.submission_status = 'signed'
     OR EXISTS (
       SELECT 1 FROM public.nrs_submission_attempts
       WHERE invoice_id=_invoice_id AND status='succeeded'
     ) THEN
    RAISE EXCEPTION 'Invoice already completed';
  END IF;
  IF EXISTS (
    SELECT 1 FROM public.nrs_submission_attempts
    WHERE invoice_id=_invoice_id AND status='unknown'
  ) THEN
    RAISE EXCEPTION 'A prior signing outcome is unknown; reconcile before retrying';
  END IF;
  IF v_invoice.status <> 'Ready' THEN
    RAISE EXCEPTION 'Invoice is not ready to send';
  END IF;

  INSERT INTO public.nrs_submission_attempts(invoice_id,company_id,environment,status,created_by)
  VALUES (_invoice_id,_company_id,_environment,'processing',_created_by)
  RETURNING id INTO v_id;
  RETURN v_id;
EXCEPTION WHEN unique_violation THEN
  RAISE EXCEPTION 'A submission attempt is already processing for this invoice';
END;
$function$;

REVOKE ALL ON FUNCTION public.nrs_claim_submission_attempt(uuid, uuid, text, uuid) FROM PUBLIC, anon, authenticated;
GRANT EXECUTE ON FUNCTION public.nrs_claim_submission_attempt(uuid, uuid, text, uuid) TO service_role;

-- ---------------------------------------------------------------------------
-- 5. Reopening a rejected invoice. The two status guards keep every rule they had
--    and gain one exception: Rejected -> Draft, for the single invoice named by
--    nrs_reopen_rejected_invoice, while that function (owned by postgres) runs.
--    A signed-in user cannot meet the current_user condition directly.
-- ---------------------------------------------------------------------------
CREATE OR REPLACE FUNCTION public.enforce_invoice_status_transition()
RETURNS trigger
LANGUAGE plpgsql
SET search_path TO 'public', 'pg_temp'
AS $function$
BEGIN
  IF auth.role() = 'service_role' THEN
    RETURN NEW;
  END IF;

  IF TG_OP = 'INSERT' THEN
    IF NEW.status <> 'Draft'::public.invoice_status THEN
      RAISE EXCEPTION 'Invoices must be created as Draft'
        USING ERRCODE = '23514';
    END IF;
    RETURN NEW;
  END IF;

  IF NEW.status IS NOT DISTINCT FROM OLD.status THEN
    RETURN NEW;
  END IF;

  IF OLD.status = 'Rejected'::public.invoice_status
     AND NEW.status = 'Draft'::public.invoice_status
     AND current_user = 'postgres'
     AND current_setting('ts360.nrs_reopen_invoice', true) = OLD.id::text THEN
    RETURN NEW;
  END IF;

  IF OLD.status IN (
       'Submitted'::public.invoice_status,
       'Validated'::public.invoice_status,
       'Signed'::public.invoice_status,
       'Confirmed'::public.invoice_status,
       'Rejected'::public.invoice_status
     )
     OR NEW.status IN (
       'Submitted'::public.invoice_status,
       'Validated'::public.invoice_status,
       'Signed'::public.invoice_status,
       'Confirmed'::public.invoice_status
     ) THEN
    RAISE EXCEPTION 'NRS compliance statuses can only be changed by the submission service'
      USING ERRCODE = '23514';
  END IF;

  IF NOT (
    (OLD.status = 'Draft'::public.invoice_status
      AND NEW.status IN (
        'In Review'::public.invoice_status,
        'Ready'::public.invoice_status,
        'Rejected'::public.invoice_status
      ))
    OR (OLD.status = 'In Review'::public.invoice_status
      AND NEW.status IN (
        'Approved'::public.invoice_status,
        'Ready'::public.invoice_status,
        'Draft'::public.invoice_status,
        'Rejected'::public.invoice_status
      ))
    OR (OLD.status = 'Approved'::public.invoice_status
      AND NEW.status IN (
        'Ready'::public.invoice_status,
        'Draft'::public.invoice_status,
        'Rejected'::public.invoice_status
      ))
    OR (OLD.status = 'Ready'::public.invoice_status
      AND NEW.status IN (
        'Draft'::public.invoice_status,
        'Rejected'::public.invoice_status
      ))
  ) THEN
    RAISE EXCEPTION 'Invalid invoice status transition from % to %', OLD.status, NEW.status
      USING ERRCODE = '23514';
  END IF;

  RETURN NEW;
END;
$function$;

CREATE OR REPLACE FUNCTION private.guard_invoice_compliance_state()
RETURNS trigger
LANGUAGE plpgsql
SET search_path TO ''
AS $function$
DECLARE
  v_jwt_role text := coalesce(auth.jwt() ->> 'role', '');
BEGIN
  IF v_jwt_role = 'service_role' THEN
    RETURN NEW;
  END IF;

  IF OLD.status::text = 'Rejected'
     AND NEW.status::text = 'Draft'
     AND current_user = 'postgres'
     AND current_setting('ts360.nrs_reopen_invoice', true) = OLD.id::text THEN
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
     OR NEW.csid IS DISTINCT FROM OLD.csid
     OR NEW.nrs_reopen_count IS DISTINCT FROM OLD.nrs_reopen_count THEN
    RAISE EXCEPTION 'NRS compliance evidence can only be changed by the trusted NRS server workflow'
      USING ERRCODE = '42501';
  END IF;

  RETURN NEW;
END;
$function$;

CREATE OR REPLACE FUNCTION public.nrs_reopen_rejected_invoice(p_company_id uuid, p_invoice_id uuid)
RETURNS jsonb
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path TO ''
AS $function$
DECLARE
  v_user_id uuid := auth.uid();
  v_invoice public.invoices%ROWTYPE;
  v_count integer;
BEGIN
  IF v_user_id IS NULL THEN
    RAISE EXCEPTION 'Authentication required' USING ERRCODE = '42501';
  END IF;
  IF p_company_id IS NULL OR p_invoice_id IS NULL
     OR public.can_manage_invoices(v_user_id, p_company_id) IS NOT TRUE THEN
    RAISE EXCEPTION 'Invoice not found or unavailable' USING ERRCODE = '42501';
  END IF;

  SELECT * INTO v_invoice
  FROM public.invoices i
  WHERE i.id = p_invoice_id AND i.company_id = p_company_id
  FOR UPDATE;
  IF NOT FOUND THEN
    RAISE EXCEPTION 'Invoice not found or unavailable' USING ERRCODE = '42501';
  END IF;

  IF v_invoice.status::text <> 'Rejected' THEN
    RAISE EXCEPTION 'Only a rejected invoice can be reopened' USING ERRCODE = '23514';
  END IF;
  IF v_invoice.nrs_signed_at IS NOT NULL
     OR v_invoice.csid IS NOT NULL
     OR v_invoice.qr_code_data IS NOT NULL
     OR v_invoice.submission_status::text IN ('signed', 'timeout', 'pending')
     OR EXISTS (
       SELECT 1 FROM public.nrs_submission_attempts a
       WHERE a.invoice_id = v_invoice.id
         AND a.status IN ('processing', 'unknown', 'succeeded')
     ) THEN
    RAISE EXCEPTION 'NRS may already have signed this invoice, so it cannot be reopened'
      USING ERRCODE = '23514';
  END IF;
  -- Records from the retired test submission tool have no reliable outcome.
  IF EXISTS (SELECT 1 FROM public.nrs_submissions s WHERE s.invoice_id = v_invoice.id) THEN
    RAISE EXCEPTION 'This invoice comes from an older test submission and cannot be reopened. Duplicate it instead'
      USING ERRCODE = '23514';
  END IF;

  PERFORM pg_catalog.set_config('ts360.nrs_reopen_invoice', v_invoice.id::text, true);

  -- submission_response stays, so the person correcting the invoice can still read
  -- why it was rejected. Earlier attempts stay in nrs_submission_attempts.
  -- The IRN is cleared because it is built from the number and issue date.
  UPDATE public.invoices i
  SET status = 'Draft',
      submission_status = 'not_submitted',
      irn = NULL,
      submitted_at = NULL,
      validated_at = NULL,
      nrs_validated_at = NULL,
      nrs_reopen_count = i.nrs_reopen_count + 1
  WHERE i.id = v_invoice.id
  RETURNING i.nrs_reopen_count INTO v_count;

  PERFORM pg_catalog.set_config('ts360.nrs_reopen_invoice', '', true);

  INSERT INTO public.audit_logs (company_id, actor_id, actor_name, action, target, category)
  VALUES (
    p_company_id,
    v_user_id,
    coalesce(
      (SELECT p.display_name FROM public.profiles p WHERE p.id = v_user_id),
      'Company user'
    ),
    'Reopened rejected invoice',
    v_invoice.number,
    'Invoice'
  );

  RETURN pg_catalog.jsonb_build_object('invoice_id', v_invoice.id, 'status', 'Draft', 'nrs_reopen_count', v_count);
END;
$function$;

REVOKE ALL ON FUNCTION public.nrs_reopen_rejected_invoice(uuid, uuid) FROM PUBLIC, anon;
GRANT EXECUTE ON FUNCTION public.nrs_reopen_rejected_invoice(uuid, uuid) TO authenticated;

COMMENT ON FUNCTION public.nrs_reopen_rejected_invoice(uuid, uuid) IS
  'Returns a rejected invoice to Draft for correction when nothing suggests NRS signed it. Company admins and finance officers only.';
