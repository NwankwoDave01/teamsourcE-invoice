BEGIN;

ALTER TABLE public.invoices
  ADD COLUMN IF NOT EXISTS nrs_payment_status text NOT NULL DEFAULT 'PENDING',
  ADD COLUMN IF NOT EXISTS accounting_reconciliation_status text NOT NULL DEFAULT 'not_required';

DO $$
BEGIN
  IF NOT EXISTS (SELECT 1 FROM pg_constraint WHERE conrelid='public.invoices'::regclass AND conname='invoices_nrs_payment_status_check') THEN
    ALTER TABLE public.invoices ADD CONSTRAINT invoices_nrs_payment_status_check
      CHECK (nrs_payment_status IN ('PENDING', 'PAID', 'REJECTED'));
  END IF;
  IF NOT EXISTS (SELECT 1 FROM pg_constraint WHERE conrelid='public.invoices'::regclass AND conname='invoices_accounting_reconciliation_status_check') THEN
    ALTER TABLE public.invoices ADD CONSTRAINT invoices_accounting_reconciliation_status_check
      CHECK (accounting_reconciliation_status IN ('not_required', 'required', 'reconciled'));
  END IF;
END $$;

CREATE OR REPLACE FUNCTION private.guard_invoice_payment_state_separation()
RETURNS trigger LANGUAGE plpgsql SET search_path = ''
AS $$
BEGIN
  IF TG_OP = 'INSERT' THEN
    IF NEW.accounting_reconciliation_status <> 'not_required' THEN
      RAISE EXCEPTION 'Accounting reconciliation status is system-managed' USING ERRCODE = '42501';
    END IF;
    NEW.accounting_reconciliation_status := 'not_required';
    RETURN NEW;
  END IF;

  IF NEW.accounting_reconciliation_status IS DISTINCT FROM OLD.accounting_reconciliation_status
     AND current_user <> 'postgres' THEN
    RAISE EXCEPTION 'Accounting reconciliation status is system-managed' USING ERRCODE = '42501';
  END IF;

  IF NEW.nrs_payment_status IS DISTINCT FROM OLD.nrs_payment_status
     AND (OLD.status::text IN ('Submitted', 'Validated', 'Signed', 'Confirmed', 'Rejected')
       OR OLD.irn IS NOT NULL
       OR OLD.nrs_signed_at IS NOT NULL
       OR OLD.submission_status::text IN ('pending', 'validated', 'signed')) THEN
    RAISE EXCEPTION 'NRS payment status cannot change after submission begins' USING ERRCODE = '42501';
  END IF;

  RETURN NEW;
END;
$$;
REVOKE ALL ON FUNCTION private.guard_invoice_payment_state_separation() FROM PUBLIC, anon, authenticated, service_role;

DROP TRIGGER IF EXISTS trg_guard_invoice_payment_state_separation ON public.invoices;
CREATE TRIGGER trg_guard_invoice_payment_state_separation
BEFORE INSERT OR UPDATE ON public.invoices
FOR EACH ROW EXECUTE FUNCTION private.guard_invoice_payment_state_separation();

CREATE OR REPLACE FUNCTION private.recalculate_invoice_accounting_reconciliation(
  p_company_id uuid,
  p_invoice_id uuid
)
RETURNS void LANGUAGE plpgsql SECURITY DEFINER SET search_path = ''
AS $$
DECLARE
  v_nrs_status text;
  v_total numeric;
  v_confirmed_journaled_amount numeric;
  v_reconciliation_status text;
BEGIN
  SELECT i.nrs_payment_status, i.total
    INTO v_nrs_status, v_total
    FROM public.invoices i
   WHERE i.company_id = p_company_id AND i.id = p_invoice_id
   FOR UPDATE;
  IF NOT FOUND THEN RETURN; END IF;

  IF v_nrs_status <> 'PAID' THEN
    v_reconciliation_status := 'not_required';
  ELSE
    SELECT COALESCE(SUM(a.amount), 0)
      INTO v_confirmed_journaled_amount
      FROM public.accounting_customer_payment_allocations a
      JOIN public.accounting_customer_payments p
        ON p.company_id = a.company_id AND p.id = a.payment_id
      JOIN public.accounting_journal_entries j
        ON j.company_id = p.company_id AND j.id = p.journal_id AND j.status = 'posted'
     WHERE a.company_id = p_company_id
       AND a.invoice_id = p_invoice_id
       AND p.status = 'confirmed';

    v_reconciliation_status := CASE
      WHEN v_total > 0 AND v_confirmed_journaled_amount >= v_total THEN 'reconciled'
      ELSE 'required'
    END;
  END IF;

  UPDATE public.invoices
     SET accounting_reconciliation_status = v_reconciliation_status
   WHERE company_id = p_company_id
     AND id = p_invoice_id
     AND accounting_reconciliation_status IS DISTINCT FROM v_reconciliation_status;
