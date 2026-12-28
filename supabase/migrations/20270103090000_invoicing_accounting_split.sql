-- Invoicing and accounting are separated.
--
-- Invoicing owns its payments and never waits for accounting: nothing that belongs to
-- accounting runs while an invoice is saved. Accounting is a switch for each company. When
-- it is on, its scheduled worker collects signed invoices and recorded payments afterwards,
-- keeps what it could not enter with the reason, and tries again. It never writes to invoices.
--
-- Existing data: no invoice, payment or journal is changed. Accounting stays on only for
-- companies that already have entries. Signed invoices it never collected are marked
-- 'skipped', so they are not entered without somebody asking for it.

DO $$
BEGIN
  -- Payments move to invoicing. None had been recorded when this was written, so nothing is
  -- copied; stop instead of leaving a payment out.
  IF EXISTS (SELECT 1 FROM public.accounting_customer_payments) THEN
    RAISE EXCEPTION 'Customer payments already exist and must be moved to invoice_payments first';
  END IF;
END $$;

-- ===========================================================================
-- Invoicing: payments belong to the invoice.
-- ===========================================================================
CREATE TABLE public.invoice_payments (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  company_id uuid NOT NULL REFERENCES public.companies(id) ON DELETE CASCADE,
  invoice_id uuid NOT NULL,
  -- Made by the screen, so pressing the button twice records one payment.
  request_id uuid NOT NULL,
  payment_number text NOT NULL,
  amount numeric(20, 2) NOT NULL CHECK (amount > 0),
  payment_date date NOT NULL,
  method text NOT NULL CHECK (method IN ('bank_transfer', 'cash', 'card', 'cheque', 'pos', 'other')),
  reference text CHECK (length(reference) <= 200),
  notes text CHECK (length(notes) <= 1000),
  status text NOT NULL DEFAULT 'recorded' CHECK (status IN ('recorded', 'reversed')),
  recorded_by uuid REFERENCES auth.users(id) ON DELETE SET NULL,
  created_at timestamptz NOT NULL DEFAULT now(),
  reversal_date date,
  reversal_reason text CHECK (length(reversal_reason) <= 500),
  reversed_by uuid REFERENCES auth.users(id) ON DELETE SET NULL,
  reversed_at timestamptz,
  FOREIGN KEY (company_id, invoice_id) REFERENCES public.invoices(company_id, id) ON DELETE CASCADE,
  UNIQUE (company_id, id),
  UNIQUE (company_id, request_id),
  UNIQUE (company_id, payment_number),
  CHECK ((status = 'reversed') = (reversed_at IS NOT NULL AND reversal_date IS NOT NULL AND reversal_reason IS NOT NULL))
);
CREATE INDEX invoice_payments_invoice_idx ON public.invoice_payments (company_id, invoice_id);

ALTER TABLE public.invoice_payments ENABLE ROW LEVEL SECURITY;
REVOKE ALL ON public.invoice_payments FROM PUBLIC, anon, authenticated;
GRANT SELECT ON public.invoice_payments TO authenticated, service_role;
CREATE POLICY "Invoice managers view" ON public.invoice_payments FOR SELECT TO authenticated
  USING (public.is_company_member((SELECT auth.uid()), company_id) AND public.can_manage_invoices((SELECT auth.uid()), company_id));
CREATE POLICY tsflow_mfa_aal2_gate ON public.invoice_payments AS RESTRICTIVE FOR ALL TO authenticated
  USING (private.current_authenticated_session_is_active((SELECT auth.uid())) AND ((NOT private.user_mfa_needs_aal2((SELECT auth.uid()))) OR (SELECT auth.jwt() ->> 'aal') = 'aal2'));

-- The paid amount and status on an invoice come from its own payments, and from nothing else.
CREATE OR REPLACE FUNCTION private.recalculate_invoice_payment_status(p_company_id uuid, p_invoice_id uuid)
RETURNS void
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path TO ''
AS $function$
DECLARE
  v_total numeric;
  v_paid numeric;
  v_status public.invoice_payment_status;
BEGIN
  SELECT i.total INTO v_total FROM public.invoices i
  WHERE i.company_id = p_company_id AND i.id = p_invoice_id
  FOR UPDATE;
  IF NOT FOUND THEN RETURN; END IF;

  SELECT coalesce(sum(p.amount), 0) INTO v_paid FROM public.invoice_payments p
  WHERE p.company_id = p_company_id AND p.invoice_id = p_invoice_id AND p.status = 'recorded';

  v_status := CASE
    WHEN v_paid <= 0 THEN 'Pending'
    WHEN v_total > 0 AND v_paid >= round(v_total, 2) THEN 'Paid'
    ELSE 'Partially Paid' END::public.invoice_payment_status;

  UPDATE public.invoices i SET amount_paid = v_paid, payment_status = v_status
  WHERE i.company_id = p_company_id AND i.id = p_invoice_id
    AND (i.amount_paid IS DISTINCT FROM v_paid OR i.payment_status IS DISTINCT FROM v_status);
END;
$function$;

CREATE FUNCTION private.sync_invoice_from_payment()
RETURNS trigger
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path TO ''
AS $function$
BEGIN
  PERFORM private.recalculate_invoice_payment_status(NEW.company_id, NEW.invoice_id);
  RETURN NEW;
END;
$function$;
CREATE TRIGGER trg_invoice_payments_sync_invoice
AFTER INSERT OR UPDATE OF status, amount ON public.invoice_payments
FOR EACH ROW EXECUTE FUNCTION private.sync_invoice_from_payment();

CREATE FUNCTION public.invoice_record_payment(
  p_company_id uuid, p_invoice_id uuid, p_request_id uuid, p_amount numeric,
  p_payment_date date, p_method text, p_reference text DEFAULT NULL, p_notes text DEFAULT NULL
) RETURNS jsonb
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path TO ''
AS $function$
DECLARE
  v_uid uuid := auth.uid();
  v_invoice public.invoices%ROWTYPE;
  v_payment public.invoice_payments%ROWTYPE;
  v_left numeric;
