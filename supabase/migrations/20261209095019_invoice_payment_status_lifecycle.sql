
-- Invoice payment lifecycle, integrated with the existing accounting subledger.
-- NRS invoice compliance status remains untouched.

DO $$
BEGIN
  CREATE TYPE public.invoice_payment_status AS ENUM ('Pending', 'Partially Paid', 'Paid');
EXCEPTION WHEN duplicate_object THEN NULL;
END $$;

ALTER TABLE public.invoices
  ADD COLUMN IF NOT EXISTS payment_status public.invoice_payment_status NOT NULL DEFAULT 'Pending',
  ADD COLUMN IF NOT EXISTS amount_paid numeric(20,4) NOT NULL DEFAULT 0;

DO $$
BEGIN
  ALTER TABLE public.invoices
    ADD CONSTRAINT invoices_amount_paid_non_negative CHECK (amount_paid >= 0);
EXCEPTION WHEN duplicate_object THEN NULL;
END $$;

CREATE INDEX IF NOT EXISTS accounting_customer_payment_allocations_invoice_idx
  ON public.accounting_customer_payment_allocations(company_id, invoice_id);

-- The cache columns are system-maintained. Authenticated clients cannot spoof them.
CREATE OR REPLACE FUNCTION private.guard_invoice_payment_summary()
RETURNS trigger
LANGUAGE plpgsql
SET search_path = pg_catalog, public
AS $$
BEGIN
  IF current_user <> 'postgres'
     AND (NEW.payment_status IS DISTINCT FROM OLD.payment_status
          OR NEW.amount_paid IS DISTINCT FROM OLD.amount_paid) THEN
    RAISE EXCEPTION 'Invoice payment summary is system-managed'
      USING ERRCODE = '42501';
  END IF;
  RETURN NEW;
END;
$$;

DROP TRIGGER IF EXISTS trg_guard_invoice_payment_summary ON public.invoices;
CREATE TRIGGER trg_guard_invoice_payment_summary
BEFORE UPDATE OF payment_status, amount_paid ON public.invoices
FOR EACH ROW EXECUTE FUNCTION private.guard_invoice_payment_summary();

CREATE OR REPLACE FUNCTION private.recalculate_invoice_payment_status(
  p_company_id uuid,
  p_invoice_id uuid
)
RETURNS void
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = ''
AS $$
DECLARE
  v_total numeric(20,4);
  v_paid numeric(20,4);
  v_status public.invoice_payment_status;
BEGIN
  SELECT i.total
    INTO v_total
    FROM public.invoices i
   WHERE i.company_id = p_company_id
     AND i.id = p_invoice_id
   FOR UPDATE;

  IF NOT FOUND THEN
    RETURN;
  END IF;

  SELECT COALESCE(SUM(a.amount), 0)
    INTO v_paid
    FROM public.accounting_customer_payment_allocations a
    JOIN public.accounting_customer_payments p
      ON p.company_id = a.company_id
     AND p.id = a.payment_id
   WHERE a.company_id = p_company_id
     AND a.invoice_id = p_invoice_id
     AND p.status = 'confirmed';

  v_status := CASE
    WHEN v_paid <= 0 THEN 'Pending'::public.invoice_payment_status
    WHEN v_total > 0 AND v_paid >= v_total THEN 'Paid'::public.invoice_payment_status
    ELSE 'Partially Paid'::public.invoice_payment_status
  END;

  UPDATE public.invoices
     SET amount_paid = v_paid,
         payment_status = v_status
   WHERE company_id = p_company_id
     AND id = p_invoice_id
     AND (amount_paid IS DISTINCT FROM v_paid OR payment_status IS DISTINCT FROM v_status);
END;
$$;

CREATE OR REPLACE FUNCTION private.sync_invoice_payment_from_allocation()
RETURNS trigger
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = ''
AS $$
BEGIN
  IF TG_OP = 'DELETE' THEN
    PERFORM private.recalculate_invoice_payment_status(OLD.company_id, OLD.invoice_id);
    RETURN OLD;
  END IF;

  PERFORM private.recalculate_invoice_payment_status(NEW.company_id, NEW.invoice_id);

  IF TG_OP = 'UPDATE'
     AND (OLD.company_id IS DISTINCT FROM NEW.company_id
          OR OLD.invoice_id IS DISTINCT FROM NEW.invoice_id) THEN
    PERFORM private.recalculate_invoice_payment_status(OLD.company_id, OLD.invoice_id);
  END IF;

  RETURN NEW;