END;
$$;
REVOKE ALL ON FUNCTION private.recalculate_invoice_accounting_reconciliation(uuid, uuid) FROM PUBLIC, anon, authenticated, service_role;

CREATE OR REPLACE FUNCTION private.sync_invoice_accounting_reconciliation_from_invoice()
RETURNS trigger LANGUAGE plpgsql SECURITY DEFINER SET search_path = ''
AS $$
BEGIN
  PERFORM private.recalculate_invoice_accounting_reconciliation(NEW.company_id, NEW.id);
  RETURN NEW;
END;
$$;
REVOKE ALL ON FUNCTION private.sync_invoice_accounting_reconciliation_from_invoice() FROM PUBLIC, anon, authenticated, service_role;

CREATE OR REPLACE FUNCTION private.sync_invoice_accounting_reconciliation_from_allocation()
RETURNS trigger LANGUAGE plpgsql SECURITY DEFINER SET search_path = ''
AS $$
BEGIN
  IF TG_OP = 'DELETE' THEN
    PERFORM private.recalculate_invoice_accounting_reconciliation(OLD.company_id, OLD.invoice_id);
    RETURN OLD;
  END IF;

  PERFORM private.recalculate_invoice_accounting_reconciliation(NEW.company_id, NEW.invoice_id);
  IF TG_OP = 'UPDATE' AND (OLD.company_id IS DISTINCT FROM NEW.company_id OR OLD.invoice_id IS DISTINCT FROM NEW.invoice_id) THEN
    PERFORM private.recalculate_invoice_accounting_reconciliation(OLD.company_id, OLD.invoice_id);
  END IF;
  RETURN NEW;
END;
$$;
REVOKE ALL ON FUNCTION private.sync_invoice_accounting_reconciliation_from_allocation() FROM PUBLIC, anon, authenticated, service_role;

CREATE OR REPLACE FUNCTION private.sync_invoice_accounting_reconciliation_from_payment()
RETURNS trigger LANGUAGE plpgsql SECURITY DEFINER SET search_path = ''
AS $$
DECLARE
  v_allocation record;
BEGIN
  IF TG_OP = 'DELETE' THEN
    FOR v_allocation IN
      SELECT DISTINCT a.company_id, a.invoice_id
        FROM public.accounting_customer_payment_allocations a
       WHERE a.company_id = OLD.company_id AND a.payment_id = OLD.id
    LOOP
      PERFORM private.recalculate_invoice_accounting_reconciliation(v_allocation.company_id, v_allocation.invoice_id);
    END LOOP;
    RETURN OLD;
  END IF;

  FOR v_allocation IN
    SELECT DISTINCT a.company_id, a.invoice_id
      FROM public.accounting_customer_payment_allocations a
     WHERE a.company_id = NEW.company_id AND a.payment_id = NEW.id
  LOOP
    PERFORM private.recalculate_invoice_accounting_reconciliation(v_allocation.company_id, v_allocation.invoice_id);
  END LOOP;
  RETURN NEW;
END;
$$;
REVOKE ALL ON FUNCTION private.sync_invoice_accounting_reconciliation_from_payment() FROM PUBLIC, anon, authenticated, service_role;

CREATE OR REPLACE FUNCTION private.sync_invoice_accounting_reconciliation_from_journal()
RETURNS trigger LANGUAGE plpgsql SECURITY DEFINER SET search_path = ''
AS $$
DECLARE
  v_allocation record;