BEGIN
  IF v_uid IS NULL OR public.is_company_member(v_uid, p_company_id) IS NOT TRUE
     OR public.can_manage_invoices(v_uid, p_company_id) IS NOT TRUE THEN
    RAISE EXCEPTION 'Only an administrator or finance officer can record payments' USING ERRCODE = '42501';
  END IF;
  IF p_request_id IS NULL THEN
    RAISE EXCEPTION 'A request ID is required' USING ERRCODE = '22023';
  END IF;

  SELECT * INTO v_invoice FROM public.invoices i
  WHERE i.company_id = p_company_id AND i.id = p_invoice_id
  FOR UPDATE;
  IF NOT FOUND THEN
    RAISE EXCEPTION 'Invoice not found' USING ERRCODE = 'P0002';
  END IF;

  SELECT * INTO v_payment FROM public.invoice_payments p
  WHERE p.company_id = p_company_id AND p.request_id = p_request_id;
  IF FOUND THEN
    IF v_payment.invoice_id <> p_invoice_id OR v_payment.amount <> p_amount THEN
      RAISE EXCEPTION 'This payment was already recorded with other details' USING ERRCODE = '23514';
    END IF;
  ELSE
    IF v_invoice.status::text NOT IN ('Signed', 'Confirmed') THEN
      RAISE EXCEPTION 'Payments can be recorded once the invoice is signed' USING ERRCODE = '23514';
    END IF;
    IF v_invoice.invoice_type = '380' THEN
      RAISE EXCEPTION 'A credit note does not take payments' USING ERRCODE = '23514';
    END IF;
    IF p_amount IS NULL OR p_amount <= 0 OR p_amount <> round(p_amount, 2) THEN
      RAISE EXCEPTION 'Enter an amount above zero with no more than 2 decimal places' USING ERRCODE = '22023';
    END IF;
    IF p_method IS NULL OR p_method NOT IN ('bank_transfer', 'cash', 'card', 'cheque', 'pos', 'other') THEN
      RAISE EXCEPTION 'Choose how the payment was made' USING ERRCODE = '22023';
    END IF;
    IF p_payment_date IS NULL OR p_payment_date > (now() AT TIME ZONE 'Africa/Lagos')::date THEN
      RAISE EXCEPTION 'The payment date cannot be in the future' USING ERRCODE = '22023';
    END IF;
    SELECT round(v_invoice.total, 2) - coalesce(sum(p.amount), 0) INTO v_left FROM public.invoice_payments p
    WHERE p.company_id = p_company_id AND p.invoice_id = p_invoice_id AND p.status = 'recorded';
    IF p_amount > v_left THEN
      RAISE EXCEPTION 'This is more than the amount still owed' USING ERRCODE = '23514';
    END IF;

    INSERT INTO public.invoice_payments (company_id, invoice_id, request_id, payment_number, amount, payment_date, method, reference, notes, recorded_by)
    VALUES (p_company_id, p_invoice_id, p_request_id,
      'PAY-' || pg_catalog.to_char(p_payment_date, 'YYYYMMDD') || '-' || upper(right(p_request_id::text, 8)),
      p_amount, p_payment_date, p_method, nullif(trim(p_reference), ''), nullif(trim(p_notes), ''), v_uid)
    RETURNING * INTO v_payment;

    INSERT INTO public.audit_logs (company_id, actor_id, actor_name, action, target, category)
    VALUES (p_company_id, v_uid, coalesce((SELECT p.display_name FROM public.profiles p WHERE p.id = v_uid), 'Company user'),
      'Recorded payment ' || v_payment.payment_number, v_invoice.number, 'Invoice');
  END IF;

  SELECT * INTO v_invoice FROM public.invoices i WHERE i.id = p_invoice_id;
  RETURN pg_catalog.jsonb_build_object('payment_id', v_payment.id, 'payment_number', v_payment.payment_number,
    'amount_paid', v_invoice.amount_paid, 'payment_status', v_invoice.payment_status);
END;
$function$;

CREATE FUNCTION public.invoice_reverse_payment(p_company_id uuid, p_payment_id uuid, p_reversal_date date, p_reason text)
RETURNS jsonb
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path TO ''
AS $function$
DECLARE
  v_uid uuid := auth.uid();
  v_payment public.invoice_payments%ROWTYPE;
  v_invoice public.invoices%ROWTYPE;
BEGIN
  IF v_uid IS NULL OR public.is_company_member(v_uid, p_company_id) IS NOT TRUE
     OR public.can_manage_invoices(v_uid, p_company_id) IS NOT TRUE THEN
    RAISE EXCEPTION 'Only an administrator or finance officer can reverse payments' USING ERRCODE = '42501';
  END IF;
  SELECT * INTO v_payment FROM public.invoice_payments p WHERE p.company_id = p_company_id AND p.id = p_payment_id;
  IF NOT FOUND THEN
    RAISE EXCEPTION 'Payment not found' USING ERRCODE = 'P0002';
  END IF;
  -- The invoice is locked first, as when a payment is recorded.
  PERFORM 1 FROM public.invoices i WHERE i.id = v_payment.invoice_id FOR UPDATE;
  SELECT * INTO v_payment FROM public.invoice_payments p WHERE p.id = p_payment_id FOR UPDATE;
  IF v_payment.status <> 'recorded' THEN
    RAISE EXCEPTION 'This payment was already reversed' USING ERRCODE = '23514';
  END IF;
  IF p_reversal_date IS NULL OR p_reversal_date < v_payment.payment_date OR p_reversal_date > (now() AT TIME ZONE 'Africa/Lagos')::date THEN
    RAISE EXCEPTION 'The reversal date must be between the payment date and today' USING ERRCODE = '22023';
  END IF;
  IF length(trim(coalesce(p_reason, ''))) < 3 THEN
    RAISE EXCEPTION 'Give a reason of at least 3 characters' USING ERRCODE = '22023';
  END IF;

  UPDATE public.invoice_payments p
  SET status = 'reversed', reversal_date = p_reversal_date, reversal_reason = trim(p_reason), reversed_by = v_uid, reversed_at = now()
  WHERE p.id = p_payment_id;

  SELECT * INTO v_invoice FROM public.invoices i WHERE i.id = v_payment.invoice_id;
  INSERT INTO public.audit_logs (company_id, actor_id, actor_name, action, target, category)
  VALUES (p_company_id, v_uid, coalesce((SELECT p.display_name FROM public.profiles p WHERE p.id = v_uid), 'Company user'),
    'Reversed payment ' || v_payment.payment_number, v_invoice.number, 'Invoice');
  RETURN pg_catalog.jsonb_build_object('payment_id', p_payment_id, 'amount_paid', v_invoice.amount_paid, 'payment_status', v_invoice.payment_status);
END;
$function$;