END;
$$;

DROP TRIGGER IF EXISTS trg_accounting_allocations_sync_invoice_payment
  ON public.accounting_customer_payment_allocations;
CREATE TRIGGER trg_accounting_allocations_sync_invoice_payment
AFTER INSERT OR UPDATE OR DELETE ON public.accounting_customer_payment_allocations
FOR EACH ROW EXECUTE FUNCTION private.sync_invoice_payment_from_allocation();

CREATE OR REPLACE FUNCTION private.sync_invoice_payment_from_payment()
RETURNS trigger
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = ''
AS $$
DECLARE
  v_allocation record;
BEGIN
  IF NEW.status IS NOT DISTINCT FROM OLD.status THEN
    RETURN NEW;
  END IF;

  FOR v_allocation IN
    SELECT DISTINCT a.company_id, a.invoice_id
      FROM public.accounting_customer_payment_allocations a
     WHERE a.company_id = NEW.company_id
       AND a.payment_id = NEW.id
  LOOP
    PERFORM private.recalculate_invoice_payment_status(
      v_allocation.company_id, v_allocation.invoice_id
    );
  END LOOP;

  RETURN NEW;
END;
$$;

DROP TRIGGER IF EXISTS trg_accounting_payments_sync_invoice_payment
  ON public.accounting_customer_payments;
CREATE TRIGGER trg_accounting_payments_sync_invoice_payment
AFTER UPDATE OF status ON public.accounting_customer_payments
FOR EACH ROW EXECUTE FUNCTION private.sync_invoice_payment_from_payment();

-- Full reversal is supported through the accounting journal reversal workflow.
-- Partial refunds are intentionally not represented as full payment reversals.
CREATE OR REPLACE FUNCTION private.accounting_guard_payment_state()
RETURNS trigger
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = 'pg_catalog', 'public'
AS $$
DECLARE
  v_allocated numeric;
  v_valid_reversal boolean := false;
BEGIN
  IF OLD.status IN ('confirmed', 'voided', 'refunded')
     AND (to_jsonb(NEW) - 'updated_at') <> (to_jsonb(OLD) - 'updated_at') THEN

    IF TG_TABLE_NAME = 'accounting_customer_payments'
       AND OLD.status = 'confirmed'
       AND NEW.status = 'refunded'
       AND OLD.journal_id IS NOT NULL THEN
      SELECT EXISTS (
        SELECT 1
          FROM public.accounting_journal_entries original
          JOIN public.accounting_journal_entries reversal
            ON reversal.company_id = original.company_id
           AND reversal.reversal_of_journal_id = original.id
         WHERE original.company_id = OLD.company_id
           AND original.id = OLD.journal_id
           AND original.status = 'reversed'
           AND reversal.status = 'posted'
      ) INTO v_valid_reversal;
    END IF;

    IF NOT v_valid_reversal THEN
      RAISE EXCEPTION 'Confirmed or voided payments cannot be edited; use the accounting reversal workflow';
    END IF;
  END IF;

  IF OLD.status = 'draft' AND NEW.status = 'confirmed' THEN
    IF TG_TABLE_NAME = 'accounting_customer_payments' THEN
      SELECT COALESCE(SUM(amount), 0) INTO v_allocated
        FROM public.accounting_customer_payment_allocations
       WHERE company_id = NEW.company_id AND payment_id = NEW.id;
    ELSE
      SELECT COALESCE(SUM(amount), 0) INTO v_allocated
        FROM public.accounting_vendor_payment_allocations
       WHERE company_id = NEW.company_id AND payment_id = NEW.id;
    END IF;

    IF v_allocated > NEW.amount THEN
      RAISE EXCEPTION 'Payment allocations cannot exceed payment amount';
    END IF;
  END IF;

  RETURN NEW;
END;
$$;

CREATE OR REPLACE FUNCTION public.record_invoice_payment(
  p_company_id uuid,
  p_invoice_id uuid,
  p_amount numeric,
  p_payment_date date,
  p_payment_method text,
  p_bank_account_id uuid,
  p_reference text DEFAULT NULL,
  p_notes text DEFAULT NULL
)
RETURNS jsonb
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = ''
AS $$
DECLARE
  v_uid uuid;
  v_invoice public.invoices%ROWTYPE;
  v_paid numeric(20,4);
  v_outstanding numeric(20,4);
  v_payment_id uuid;
  v_payment_number text;
  v_journal_id uuid;