BEGIN
  IF TG_OP = 'UPDATE' AND NEW.status IS NOT DISTINCT FROM OLD.status
     AND NEW.reversal_of_id IS NOT DISTINCT FROM OLD.reversal_of_id THEN
    RETURN NEW;
  END IF;

  FOR v_allocation IN
    SELECT DISTINCT a.company_id, a.invoice_id
      FROM public.accounting_customer_payments p
      JOIN public.accounting_customer_payment_allocations a
        ON a.company_id = p.company_id AND a.payment_id = p.id
     WHERE p.company_id = NEW.company_id AND p.journal_id = NEW.id
  LOOP
    PERFORM private.recalculate_invoice_accounting_reconciliation(v_allocation.company_id, v_allocation.invoice_id);
  END LOOP;
  RETURN NEW;
END;
$$;
REVOKE ALL ON FUNCTION private.sync_invoice_accounting_reconciliation_from_journal() FROM PUBLIC, anon, authenticated, service_role;

DROP TRIGGER IF EXISTS trg_invoice_accounting_reconciliation_from_invoice ON public.invoices;
CREATE TRIGGER trg_invoice_accounting_reconciliation_from_invoice
AFTER INSERT OR UPDATE OF nrs_payment_status, total ON public.invoices
FOR EACH ROW EXECUTE FUNCTION private.sync_invoice_accounting_reconciliation_from_invoice();

DROP TRIGGER IF EXISTS trg_invoice_accounting_reconciliation_from_allocation ON public.accounting_customer_payment_allocations;
CREATE TRIGGER trg_invoice_accounting_reconciliation_from_allocation
AFTER INSERT OR UPDATE OR DELETE ON public.accounting_customer_payment_allocations
FOR EACH ROW EXECUTE FUNCTION private.sync_invoice_accounting_reconciliation_from_allocation();

DROP TRIGGER IF EXISTS trg_invoice_accounting_reconciliation_from_payment ON public.accounting_customer_payments;
CREATE TRIGGER trg_invoice_accounting_reconciliation_from_payment
AFTER INSERT OR UPDATE OF status, journal_id OR DELETE ON public.accounting_customer_payments
FOR EACH ROW EXECUTE FUNCTION private.sync_invoice_accounting_reconciliation_from_payment();

DROP TRIGGER IF EXISTS trg_invoice_accounting_reconciliation_from_journal ON public.accounting_journal_entries;
CREATE TRIGGER trg_invoice_accounting_reconciliation_from_journal
AFTER UPDATE OF status, reversal_of_id ON public.accounting_journal_entries
FOR EACH ROW EXECUTE FUNCTION private.sync_invoice_accounting_reconciliation_from_journal();

CREATE OR REPLACE FUNCTION public.update_invoice_atomic(
  p_invoice_id UUID,
  p_company_id UUID,
  p_header JSONB,
  p_lines JSONB
)
RETURNS JSONB
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = public
AS $$
DECLARE
  v_invoice public.invoices%ROWTYPE;
  v_line JSONB;
  v_pos INT := 0;
  v_desc TEXT;
  v_qty NUMERIC;
  v_unit_price NUMERIC;
  v_discount NUMERIC;
  v_discount_total NUMERIC := 0;
  v_tax_rate NUMERIC;
  v_cat TEXT;
  v_net NUMERIC;
  v_line_tax NUMERIC;
  v_line_total NUMERIC;
  v_subtotal NUMERIC := 0;
  v_tax NUMERIC := 0;
  v_total NUMERIC := 0;
  v_unit_code TEXT;
  v_customer_id UUID;
  v_product_id UUID;
  v_invoice_number TEXT;
  v_updated_invoice public.invoices%ROWTYPE;