-- ===========================================================================
-- Nothing of accounting runs while an invoice is saved, and accounting does not write to it.
-- ===========================================================================
DROP TRIGGER trg_accounting_enqueue_signed_invoice ON public.invoices;
DROP TRIGGER trg_invoice_accounting_reconciliation_from_invoice ON public.invoices;
DROP TRIGGER trg_invoice_accounting_reconciliation_from_allocation ON public.accounting_customer_payment_allocations;
DROP TRIGGER trg_invoice_accounting_reconciliation_from_payment ON public.accounting_customer_payments;
DROP TRIGGER trg_invoice_accounting_reconciliation_from_journal ON public.accounting_journal_entries;
DROP TRIGGER trg_accounting_allocations_sync_invoice_payment ON public.accounting_customer_payment_allocations;
DROP TRIGGER trg_accounting_payments_sync_invoice_payment ON public.accounting_customer_payments;
DROP FUNCTION private.accounting_enqueue_signed_invoice();
DROP FUNCTION private.sync_invoice_accounting_reconciliation_from_invoice();
DROP FUNCTION private.sync_invoice_accounting_reconciliation_from_allocation();
DROP FUNCTION private.sync_invoice_accounting_reconciliation_from_payment();
DROP FUNCTION private.sync_invoice_accounting_reconciliation_from_journal();
DROP FUNCTION private.sync_invoice_payment_from_allocation();
DROP FUNCTION private.sync_invoice_payment_from_payment();
DROP FUNCTION private.recalculate_invoice_accounting_reconciliation(uuid, uuid);
COMMENT ON COLUMN public.invoices.accounting_reconciliation_status IS
  'No longer updated. accounting_invoice_posting_queue and accounting_payment_posting_queue say what accounting has entered.';

-- They required the ledger before a payment could be recorded. The two functions above replace them.
DROP FUNCTION public.record_invoice_payment(uuid, uuid, numeric, date, text, uuid, text, text);
DROP FUNCTION public.reverse_customer_payment(uuid, uuid, date, text);

-- A fault in accounting must not stop a business from registering. Switching accounting on
-- prepares the same defaults again.
CREATE OR REPLACE FUNCTION private.accounting_seed_new_company()
RETURNS trigger
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path TO ''
AS $function$
BEGIN
  BEGIN
    PERFORM private.accounting_seed_company_defaults(NEW.id);
  EXCEPTION WHEN OTHERS THEN
    RAISE WARNING 'Accounting defaults were not prepared for company %: %', NEW.id, SQLERRM;
  END;
  RETURN NEW;
END;
$function$;

-- ===========================================================================
-- Accounting: a switch for each company.
-- ===========================================================================
ALTER TABLE public.accounting_settings
  ADD COLUMN accounting_enabled boolean NOT NULL DEFAULT false,
  ADD COLUMN payments_bank_account_id uuid,
  ADD FOREIGN KEY (company_id, payments_bank_account_id) REFERENCES public.accounting_bank_accounts(company_id, id);

UPDATE public.accounting_settings s SET accounting_enabled = true
WHERE EXISTS (SELECT 1 FROM public.accounting_journal_entries j WHERE j.company_id = s.company_id)
   OR EXISTS (SELECT 1 FROM public.accounting_invoice_posting_queue q WHERE q.company_id = s.company_id);

-- Signed invoices accounting has never seen.
CREATE FUNCTION private.accounting_uncollected_invoices(p_company_id uuid)
RETURNS SETOF uuid
LANGUAGE sql
STABLE
SECURITY DEFINER
SET search_path TO ''
AS $function$
  SELECT i.id FROM public.invoices i
  WHERE i.company_id = p_company_id AND i.status::text IN ('Signed', 'Confirmed')
    AND (i.submission_status::text = 'signed' OR i.nrs_signed_at IS NOT NULL OR i.csid IS NOT NULL)
    AND NOT EXISTS (SELECT 1 FROM public.accounting_invoice_posting_queue q WHERE q.company_id = i.company_id AND q.invoice_id = i.id);
$function$;

INSERT INTO public.accounting_invoice_posting_queue (company_id, invoice_id, status)
SELECT s.company_id, u.id, 'skipped'
FROM public.accounting_settings s CROSS JOIN LATERAL private.accounting_uncollected_invoices(s.company_id) AS u(id)
WHERE s.accounting_enabled;

CREATE TABLE public.accounting_payment_posting_queue (
  payment_id uuid PRIMARY KEY,
  company_id uuid NOT NULL,
  -- 'payment' enters the payment; 'reversal' takes it out again.
  step text NOT NULL DEFAULT 'payment' CHECK (step IN ('payment', 'reversal')),
  status text NOT NULL DEFAULT 'queued' CHECK (status IN ('queued', 'failed', 'dead_letter', 'posted', 'skipped')),
  attempts integer NOT NULL DEFAULT 0,
  last_error text,
  next_attempt_at timestamptz,
  accounting_payment_id uuid,
  queued_at timestamptz NOT NULL DEFAULT now(),
  processed_at timestamptz,
  updated_at timestamptz NOT NULL DEFAULT now(),
  FOREIGN KEY (company_id, payment_id) REFERENCES public.invoice_payments(company_id, id) ON DELETE CASCADE,
  FOREIGN KEY (company_id, accounting_payment_id) REFERENCES public.accounting_customer_payments(company_id, id)
);
CREATE INDEX accounting_payment_posting_queue_company_idx ON public.accounting_payment_posting_queue (company_id, status);
ALTER TABLE public.accounting_payment_posting_queue ENABLE ROW LEVEL SECURITY;
REVOKE ALL ON public.accounting_payment_posting_queue FROM PUBLIC, anon, authenticated;
GRANT SELECT ON public.accounting_payment_posting_queue TO authenticated, service_role;
CREATE POLICY "Accounting roles view" ON public.accounting_payment_posting_queue FOR SELECT TO authenticated
  USING (public.is_company_member((SELECT auth.uid()), company_id)
    AND (public.has_role((SELECT auth.uid()), 'company_admin', company_id) OR public.has_role((SELECT auth.uid()), 'finance_officer', company_id)));
CREATE POLICY tsflow_mfa_aal2_gate ON public.accounting_payment_posting_queue AS RESTRICTIVE FOR ALL TO authenticated
  USING (private.current_authenticated_session_is_active((SELECT auth.uid())) AND ((NOT private.user_mfa_needs_aal2((SELECT auth.uid()))) OR (SELECT auth.jwt() ->> 'aal') = 'aal2'));

CREATE FUNCTION public.accounting_set_enabled(p_company_id uuid, p_enabled boolean)
RETURNS void
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path TO ''
AS $function$
DECLARE
  v_uid uuid := private.accounting_assert_access(p_company_id, true);