BEGIN
  v_uid := private.accounting_assert_access(p_company_id, false);

  IF p_amount IS NULL OR p_amount <= 0 THEN
    RAISE EXCEPTION 'Payment amount must be greater than zero' USING ERRCODE = '22023';
  END IF;
  IF p_payment_date IS NULL THEN
    RAISE EXCEPTION 'Payment date is required' USING ERRCODE = '22023';
  END IF;
  IF p_payment_method NOT IN ('cash', 'bank_transfer', 'card', 'cheque', 'pos', 'other') THEN
    RAISE EXCEPTION 'Unsupported payment method' USING ERRCODE = '22023';
  END IF;
  IF p_bank_account_id IS NULL THEN
    RAISE EXCEPTION 'Select an active bank or cash account' USING ERRCODE = '22023';
  END IF;

  SELECT *
    INTO v_invoice
    FROM public.invoices
   WHERE company_id = p_company_id AND id = p_invoice_id
   FOR UPDATE;

  IF NOT FOUND THEN
    RAISE EXCEPTION 'Invoice not found in this company' USING ERRCODE = 'P0002';
  END IF;
  IF v_invoice.status::text NOT IN ('Signed', 'Confirmed') THEN
    RAISE EXCEPTION 'Only signed or confirmed invoices can receive payments';
  END IF;
  IF v_invoice.customer_id IS NULL THEN
    RAISE EXCEPTION 'A customer must be assigned before recording a payment';
  END IF;
  IF NOT EXISTS (
    SELECT 1
      FROM public.accounting_journal_entries j
     WHERE j.company_id = p_company_id
       AND j.source_module = 'invoice'
       AND j.source_record_id = p_invoice_id
       AND j.status = 'posted'
  ) THEN
    RAISE EXCEPTION 'Invoice must be posted to the accounting ledger before payment';
  END IF;

  SELECT COALESCE(SUM(a.amount), 0)
    INTO v_paid
    FROM public.accounting_customer_payment_allocations a
    JOIN public.accounting_customer_payments p
      ON p.company_id = a.company_id AND p.id = a.payment_id
   WHERE a.company_id = p_company_id
     AND a.invoice_id = p_invoice_id
     AND p.status = 'confirmed';

  v_outstanding := GREATEST(v_invoice.total - v_paid, 0);
  IF p_amount > v_outstanding THEN
    RAISE EXCEPTION 'Payment amount (%) exceeds outstanding invoice balance (%)',
      p_amount, v_outstanding USING ERRCODE = '23514';
  END IF;

  v_payment_number := 'PAY-' || to_char(clock_timestamp(), 'YYYYMMDDHH24MISSMS')
    || '-' || upper(substr(replace(gen_random_uuid()::text, '-', ''), 1, 8));

  -- The established accounting workflow is used in its correct order:
  -- create draft -> allocate full payment -> confirm and post journal.
  v_payment_id := public.accounting_create_customer_payment(
    p_company_id,
    v_payment_number,
    p_payment_date,
    p_amount,
    v_invoice.currency,
    p_payment_method,
    p_bank_account_id,
    v_invoice.customer_id,
    p_reference,
    p_notes
  );

  PERFORM public.accounting_allocate_customer_payment(
    p_company_id, v_payment_id, p_invoice_id, p_amount
  );

  v_journal_id := public.accounting_confirm_customer_payment(
    p_company_id, v_payment_id
  );

  SELECT amount_paid, payment_status
    INTO v_paid, v_invoice.payment_status
    FROM public.invoices
   WHERE company_id = p_company_id AND id = p_invoice_id;

  RETURN jsonb_build_object(
    'payment_id', v_payment_id,
    'payment_number', v_payment_number,
    'journal_id', v_journal_id,
    'invoice_id', p_invoice_id,
    'amount_paid', v_paid,
    'payment_status', v_invoice.payment_status,
    'outstanding_balance', GREATEST(v_invoice.total - v_paid, 0)
  );
END;
$$;

CREATE OR REPLACE FUNCTION public.reverse_customer_payment(
  p_company_id uuid,
  p_payment_id uuid,
  p_reversal_date date,
  p_reason text
)
RETURNS jsonb
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = ''
AS $$
DECLARE
  v_uid uuid;
  v_payment public.accounting_customer_payments%ROWTYPE;
  v_period_id uuid;
  v_reversal_journal_id uuid;