BEGIN
  -- 1. Security / Authentication check
  IF auth.uid() IS NULL AND (auth.jwt() ->> 'role') IS DISTINCT FROM 'service_role' THEN
    RAISE EXCEPTION 'Authentication required to update invoices';
  END IF;

  -- 2. Fetch target invoice with row-level lock and verify company isolation
  SELECT * INTO v_invoice
  FROM public.invoices
  WHERE id = p_invoice_id
  FOR UPDATE;

  IF NOT FOUND THEN
    RAISE EXCEPTION 'Invoice not found';
  END IF;

  IF v_invoice.company_id != p_company_id THEN
    RAISE EXCEPTION 'Invoice does not belong to specified company %', p_company_id;
  END IF;

  -- 3. Verify invoice edit permission
  -- Requires company_admin, finance_officer, or super_admin for all stages,
  -- or staff_user for permitted drafts within the active company.
  IF auth.uid() IS NOT NULL THEN
    IF NOT public.can_edit_invoice(auth.uid(), v_invoice.company_id, v_invoice.status) THEN
      RAISE EXCEPTION 'Access denied: user lacks invoice edit permission for company %', v_invoice.company_id;
    END IF;
  END IF;

  -- 4. Enforce compliance protection: recheck locked row status to prevent concurrent edits during compliance processing
  IF v_invoice.status::text IN ('Submitted', 'Validated', 'Signed', 'Confirmed', 'Rejected') THEN
    RAISE EXCEPTION 'Cannot edit invoice in ''%'' stage. External compliance processing has begun.', v_invoice.status;
  END IF;

  -- 5. Validate header payload
  IF p_header IS NULL OR jsonb_typeof(p_header) != 'object' THEN
    RAISE EXCEPTION 'Invoice header must be a JSON object';
  END IF;

  IF NULLIF(trim(p_header->>'customer_name'), '') IS NULL THEN
    RAISE EXCEPTION 'Customer name is required';
  END IF;

  IF NULLIF(trim(p_header->>'issue_date'), '') IS NULL THEN
    RAISE EXCEPTION 'Issue date is required';
  END IF;

  IF NULLIF(trim(p_header->>'due_date'), '') IS NULL THEN
    RAISE EXCEPTION 'Due date is required';
  END IF;

  -- 5b. Verify customer belongs to the same company if customer_id is provided
  IF NULLIF(trim(p_header->>'customer_id'), '') IS NOT NULL THEN
    v_customer_id := (p_header->>'customer_id')::uuid;
    IF NOT EXISTS (
      SELECT 1 FROM public.customers
      WHERE id = v_customer_id AND company_id = p_company_id
    ) THEN
      RAISE EXCEPTION 'Customer % does not belong to company %', v_customer_id, p_company_id;
    END IF;
  ELSE
    v_customer_id := NULL;
  END IF;

  -- 6. Validate replacement lines upfront before any database mutations
  IF p_lines IS NULL OR jsonb_typeof(p_lines) != 'array' OR jsonb_array_length(p_lines) = 0 THEN
    RAISE EXCEPTION 'At least one valid line item is required';
  END IF;

  FOR v_line IN SELECT * FROM jsonb_array_elements(p_lines)
  LOOP
    v_pos := v_pos + 1;
    v_desc := trim(COALESCE(v_line->>'description', ''));
    IF v_desc = '' THEN
      RAISE EXCEPTION 'Line description cannot be empty (item position %)', v_pos;
    END IF;

    v_qty := (v_line->>'qty')::numeric;
    IF v_qty IS NULL OR v_qty <= 0 THEN
      RAISE EXCEPTION 'Line quantity must be greater than zero (item position %)', v_pos;
    END IF;

    v_unit_price := COALESCE((v_line->>'unit_price')::numeric, 0);
    IF v_unit_price < 0 THEN
      RAISE EXCEPTION 'Line unit price cannot be negative (item position %)', v_pos;
    END IF;

    v_discount := COALESCE((v_line->>'discount_amount')::numeric, 0);
    IF v_discount < 0 THEN
      RAISE EXCEPTION 'Line discount cannot be negative (item position %)', v_pos;
    END IF;

    IF v_discount > (v_qty * v_unit_price) THEN
      RAISE EXCEPTION 'Line discount cannot exceed line gross amount (item position %)', v_pos;
    END IF;

    v_tax_rate := COALESCE((v_line->>'tax_rate')::numeric, 0);
    IF v_tax_rate < 0 THEN
      RAISE EXCEPTION 'Line tax rate cannot be negative (item position %)', v_pos;
    END IF;

    -- Verify product belongs to the same company if product_id is provided
    IF NULLIF(trim(v_line->>'product_id'), '') IS NOT NULL THEN
      v_product_id := (v_line->>'product_id')::uuid;
      IF NOT EXISTS (
        SELECT 1 FROM public.products
        WHERE id = v_product_id AND company_id = p_company_id
      ) THEN
        RAISE EXCEPTION 'Product % does not belong to company % (item position %)', v_product_id, p_company_id, v_pos;
      END IF;
    END IF;

    v_cat := COALESCE(NULLIF(trim(v_line->>'tax_category'), ''), 'S');
    v_net := (v_qty * v_unit_price) - v_discount;
    IF v_cat IN ('Z', 'E', 'O') THEN
      v_line_tax := 0;
    ELSE
      v_line_tax := v_net * (v_tax_rate / 100.0);
    END IF;

    v_discount_total := v_discount_total + v_discount;
    v_subtotal := v_subtotal + v_net;
    v_tax := v_tax + v_line_tax;
  END LOOP;

  v_total := v_subtotal + v_tax;

  -- 7. Update invoice header while preserving existing system-managed and identity fields
  -- Crucially, invoice status is not elevated
  v_invoice_number := COALESCE(NULLIF(trim(p_header->>'number'), ''), v_invoice.number);
  IF v_invoice_number IS NULL OR v_invoice_number = '' THEN
    RAISE EXCEPTION 'Invoice number cannot be empty';
  END IF;

  UPDATE public.invoices
  SET
    number = v_invoice_number,
    customer_id = v_customer_id,
    customer_name = trim(p_header->>'customer_name'),
    issue_date = (p_header->>'issue_date')::date,
    due_date = (p_header->>'due_date')::date,
    notes = NULLIF(trim(p_header->>'notes'), ''),
    po_reference = NULLIF(trim(p_header->>'po_reference'), ''),
    subtotal = v_subtotal,
    tax = v_tax,
    total = v_total,
    discount_total = v_discount_total,
    taxable_amount = v_subtotal,
    invoice_type = COALESCE(NULLIF(trim(p_header->>'invoice_type'), ''), v_invoice.invoice_type),
    transaction_type = COALESCE(NULLIF(trim(p_header->>'transaction_type'), ''), v_invoice.transaction_type),
    supply_date = CASE WHEN NULLIF(trim(p_header->>'supply_date'), '') IS NOT NULL THEN (p_header->>'supply_date')::date ELSE v_invoice.supply_date END,
    payment_terms = COALESCE(NULLIF(trim(p_header->>'payment_terms'), ''), v_invoice.payment_terms),
    payment_means_code = COALESCE(NULLIF(trim(p_header->>'payment_means_code'), ''), v_invoice.payment_means_code),
    exchange_rate = COALESCE((p_header->>'exchange_rate')::numeric, v_invoice.exchange_rate),
    currency = COALESCE(NULLIF(trim(p_header->>'currency'), ''), v_invoice.currency),
    nrs_payment_status = COALESCE(NULLIF(upper(trim(p_header->>'nrs_payment_status')), ''), v_invoice.nrs_payment_status),
    updated_at = now()
  WHERE id = p_invoice_id AND company_id = p_company_id
  RETURNING * INTO v_updated_invoice;

  -- 8. Delete existing lines (within the same atomic transaction)
  DELETE FROM public.invoice_lines
  WHERE invoice_id = p_invoice_id;

  -- 9. Insert replacement lines
  v_pos := 0;
  FOR v_line IN SELECT * FROM jsonb_array_elements(p_lines)
  LOOP
    v_desc := trim(v_line->>'description');
    v_qty := (v_line->>'qty')::numeric;
    v_unit_price := COALESCE((v_line->>'unit_price')::numeric, 0);
    v_discount := COALESCE((v_line->>'discount_amount')::numeric, 0);
    v_tax_rate := COALESCE((v_line->>'tax_rate')::numeric, 0);
    v_cat := COALESCE(NULLIF(trim(v_line->>'tax_category'), ''), 'S');
    v_net := (v_qty * v_unit_price) - v_discount;
    IF v_cat IN ('Z', 'E', 'O') THEN
      v_line_tax := 0;
    ELSE
      v_line_tax := v_net * (v_tax_rate / 100.0);
    END IF;
    v_line_total := v_net + v_line_tax;
    v_unit_code := upper(COALESCE(NULLIF(trim(v_line->>'unit_code'), ''), 'EA'));

    IF NULLIF(trim(v_line->>'product_id'), '') IS NOT NULL THEN
      v_product_id := (v_line->>'product_id')::uuid;
    ELSE
      v_product_id := NULL;
    END IF;

    INSERT INTO public.invoice_lines (
      invoice_id,
      product_id,
      description,
      qty,
      unit_price,
      tax_rate,
      line_total,
      position,
      net_amount,
      tax_amount,
      taxable_amount,
      discount_amount,
      unit_code,
      tax_category,
      tax_scheme,
      item_classification_code,
      hsn_code,
      product_category
    ) VALUES (
      p_invoice_id,
      v_product_id,
      v_desc,
      v_qty,
      v_unit_price,
      v_tax_rate,
      v_line_total,
      v_pos,
      v_net,
      v_line_tax,
      v_net,
      v_discount,
      v_unit_code,
      v_cat,
      'VAT',
      NULLIF(trim(v_line->>'item_classification_code'), ''),
      NULLIF(trim(v_line->>'hsn_code'), ''),
      NULLIF(trim(v_line->>'product_category'), '')
    );

    v_pos := v_pos + 1;
  END LOOP;

  RETURN to_jsonb(v_updated_invoice);