BEGIN
  IF p_enabled IS NULL THEN
    RAISE EXCEPTION 'Choose on or off' USING ERRCODE = '22023';
  END IF;
  IF p_enabled THEN
    PERFORM private.accounting_seed_company_defaults(p_company_id);
  END IF;
  PERFORM 1 FROM public.accounting_settings s WHERE s.company_id = p_company_id AND s.accounting_enabled <> p_enabled FOR UPDATE;
  IF NOT FOUND THEN RETURN; END IF;

  -- Only what is signed from now on is collected. Earlier invoices come in when asked for.
  IF p_enabled THEN
    INSERT INTO public.accounting_invoice_posting_queue (company_id, invoice_id, status)
    SELECT p_company_id, u, 'skipped' FROM private.accounting_uncollected_invoices(p_company_id) AS u
    ON CONFLICT (company_id, invoice_id) DO NOTHING;
  END IF;
  UPDATE public.accounting_settings s SET accounting_enabled = p_enabled, updated_by = v_uid, updated_at = now()
  WHERE s.company_id = p_company_id;
  PERFORM private.accounting_audit(p_company_id, v_uid, CASE WHEN p_enabled THEN 'settings.accounting_on' ELSE 'settings.accounting_off' END,
    'settings', p_company_id, '{}'::jsonb);
END;
$function$;

CREATE FUNCTION public.accounting_set_payments_account(p_company_id uuid, p_bank_account_id uuid)
RETURNS void
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path TO ''
AS $function$
DECLARE
  v_uid uuid := private.accounting_assert_access(p_company_id, true);
BEGIN
  IF NOT EXISTS (SELECT 1 FROM public.accounting_bank_accounts b WHERE b.company_id = p_company_id AND b.id = p_bank_account_id AND b.is_active) THEN
    RAISE EXCEPTION 'Choose an active bank or cash account of this company' USING ERRCODE = '22023';
  END IF;
  UPDATE public.accounting_settings s SET payments_bank_account_id = p_bank_account_id, updated_by = v_uid, updated_at = now()
  WHERE s.company_id = p_company_id;
  PERFORM private.accounting_audit(p_company_id, v_uid, 'settings.payments_account', 'bank_account', p_bank_account_id, '{}'::jsonb);
END;
$function$;

-- Bring in the signed invoices that were left out. Their payments follow them.
CREATE OR REPLACE FUNCTION public.accounting_enqueue_historical_signed_invoices(p_company_id uuid)
RETURNS integer
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path TO ''
AS $function$
DECLARE
  v_uid uuid := private.accounting_assert_access(p_company_id, false);
  v_count integer;
BEGIN
  IF NOT EXISTS (SELECT 1 FROM public.accounting_settings s WHERE s.company_id = p_company_id AND s.accounting_enabled) THEN
    RAISE EXCEPTION 'Switch accounting on first' USING ERRCODE = '23514';
  END IF;
  UPDATE public.accounting_invoice_posting_queue q SET status = 'queued', queued_at = now(), updated_at = now()
  WHERE q.company_id = p_company_id AND q.status = 'skipped';
  GET DIAGNOSTICS v_count = ROW_COUNT;
  PERFORM private.accounting_audit(p_company_id, v_uid, 'invoice_posting.backfill_enqueued', 'invoice', NULL,
    pg_catalog.jsonb_build_object('queued_count', v_count));
  RETURN v_count;
END;
$function$;

-- ===========================================================================
-- Accounting: enter a payment, or take it out again.
-- ===========================================================================
CREATE FUNCTION private.accounting_post_payment(p_company_id uuid, p_payment_id uuid)
RETURNS uuid
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path TO ''
AS $function$
DECLARE
  v_payment public.invoice_payments%ROWTYPE;
  v_invoice record;
  v_settings public.accounting_settings%ROWTYPE;
  v_bank public.accounting_bank_accounts%ROWTYPE;
  v_receivable uuid;
  v_period uuid;
  v_id uuid;
  v_journal uuid;
BEGIN
  SELECT * INTO v_payment FROM public.invoice_payments p WHERE p.company_id = p_company_id AND p.id = p_payment_id;
  SELECT i.number, i.customer_id, i.currency INTO v_invoice FROM public.invoices i WHERE i.company_id = p_company_id AND i.id = v_payment.invoice_id;
  SELECT * INTO v_settings FROM public.accounting_settings s WHERE s.company_id = p_company_id;
  IF upper(v_invoice.currency) <> v_settings.base_currency THEN
    RAISE EXCEPTION 'Invoice currency must match company base currency (%)', v_settings.base_currency;
  END IF;

  SELECT * INTO v_bank FROM public.accounting_bank_accounts b
  WHERE b.company_id = p_company_id AND b.id = v_settings.payments_bank_account_id AND b.is_active;
  IF NOT FOUND THEN
    -- With one account there is nothing to choose.
    SELECT * INTO v_bank FROM public.accounting_bank_accounts b
    WHERE b.company_id = p_company_id AND b.is_active
      AND NOT EXISTS (SELECT 1 FROM public.accounting_bank_accounts o WHERE o.company_id = p_company_id AND o.is_active AND o.id <> b.id);
    IF NOT FOUND THEN
      RAISE EXCEPTION 'Choose the bank or cash account that receives customer payments';
    END IF;
  END IF;
  SELECT c.accounts_receivable_id INTO v_receivable FROM public.accounting_control_accounts c WHERE c.company_id = p_company_id;
  IF v_receivable IS NULL THEN
    RAISE EXCEPTION 'Configure Accounts Receivable before entering payments';
  END IF;
  SELECT p.id INTO v_period FROM public.accounting_periods p
  WHERE p.company_id = p_company_id AND p.status = 'open' AND v_payment.payment_date BETWEEN p.starts_on AND p.ends_on
  ORDER BY p.starts_on LIMIT 1 FOR SHARE;
  IF v_period IS NULL THEN
    RAISE EXCEPTION 'No open period contains the payment date';
  END IF;

  INSERT INTO public.accounting_customer_payments (company_id, customer_id, payment_number, payment_date, amount, currency, payment_method, bank_account_id, reference, notes, created_by)
  VALUES (p_company_id, v_invoice.customer_id, v_payment.payment_number, v_payment.payment_date, v_payment.amount, upper(v_invoice.currency),
    v_payment.method, v_bank.id, v_payment.reference, v_payment.notes, v_payment.recorded_by)
  RETURNING id INTO v_id;
  INSERT INTO public.accounting_customer_payment_allocations (company_id, payment_id, invoice_id, amount)
  VALUES (p_company_id, v_id, v_payment.invoice_id, v_payment.amount);

  v_journal := private.accounting_create_posted_journal(p_company_id, v_payment.payment_date, v_period,
    'Customer payment ' || v_payment.payment_number || ' for invoice ' || v_invoice.number, v_invoice.currency,
    pg_catalog.jsonb_build_array(
      pg_catalog.jsonb_build_object('account_id', v_bank.gl_account_id, 'debit', v_payment.amount, 'credit', 0, 'description', 'Payment for invoice ' || v_invoice.number),
      pg_catalog.jsonb_build_object('account_id', v_receivable, 'debit', 0, 'credit', v_payment.amount, 'description', 'Payment for invoice ' || v_invoice.number)),
    'customer_payment', v_id, v_payment.recorded_by, false);
  UPDATE public.accounting_customer_payments p
  SET status = 'confirmed', confirmed_by = v_payment.recorded_by, confirmed_at = now(), journal_id = v_journal, updated_at = now()
  WHERE p.company_id = p_company_id AND p.id = v_id;
  RETURN v_id;