BEGIN
  v_uid := private.accounting_assert_access(p_company_id, false);

  IF p_reversal_date IS NULL OR length(trim(COALESCE(p_reason, ''))) < 3 THEN
    RAISE EXCEPTION 'A reversal date and reason are required' USING ERRCODE = '22023';
  END IF;

  SELECT *
    INTO v_payment
    FROM public.accounting_customer_payments
   WHERE company_id = p_company_id AND id = p_payment_id
   FOR UPDATE;

  IF NOT FOUND OR v_payment.status <> 'confirmed' OR v_payment.journal_id IS NULL THEN
    RAISE EXCEPTION 'Only confirmed customer payments can be reversed';
  END IF;

  SELECT id
    INTO v_period_id
    FROM public.accounting_periods
   WHERE company_id = p_company_id
     AND status = 'open'
     AND p_reversal_date BETWEEN starts_on AND ends_on
   ORDER BY starts_on
   LIMIT 1
   FOR SHARE;

  IF v_period_id IS NULL THEN
    RAISE EXCEPTION 'Reversal date must fall within an open accounting period';
  END IF;

  v_reversal_journal_id := public.accounting_reverse_journal(
    p_company_id,
    v_payment.journal_id,
    p_reversal_date,
    v_period_id,
    p_reason
  );

  UPDATE public.accounting_customer_payments
     SET status = 'refunded', updated_at = now()
   WHERE company_id = p_company_id AND id = p_payment_id;

  PERFORM private.accounting_audit(
    p_company_id, v_uid, 'customer_payment.reversed', 'customer_payment', p_payment_id,
    jsonb_build_object(
      'original_journal_id', v_payment.journal_id,
      'reversal_journal_id', v_reversal_journal_id,
      'reason', trim(p_reason)
    )
  );

  RETURN jsonb_build_object(
    'payment_id', p_payment_id,
    'status', 'refunded',
    'reversal_journal_id', v_reversal_journal_id
  );
END;
$$;

REVOKE ALL ON FUNCTION private.guard_invoice_payment_summary() FROM PUBLIC, anon, authenticated;
REVOKE ALL ON FUNCTION private.recalculate_invoice_payment_status(uuid, uuid) FROM PUBLIC, anon, authenticated;
REVOKE ALL ON FUNCTION private.sync_invoice_payment_from_allocation() FROM PUBLIC, anon, authenticated;
REVOKE ALL ON FUNCTION private.sync_invoice_payment_from_payment() FROM PUBLIC, anon, authenticated;
REVOKE ALL ON FUNCTION public.record_invoice_payment(uuid, uuid, numeric, date, text, uuid, text, text) FROM PUBLIC, anon;
REVOKE ALL ON FUNCTION public.reverse_customer_payment(uuid, uuid, date, text) FROM PUBLIC, anon;
GRANT EXECUTE ON FUNCTION public.record_invoice_payment(uuid, uuid, numeric, date, text, uuid, text, text) TO authenticated;
GRANT EXECUTE ON FUNCTION public.reverse_customer_payment(uuid, uuid, date, text) TO authenticated;

-- Backfill the existing 62 invoices from confirmed accounting allocations.
UPDATE public.invoices i
   SET amount_paid = COALESCE((
         SELECT SUM(a.amount)
           FROM public.accounting_customer_payment_allocations a
           JOIN public.accounting_customer_payments p
             ON p.company_id = a.company_id AND p.id = a.payment_id
          WHERE a.company_id = i.company_id
            AND a.invoice_id = i.id
            AND p.status = 'confirmed'
       ), 0),
       payment_status = CASE
         WHEN COALESCE((
           SELECT SUM(a.amount)
             FROM public.accounting_customer_payment_allocations a
             JOIN public.accounting_customer_payments p
               ON p.company_id = a.company_id AND p.id = a.payment_id
            WHERE a.company_id = i.company_id
              AND a.invoice_id = i.id
              AND p.status = 'confirmed'
         ), 0) <= 0 THEN 'Pending'::public.invoice_payment_status
         WHEN i.total > 0 AND COALESCE((
           SELECT SUM(a.amount)
             FROM public.accounting_customer_payment_allocations a
             JOIN public.accounting_customer_payments p
               ON p.company_id = a.company_id AND p.id = a.payment_id
            WHERE a.company_id = i.company_id
              AND a.invoice_id = i.id
              AND p.status = 'confirmed'
         ), 0) >= i.total THEN 'Paid'::public.invoice_payment_status
         ELSE 'Partially Paid'::public.invoice_payment_status
       END;
