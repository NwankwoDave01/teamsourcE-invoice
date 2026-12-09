-- =============================================================================
-- Migration: Real Invoice Payment Status Lifecycle
-- Keeps NRS compliance status (invoices.status) separate from application
-- payment status (invoices.payment_status: Pending | Partially Paid | Paid).
-- Driven by confirmed rows in accounting_customer_payments and
-- accounting_customer_payment_allocations.
-- =============================================================================

DO $$ BEGIN
  CREATE TYPE public.invoice_payment_status AS ENUM ('Pending', 'Partially Paid', 'Paid');
EXCEPTION WHEN duplicate_object THEN NULL; END $$;

ALTER TABLE public.invoices
  ADD COLUMN IF NOT EXISTS payment_status public.invoice_payment_status NOT NULL DEFAULT 'Pending',
  ADD COLUMN IF NOT EXISTS amount_paid NUMERIC NOT NULL DEFAULT 0;

-- Ensure amount_paid is never negative
DO $$ BEGIN
  ALTER TABLE public.invoices
    ADD CONSTRAINT invoices_amount_paid_non_negative CHECK (amount_paid >= 0);
EXCEPTION WHEN duplicate_object THEN NULL; END $$;

-- Recalculate payment_status and amount_paid for a single invoice
CREATE OR REPLACE FUNCTION public.recalculate_invoice_payment_status(
  p_invoice_id UUID,
  p_company_id UUID
)
RETURNS VOID
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = public
AS $$
DECLARE
  v_total NUMERIC := 0;
  v_paid NUMERIC := 0;
  v_status public.invoice_payment_status := 'Pending';
BEGIN
  SELECT COALESCE(total, 0)
    INTO v_total
    FROM public.invoices
   WHERE id = p_invoice_id
     AND company_id = p_company_id
   FOR UPDATE;

  IF NOT FOUND THEN
    RETURN;
  END IF;

  SELECT COALESCE(SUM(a.amount), 0)
    INTO v_paid
    FROM public.accounting_customer_payment_allocations a
    JOIN public.accounting_customer_payments p
      ON p.id = a.payment_id
     AND p.company_id = a.company_id
   WHERE a.invoice_id = p_invoice_id
     AND a.company_id = p_company_id
     AND p.status = 'confirmed';

  IF v_paid <= 0 THEN
    v_status := 'Pending';
  ELSIF v_total > 0 AND v_paid >= v_total THEN
    v_status := 'Paid';
  ELSE
    v_status := 'Partially Paid';
  END IF;

  UPDATE public.invoices
     SET amount_paid = v_paid,
         payment_status = v_status
   WHERE id = p_invoice_id
     AND company_id = p_company_id;
END;
$$;

-- Trigger function for allocation changes
CREATE OR REPLACE FUNCTION public.trg_sync_invoice_payment_from_allocation()
RETURNS TRIGGER
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = public
AS $$
BEGIN
  IF TG_OP = 'DELETE' THEN
    PERFORM public.recalculate_invoice_payment_status(OLD.invoice_id, OLD.company_id);
    RETURN OLD;
  END IF;

  PERFORM public.recalculate_invoice_payment_status(NEW.invoice_id, NEW.company_id);
  IF TG_OP = 'UPDATE' AND (OLD.invoice_id IS DISTINCT FROM NEW.invoice_id OR OLD.company_id IS DISTINCT FROM NEW.company_id) THEN
    PERFORM public.recalculate_invoice_payment_status(OLD.invoice_id, OLD.company_id);
  END IF;
  RETURN NEW;
END;
$$;

DROP TRIGGER IF EXISTS trg_accounting_allocations_sync_invoice_payment ON public.accounting_customer_payment_allocations;
CREATE TRIGGER trg_accounting_allocations_sync_invoice_payment
  AFTER INSERT OR UPDATE OR DELETE ON public.accounting_customer_payment_allocations
  FOR EACH ROW
  EXECUTE FUNCTION public.trg_sync_invoice_payment_from_allocation();

-- Trigger function when a customer payment status changes (confirmed / reversed / cancelled)
CREATE OR REPLACE FUNCTION public.trg_sync_invoice_payment_from_payment()
RETURNS TRIGGER
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = public
AS $$
DECLARE
  v_alloc RECORD;
BEGIN
  IF NEW.status IS NOT DISTINCT FROM OLD.status THEN
    RETURN NEW;
  END IF;

  FOR v_alloc IN
    SELECT DISTINCT invoice_id, company_id
      FROM public.accounting_customer_payment_allocations
     WHERE payment_id = NEW.id
       AND company_id = NEW.company_id
  LOOP
    PERFORM public.recalculate_invoice_payment_status(v_alloc.invoice_id, v_alloc.company_id);
  END LOOP;

  RETURN NEW;
END;
$$;

DROP TRIGGER IF EXISTS trg_accounting_payments_sync_invoice_payment ON public.accounting_customer_payments;
CREATE TRIGGER trg_accounting_payments_sync_invoice_payment
  AFTER UPDATE OF status ON public.accounting_customer_payments
  FOR EACH ROW
  EXECUTE FUNCTION public.trg_sync_invoice_payment_from_payment();