END;
$function$;

CREATE FUNCTION private.accounting_unpost_payment(p_company_id uuid, p_payment_id uuid, p_accounting_payment_id uuid)
RETURNS void
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path TO ''
AS $function$
DECLARE
  v_payment public.invoice_payments%ROWTYPE;
  v_journal public.accounting_journal_entries%ROWTYPE;
  v_period uuid;
  v_id uuid;
BEGIN
  SELECT * INTO v_payment FROM public.invoice_payments p WHERE p.company_id = p_company_id AND p.id = p_payment_id;
  SELECT j.* INTO v_journal FROM public.accounting_journal_entries j
  JOIN public.accounting_customer_payments p ON p.company_id = j.company_id AND p.journal_id = j.id
  WHERE p.company_id = p_company_id AND p.id = p_accounting_payment_id
  FOR UPDATE OF j;
  IF NOT FOUND THEN
    RAISE EXCEPTION 'The entry for this payment was not found';
  END IF;

  -- Somebody may already have reversed the entry in the journals.
  IF v_journal.status = 'posted' THEN
    SELECT p.id INTO v_period FROM public.accounting_periods p
    WHERE p.company_id = p_company_id AND p.status = 'open' AND v_payment.reversal_date BETWEEN p.starts_on AND p.ends_on
    ORDER BY p.starts_on LIMIT 1 FOR SHARE;
    IF v_period IS NULL THEN
      RAISE EXCEPTION 'No open period contains the reversal date';
    END IF;
    PERFORM pg_catalog.pg_advisory_xact_lock(pg_catalog.hashtextextended(p_company_id::text || ':' || v_payment.reversal_date::text, 0));
    INSERT INTO public.accounting_journal_entries (company_id, journal_number, journal_date, period_id, description, reference, currency, status,
      source_module, source_record_id, reversal_of_journal_id, created_by, submitted_by, submitted_at, approved_by, approved_at, posted_by, posted_at)
    VALUES (p_company_id,
      'JER-' || pg_catalog.to_char(v_payment.reversal_date, 'YYYYMMDD') || '-' || lpad((SELECT (count(*) + 1)::text FROM public.accounting_journal_entries j
        WHERE j.company_id = p_company_id AND j.journal_number LIKE 'JER-' || pg_catalog.to_char(v_payment.reversal_date, 'YYYYMMDD') || '-%'), 5, '0'),
      v_payment.reversal_date, v_period, 'Reversal: ' || v_journal.description, v_payment.reversal_reason, v_journal.currency, 'draft',
      'accounting', v_journal.id, v_journal.id, v_payment.reversed_by, v_payment.reversed_by, now(), v_payment.reversed_by, now(), v_payment.reversed_by, now())
    RETURNING id INTO v_id;
    INSERT INTO public.accounting_journal_lines (company_id, journal_entry_id, line_number, account_id, description, debit, credit)
    SELECT l.company_id, v_id, l.line_number, l.account_id, 'Reversal: ' || coalesce(l.description, ''), l.credit, l.debit
    FROM public.accounting_journal_lines l WHERE l.company_id = p_company_id AND l.journal_entry_id = v_journal.id;
    UPDATE public.accounting_journal_entries j SET status = 'posted', updated_at = now() WHERE j.id = v_id;
    UPDATE public.accounting_journal_entries j SET status = 'reversed', updated_at = now() WHERE j.id = v_journal.id;
    PERFORM private.accounting_audit(p_company_id, v_payment.reversed_by, 'journal.reversed', 'journal', v_journal.id,
      pg_catalog.jsonb_build_object('reversal_journal_id', v_id, 'reason', v_payment.reversal_reason));
  END IF;
  UPDATE public.accounting_customer_payments p SET status = 'refunded', updated_at = now()
  WHERE p.company_id = p_company_id AND p.id = p_accounting_payment_id;
END;
$function$;

-- ===========================================================================
-- Accounting: the worker. Runs every minute, after and apart from invoicing.
-- ===========================================================================
-- 2, 4, 8 ... 60 minutes apart, then once a day until it works.
CREATE FUNCTION private.accounting_next_attempt(p_attempts integer, p_max integer)
RETURNS timestamptz
LANGUAGE sql
STABLE
SET search_path TO ''
AS $function$
  SELECT now() + CASE WHEN p_attempts >= p_max THEN interval '1 day'
    ELSE pg_catalog.make_interval(mins => least(60, power(2, least(p_attempts, 6))::integer)) END;
$function$;

CREATE FUNCTION private.accounting_collect(p_company_id uuid)
RETURNS void
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path TO ''
AS $function$
BEGIN
  INSERT INTO public.accounting_invoice_posting_queue (company_id, invoice_id, status)
  SELECT p_company_id, u, 'queued' FROM private.accounting_uncollected_invoices(p_company_id) AS u
  ON CONFLICT (company_id, invoice_id) DO NOTHING;

  INSERT INTO public.accounting_payment_posting_queue (payment_id, company_id)
  SELECT p.id, p.company_id FROM public.invoice_payments p
  JOIN public.accounting_invoice_posting_queue q ON q.company_id = p.company_id AND q.invoice_id = p.invoice_id AND q.status <> 'skipped'
  WHERE p.company_id = p_company_id AND p.status = 'recorded'
  ON CONFLICT (payment_id) DO NOTHING;

  -- A reversed payment is taken out of the accounts, or left out if it never got in.
  UPDATE public.accounting_payment_posting_queue w
  SET step = CASE WHEN w.status = 'posted' THEN 'reversal' ELSE w.step END,
      status = CASE WHEN w.status = 'posted' THEN 'queued' ELSE 'skipped' END,
      attempts = 0, last_error = NULL, next_attempt_at = NULL, queued_at = now(), updated_at = now()
  FROM public.invoice_payments p
  WHERE p.id = w.payment_id AND w.company_id = p_company_id AND p.status = 'reversed' AND w.step = 'payment' AND w.status <> 'skipped';