END;
$$;

CREATE OR REPLACE FUNCTION public.accounting_process_pending_invoice_postings(p_company_id uuid, p_limit integer DEFAULT 25)
RETURNS TABLE(invoice_id uuid, status text, journal_id uuid, error text)
LANGUAGE plpgsql SECURITY DEFINER SET search_path = ''
AS $$
DECLARE
  v_row record;
  v_journal uuid;
  v_error text;
BEGIN
  IF NOT (auth.uid() IS NULL AND COALESCE(auth.jwt() ->> 'role', '') = 'service_role') THEN
    PERFORM private.accounting_assert_access(p_company_id, false);
  END IF;
  IF p_limit < 1 OR p_limit > 100 THEN RAISE EXCEPTION 'Batch size must be between 1 and 100'; END IF;

  FOR v_row IN
    SELECT q.invoice_id
      FROM public.accounting_invoice_posting_queue q
     WHERE q.company_id = p_company_id AND q.status IN ('queued', 'failed')
     ORDER BY q.queued_at
     LIMIT p_limit
     FOR UPDATE SKIP LOCKED
  LOOP
    BEGIN
      v_journal := public.accounting_process_invoice(p_company_id, v_row.invoice_id);
      invoice_id := v_row.invoice_id;
      status := 'posted';
      journal_id := v_journal;
      error := NULL;
      RETURN NEXT;
    EXCEPTION WHEN OTHERS THEN
      v_error := SQLERRM;
      UPDATE public.accounting_invoice_posting_queue q
         SET status = 'failed', attempts = q.attempts + 1,
             last_error = left(v_error, 1000), updated_at = now()
       WHERE q.company_id = p_company_id AND q.invoice_id = v_row.invoice_id;
      invoice_id := v_row.invoice_id;
      status := 'failed';
      journal_id := NULL;
      error := v_error;
      RETURN NEXT;
    END;
  END LOOP;