-- Secure RPC to record, confirm, and allocate a customer payment to an invoice
CREATE OR REPLACE FUNCTION public.record_invoice_payment(
  p_company_id UUID,
  p_invoice_id UUID,
  p_amount NUMERIC,
  p_payment_date DATE,
  p_payment_method TEXT DEFAULT 'bank_transfer',
  p_reference TEXT DEFAULT NULL,
  p_allow_overpayment BOOLEAN DEFAULT false
)
RETURNS JSONB
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = public
AS $$
DECLARE
  v_uid UUID := auth.uid();
  v_invoice public.invoices%ROWTYPE;
  v_paid NUMERIC := 0;
  v_outstanding NUMERIC := 0;
  v_payment_id UUID;
  v_payment_number TEXT;
BEGIN
  IF v_uid IS NULL THEN
    RAISE EXCEPTION 'Authentication required' USING ERRCODE = '42501';
  END IF;

  IF NOT (
    public.has_role(v_uid, 'company_admin', p_company_id)
    OR public.has_role(v_uid, 'finance_officer', p_company_id)
  ) THEN
    RAISE EXCEPTION 'Insufficient permissions to record payments' USING ERRCODE = '42501';
  END IF;

  IF p_amount IS NULL OR p_amount <= 0 THEN
    RAISE EXCEPTION 'Payment amount must be greater than zero' USING ERRCODE = '22023';
  END IF;

  SELECT *
    INTO v_invoice
    FROM public.invoices
   WHERE id = p_invoice_id
     AND company_id = p_company_id
   FOR UPDATE;

  IF NOT FOUND THEN
    RAISE EXCEPTION 'Invoice not found in active company' USING ERRCODE = 'P0002';
  END IF;

  SELECT COALESCE(SUM(a.amount), 0)
    INTO v_paid
    FROM public.accounting_customer_payment_allocations a
    JOIN public.accounting_customer_payments p
      ON p.id = a.payment_id
     AND p.company_id = a.company_id
   WHERE a.invoice_id = p_invoice_id
     AND a.company_id = p_company_id
     AND p.status = 'confirmed';

  v_outstanding := GREATEST(COALESCE(v_invoice.total, 0) - v_paid, 0);

  IF NOT p_allow_overpayment AND p_amount > v_outstanding THEN
    RAISE EXCEPTION 'Payment amount (%) exceeds outstanding balance (%)', p_amount, v_outstanding
      USING ERRCODE = '23514';
  END IF;

  v_payment_number := 'PAY-' || to_char(now(), 'YYYYMMDDHH24MISS') || '-' || substr(gen_random_uuid()::text, 1, 4);

  INSERT INTO public.accounting_customer_payments (
    company_id,
    customer_id,
    payment_number,
    payment_date,
    amount,
    currency,
    payment_method,
    reference,
    status,
    confirmed_by,
    confirmed_at
  )
  VALUES (
    p_company_id,
    v_invoice.customer_id,
    v_payment_number,
    COALESCE(p_payment_date, CURRENT_DATE),
    p_amount,
    COALESCE(v_invoice.currency, 'NGN'),
    COALESCE(NULLIF(btrim(p_payment_method), ''), 'bank_transfer'),
    NULLIF(btrim(p_reference), ''),
    'confirmed',
    v_uid,
    now()
  )
  RETURNING id INTO v_payment_id;

  INSERT INTO public.accounting_customer_payment_allocations (
    company_id,
    payment_id,
    invoice_id,
    amount
  )
  VALUES (
    p_company_id,
    v_payment_id,
    p_invoice_id,
    p_amount
  );

  SELECT * INTO v_invoice FROM public.invoices WHERE id = p_invoice_id AND company_id = p_company_id;

  RETURN jsonb_build_object(
    'payment_id', v_payment_id,
    'payment_number', v_payment_number,
    'invoice_id', p_invoice_id,
    'amount_paid', v_invoice.amount_paid,
    'payment_status', v_invoice.payment_status
  );
END;
$$;

REVOKE ALL ON FUNCTION public.recalculate_invoice_payment_status(UUID, UUID) FROM PUBLIC, anon, authenticated;
REVOKE ALL ON FUNCTION public.record_invoice_payment(UUID, UUID, NUMERIC, DATE, TEXT, TEXT, BOOLEAN) FROM PUBLIC, anon;
GRANT EXECUTE ON FUNCTION public.record_invoice_payment(UUID, UUID, NUMERIC, DATE, TEXT, TEXT, BOOLEAN) TO authenticated;

-- Backfill existing invoices
DO $$
DECLARE
  v_inv RECORD;
BEGIN
  FOR v_inv IN SELECT id, company_id FROM public.invoices LOOP
    PERFORM public.recalculate_invoice_payment_status(v_inv.id, v_inv.company_id);
  END LOOP;
END $$;