END;
$function$;

CREATE FUNCTION private.accounting_process_pending_payments(p_company_id uuid, p_limit integer)
RETURNS integer
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path TO ''
AS $function$
DECLARE
  v_row public.accounting_payment_posting_queue%ROWTYPE;
  v_id uuid;
  v_error text;
  v_done integer := 0;
BEGIN
  FOR v_row IN
    SELECT w.* FROM public.accounting_payment_posting_queue w
    JOIN public.invoice_payments p ON p.id = w.payment_id
    -- The payment goes in after its invoice.
    JOIN public.accounting_invoice_posting_queue q ON q.company_id = p.company_id AND q.invoice_id = p.invoice_id AND q.status = 'posted'
    WHERE w.company_id = p_company_id AND w.status IN ('queued', 'failed', 'dead_letter')
      AND (w.next_attempt_at IS NULL OR w.next_attempt_at <= now())
    ORDER BY w.queued_at LIMIT p_limit
    FOR UPDATE OF w SKIP LOCKED
  LOOP
    BEGIN
      IF v_row.step = 'reversal' THEN
        PERFORM private.accounting_unpost_payment(p_company_id, v_row.payment_id, v_row.accounting_payment_id);
        v_id := v_row.accounting_payment_id;
      ELSE
        v_id := private.accounting_post_payment(p_company_id, v_row.payment_id);
      END IF;
      UPDATE public.accounting_payment_posting_queue w
      SET status = 'posted', accounting_payment_id = v_id, last_error = NULL, next_attempt_at = NULL, processed_at = now(), updated_at = now()
      WHERE w.payment_id = v_row.payment_id;
      v_done := v_done + 1;
    EXCEPTION WHEN OTHERS THEN
      v_error := left(SQLERRM, 1000);
      UPDATE public.accounting_payment_posting_queue w
      SET status = CASE WHEN w.attempts + 1 >= 8 THEN 'dead_letter' ELSE 'failed' END, attempts = w.attempts + 1,
          last_error = v_error, next_attempt_at = private.accounting_next_attempt(w.attempts + 1, 8), updated_at = now()
      WHERE w.payment_id = v_row.payment_id;
    END;
  END LOOP;
  RETURN v_done;
END;
$function$;

CREATE FUNCTION public.accounting_retry_payment_posting(p_company_id uuid, p_payment_id uuid)
RETURNS void
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path TO ''
AS $function$
DECLARE
  v_uid uuid := private.accounting_assert_access(p_company_id, false);
BEGIN
  UPDATE public.accounting_payment_posting_queue w SET status = 'queued', next_attempt_at = NULL, updated_at = now()
  WHERE w.company_id = p_company_id AND w.payment_id = p_payment_id AND w.status IN ('failed', 'dead_letter');
  IF FOUND THEN
    PERFORM private.accounting_audit(p_company_id, v_uid, 'payment_posting.manually_requeued', 'invoice_payment', p_payment_id, '{}'::jsonb);
  END IF;
END;
$function$;

-- As before, except: an invoice that keeps failing is tried again once a day instead of never.
CREATE OR REPLACE FUNCTION public.accounting_process_pending_invoice_postings(p_company_id uuid, p_limit integer DEFAULT 25)
RETURNS TABLE(invoice_id uuid, status text, journal_id uuid, error text)
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path TO ''
AS $function$
DECLARE
  v_row record;
  v_journal uuid;
  v_error text;
BEGIN
  IF auth.uid() IS NOT NULL OR coalesce(auth.jwt() ->> 'role', '') <> 'service_role' THEN
    PERFORM private.accounting_assert_access(p_company_id, false);
  END IF;
  IF p_limit < 1 OR p_limit > 100 THEN RAISE EXCEPTION 'Batch size must be between 1 and 100'; END IF;
  FOR v_row IN
    SELECT q.invoice_id FROM public.accounting_invoice_posting_queue q
    WHERE q.company_id = p_company_id
      AND (q.status IN ('queued', 'failed') OR (q.status = 'dead_letter' AND q.next_attempt_at IS NOT NULL))
      AND (q.next_attempt_at IS NULL OR q.next_attempt_at <= now())
    ORDER BY q.queued_at LIMIT p_limit
    FOR UPDATE SKIP LOCKED
  LOOP
    BEGIN
      v_journal := public.accounting_process_invoice(p_company_id, v_row.invoice_id);
      invoice_id := v_row.invoice_id; status := 'posted'; journal_id := v_journal; error := NULL;
      RETURN NEXT;
    EXCEPTION WHEN OTHERS THEN
      v_error := left(SQLERRM, 1000);
      UPDATE public.accounting_invoice_posting_queue q
      SET attempts = q.attempts + 1,
          status = CASE WHEN q.attempts + 1 >= q.max_attempts THEN 'dead_letter' ELSE 'failed' END,
          next_attempt_at = private.accounting_next_attempt(q.attempts + 1, q.max_attempts),
          last_error = v_error, updated_at = now()
      WHERE q.company_id = p_company_id AND q.invoice_id = v_row.invoice_id
      RETURNING q.status INTO status;
      invoice_id := v_row.invoice_id; journal_id := NULL; error := v_error;
      RETURN NEXT;
    END;
  END LOOP;
END;
$function$;

-- The existing schedule calls this every minute. One company's fault does not stop the others.
CREATE OR REPLACE FUNCTION private.accounting_process_all_pending_invoices(p_limit_per_company integer DEFAULT 25)
RETURNS integer
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path TO ''
AS $function$
DECLARE
  v_company uuid;
  v_count integer;
  v_done integer := 0;
BEGIN
  IF current_user <> 'postgres' THEN RAISE EXCEPTION 'Internal scheduler execution only'; END IF;
  IF p_limit_per_company < 1 OR p_limit_per_company > 100 THEN RAISE EXCEPTION 'Batch size must be between 1 and 100'; END IF;
  PERFORM pg_catalog.set_config('request.jwt.claims', '{"role":"service_role"}', true);
  FOR v_company IN SELECT s.company_id FROM public.accounting_settings s WHERE s.accounting_enabled ORDER BY s.company_id LOOP
    BEGIN
      PERFORM private.accounting_collect(v_company);
      SELECT count(*) INTO v_count FROM public.accounting_process_pending_invoice_postings(v_company, p_limit_per_company) r WHERE r.status = 'posted';
      v_done := v_done + v_count + private.accounting_process_pending_payments(v_company, p_limit_per_company);
    EXCEPTION WHEN OTHERS THEN
      RAISE WARNING 'Accounting was skipped for company %: %', v_company, SQLERRM;
    END;
  END LOOP;
  RETURN v_done;