END;
$$;
REVOKE ALL ON FUNCTION public.accounting_process_pending_invoice_postings(uuid, integer) FROM PUBLIC, anon;
GRANT EXECUTE ON FUNCTION public.accounting_process_pending_invoice_postings(uuid, integer) TO authenticated, service_role;

CREATE OR REPLACE FUNCTION public.accounting_retry_invoice_posting(p_company_id uuid, p_invoice_id uuid)
RETURNS jsonb
LANGUAGE plpgsql SECURITY DEFINER SET search_path = ''
AS $$
DECLARE
  v_journal uuid;
  v_error text;
BEGIN
  PERFORM private.accounting_assert_access(p_company_id, false);
  IF NOT EXISTS (
    SELECT 1 FROM public.accounting_invoice_posting_queue q
     WHERE q.company_id = p_company_id AND q.invoice_id = p_invoice_id
       AND q.status IN ('queued', 'failed')
  ) THEN
    RAISE EXCEPTION 'Invoice posting is not eligible for retry';
  END IF;

  BEGIN
    v_journal := public.accounting_process_invoice(p_company_id, p_invoice_id);
    RETURN jsonb_build_object('ok', true, 'journal_id', v_journal);
  EXCEPTION WHEN OTHERS THEN
    v_error := SQLERRM;
    UPDATE public.accounting_invoice_posting_queue q
       SET status = 'failed', attempts = q.attempts + 1,
           last_error = left(v_error, 1000), updated_at = now()
     WHERE q.company_id = p_company_id AND q.invoice_id = p_invoice_id;
    RETURN jsonb_build_object('ok', false);
  END;
END;
$$;
REVOKE ALL ON FUNCTION public.accounting_retry_invoice_posting(uuid, uuid) FROM PUBLIC, anon;
GRANT EXECUTE ON FUNCTION public.accounting_retry_invoice_posting(uuid, uuid) TO authenticated;

COMMIT;