END;
$function$;

-- The version that was running, with one change: it no longer locks the invoice, so
-- invoicing never waits for it. A lock of its own keeps two workers apart.
CREATE OR REPLACE FUNCTION public.accounting_process_invoice(p_company_id uuid, p_invoice_id uuid)
 RETURNS uuid
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO ''
AS $function$
DECLARE
  v_uid uuid;
  v_invoice public.invoices%ROWTYPE;
  v_control public.accounting_control_accounts%ROWTYPE;
  v_period public.accounting_periods%ROWTYPE;
  v_currency text;
  v_lines jsonb;
  v_journal uuid;
  v_is_credit boolean;
  v_cost numeric;
  v_product record;
  v_avg numeric;
  v_stock numeric;
  v_has_goods boolean;
  v_product_name text;
  v_product_sku text;
  v_location_name text;
BEGIN
  IF auth.uid() IS NULL AND coalesce(auth.jwt()->>'role', '') = 'service_role' THEN
    v_uid := NULL;
  ELSE
    v_uid := private.accounting_assert_access(p_company_id, false);
  END IF;

  PERFORM pg_catalog.pg_advisory_xact_lock(pg_catalog.hashtextextended('accounting-invoice:' || p_invoice_id::text, 0));
  SELECT * INTO v_invoice
  FROM public.invoices
  WHERE company_id = p_company_id AND id = p_invoice_id;
  IF NOT FOUND THEN RAISE EXCEPTION 'Invoice not found'; END IF;

  IF v_invoice.status::text NOT IN ('Signed', 'Confirmed')
     OR NOT (v_invoice.submission_status::text = 'signed'
             OR v_invoice.nrs_signed_at IS NOT NULL
             OR v_invoice.csid IS NOT NULL) THEN
    RAISE EXCEPTION 'Only NRS-signed invoices with compliance evidence can be posted';
  END IF;

  SELECT id INTO v_journal
  FROM public.accounting_journal_entries
  WHERE company_id = p_company_id
    AND source_module = 'invoice'
    AND source_record_id = p_invoice_id;
  IF v_journal IS NOT NULL THEN
    UPDATE public.accounting_invoice_posting_queue
       SET status = 'posted', journal_id = v_journal, processed_at = now(), updated_at = now()
     WHERE company_id = p_company_id AND invoice_id = p_invoice_id;
    RETURN v_journal;
  END IF;

  SELECT base_currency INTO v_currency
  FROM public.accounting_settings
  WHERE company_id = p_company_id;
  v_currency := coalesce(v_currency, 'NGN');
  IF upper(v_invoice.currency) <> v_currency THEN
    RAISE EXCEPTION 'Invoice currency must match company base currency (%)', v_currency;
  END IF;
  IF v_invoice.total <= 0 OR v_invoice.subtotal < 0 OR v_invoice.tax < 0
     OR abs(v_invoice.total - (v_invoice.subtotal + v_invoice.tax)) > 0.02 THEN
    RAISE EXCEPTION 'Invoice totals are invalid';
  END IF;

  SELECT * INTO v_period
  FROM public.accounting_periods
  WHERE company_id = p_company_id
    AND v_invoice.issue_date BETWEEN starts_on AND ends_on
    AND status = 'open'
  ORDER BY starts_on
  LIMIT 1
  FOR SHARE;
  IF NOT FOUND THEN RAISE EXCEPTION 'No open accounting period contains invoice issue date'; END IF;

  SELECT * INTO v_control
  FROM public.accounting_control_accounts
  WHERE company_id = p_company_id;
  IF NOT FOUND OR v_control.accounts_receivable_id IS NULL OR v_control.sales_revenue_id IS NULL THEN
    RAISE EXCEPTION 'Configure Accounts Receivable and Sales Revenue control accounts before invoice posting';
  END IF;
  IF v_invoice.tax > 0 AND v_control.output_vat_id IS NULL THEN
    RAISE EXCEPTION 'Configure Output VAT before posting taxable invoices';
  END IF;

  v_is_credit := v_invoice.invoice_type = '380';
  v_lines := jsonb_build_array(
    jsonb_build_object(
      'account_id', CASE WHEN v_is_credit THEN v_control.sales_revenue_id ELSE v_control.accounts_receivable_id END,
      'debit', CASE WHEN v_is_credit THEN v_invoice.subtotal ELSE v_invoice.total END,
      'credit', 0,
      'description', 'Invoice ' || v_invoice.number
    ),
    jsonb_build_object(
      'account_id', CASE WHEN v_is_credit THEN v_control.accounts_receivable_id ELSE v_control.sales_revenue_id END,
      'debit', 0,
      'credit', CASE WHEN v_is_credit THEN v_invoice.total ELSE v_invoice.subtotal END,
      'description', 'Invoice ' || v_invoice.number
    )
  );
  IF v_invoice.tax > 0 THEN
    v_lines := v_lines || jsonb_build_array(jsonb_build_object(
      'account_id', v_control.output_vat_id,
      'debit', CASE WHEN v_is_credit THEN v_invoice.tax ELSE 0 END,
      'credit', CASE WHEN v_is_credit THEN 0 ELSE v_invoice.tax END,
      'description', 'Output VAT - ' || v_invoice.number
    ));
  END IF;

  SELECT EXISTS (
    SELECT 1
    FROM public.invoice_lines l
    JOIN public.products p ON p.company_id = p_company_id AND p.id = l.product_id
    WHERE l.invoice_id = p_invoice_id AND p.item_type = 'goods'
  ) INTO v_has_goods;

  IF v_has_goods THEN
    IF v_control.inventory_asset_id IS NULL OR v_control.cost_of_goods_sold_id IS NULL THEN
      RAISE EXCEPTION 'Configure Inventory Asset and Cost of Goods Sold before posting goods invoices';
    END IF;
    IF NOT v_is_credit THEN
      FOR v_product IN
        SELECT
          l.product_id,
          coalesce(
            l.inventory_location_id,
            (SELECT il.id FROM public.accounting_inventory_locations il
             WHERE il.company_id = p_company_id AND il.is_active AND il.is_default LIMIT 1),
            (SELECT (array_agg(il.id ORDER BY il.id))[1]
             FROM public.accounting_inventory_locations il
             WHERE il.company_id = p_company_id AND il.is_active
             HAVING count(*) = 1)
          ) AS location_id,
          sum(l.qty)::numeric(20,4) AS qty
        FROM public.invoice_lines l
        JOIN public.products p ON p.company_id = p_company_id AND p.id = l.product_id AND p.item_type = 'goods'
        WHERE l.invoice_id = p_invoice_id AND l.product_id IS NOT NULL
        GROUP BY l.product_id, l.inventory_location_id
      LOOP
        IF v_product.location_id IS NULL THEN
          RAISE EXCEPTION 'An active default inventory location is required for goods invoice %', v_invoice.number;
        END IF;

        PERFORM pg_advisory_xact_lock(hashtextextended(
          p_company_id::text || ':' || v_product.product_id::text || ':' || v_product.location_id::text, 0
        ));

        SELECT
          coalesce(sum(quantity_in - quantity_out), 0),
          coalesce(sum(quantity_in * unit_cost) - sum(quantity_out * unit_cost), 0)
        INTO v_stock, v_cost
        FROM public.accounting_inventory_movements
        WHERE company_id = p_company_id
          AND product_id = v_product.product_id
          AND location_id = v_product.location_id
          AND movement_date <= v_invoice.issue_date;

        IF v_stock < v_product.qty OR v_stock <= 0 THEN
          SELECT p.name, p.sku, il.location_name
            INTO v_product_name, v_product_sku, v_location_name
          FROM public.products p
          LEFT JOIN public.accounting_inventory_locations il
            ON il.company_id = p_company_id AND il.id = v_product.location_id
          WHERE p.company_id = p_company_id AND p.id = v_product.product_id;

          RAISE EXCEPTION
            'Insufficient stock for % (SKU %): location %, required quantity %, available quantity %. Record a verified inventory opening or stock receipt before retrying.',
            coalesce(v_product_name, v_product.product_id::text),
            coalesce(v_product_sku, 'not recorded'),
            coalesce(v_location_name, v_product.location_id::text),
            v_product.qty,
            greatest(v_stock, 0);
        END IF;

        v_avg := v_cost / v_stock;
        IF v_avg < 0 THEN RAISE EXCEPTION 'Invalid weighted-average cost'; END IF;

        INSERT INTO public.accounting_inventory_movements(
          company_id, product_id, location_id, movement_date, movement_type,
          quantity_in, quantity_out, unit_cost, source_module, source_record_id, reference, created_by
        ) VALUES (
          p_company_id, v_product.product_id, v_product.location_id, v_invoice.issue_date,
          'sale_issue', 0, v_product.qty, round(v_avg, 4), 'invoice', p_invoice_id,
          v_invoice.number, v_uid
        );

        v_lines := v_lines || jsonb_build_array(
          jsonb_build_object(
            'account_id', v_control.cost_of_goods_sold_id,
            'debit', round(v_avg * v_product.qty, 4), 'credit', 0,
            'description', 'COGS - ' || v_invoice.number
          ),
          jsonb_build_object(
            'account_id', v_control.inventory_asset_id,
            'debit', 0, 'credit', round(v_avg * v_product.qty, 4),
            'description', 'Inventory issued - ' || v_invoice.number
          )
        );
      END LOOP;
    END IF;
  END IF;

  v_journal := private.accounting_create_posted_journal(
    p_company_id, v_invoice.issue_date, v_period.id,
    'Invoice posting: ' || v_invoice.number, v_currency, v_lines,
    'invoice', p_invoice_id, v_uid, false
  );

  UPDATE public.accounting_invoice_posting_queue
     SET status = 'posted', journal_id = v_journal, processed_at = now(),
         last_error = NULL, updated_at = now()
   WHERE company_id = p_company_id AND invoice_id = p_invoice_id;

  PERFORM private.accounting_audit(
    p_company_id, v_uid, 'invoice.posted_to_ledger', 'invoice', p_invoice_id,
    jsonb_build_object('journal_id', v_journal, 'invoice_number', v_invoice.number)
  );
  RETURN v_journal;
EXCEPTION WHEN OTHERS THEN
  UPDATE public.accounting_invoice_posting_queue
     SET status = 'failed', attempts = attempts + 1,
         last_error = left(sqlerrm, 1000), updated_at = now()
   WHERE company_id = p_company_id AND invoice_id = p_invoice_id;
  RAISE;
END;
$function$;

REVOKE ALL ON FUNCTION private.sync_invoice_from_payment() FROM PUBLIC, anon, authenticated, service_role;
REVOKE ALL ON FUNCTION private.accounting_uncollected_invoices(uuid) FROM PUBLIC, anon, authenticated, service_role;
REVOKE ALL ON FUNCTION private.accounting_post_payment(uuid, uuid) FROM PUBLIC, anon, authenticated, service_role;
REVOKE ALL ON FUNCTION private.accounting_unpost_payment(uuid, uuid, uuid) FROM PUBLIC, anon, authenticated, service_role;
REVOKE ALL ON FUNCTION private.accounting_next_attempt(integer, integer) FROM PUBLIC, anon, authenticated, service_role;
REVOKE ALL ON FUNCTION private.accounting_collect(uuid) FROM PUBLIC, anon, authenticated, service_role;
REVOKE ALL ON FUNCTION private.accounting_process_pending_payments(uuid, integer) FROM PUBLIC, anon, authenticated, service_role;
REVOKE ALL ON FUNCTION public.invoice_record_payment(uuid, uuid, uuid, numeric, date, text, text, text) FROM PUBLIC, anon;
GRANT EXECUTE ON FUNCTION public.invoice_record_payment(uuid, uuid, uuid, numeric, date, text, text, text) TO authenticated;
REVOKE ALL ON FUNCTION public.invoice_reverse_payment(uuid, uuid, date, text) FROM PUBLIC, anon;
GRANT EXECUTE ON FUNCTION public.invoice_reverse_payment(uuid, uuid, date, text) TO authenticated;
REVOKE ALL ON FUNCTION public.accounting_set_enabled(uuid, boolean) FROM PUBLIC, anon;
GRANT EXECUTE ON FUNCTION public.accounting_set_enabled(uuid, boolean) TO authenticated;
REVOKE ALL ON FUNCTION public.accounting_set_payments_account(uuid, uuid) FROM PUBLIC, anon;
GRANT EXECUTE ON FUNCTION public.accounting_set_payments_account(uuid, uuid) TO authenticated;
REVOKE ALL ON FUNCTION public.accounting_retry_payment_posting(uuid, uuid) FROM PUBLIC, anon;
GRANT EXECUTE ON FUNCTION public.accounting_retry_payment_posting(uuid, uuid) TO authenticated;
