
BEGIN;

-- Internal payment primitives are no longer exposed as independent client RPCs.
-- The authenticated entry point is record_invoice_payment(), which performs
-- creation, allocation and confirmation atomically.
REVOKE EXECUTE ON FUNCTION public.accounting_create_customer_payment(uuid,text,date,numeric,text,text,uuid,uuid,text,text)
  FROM PUBLIC, anon, authenticated;
REVOKE EXECUTE ON FUNCTION public.accounting_allocate_customer_payment(uuid,uuid,uuid,numeric)
  FROM PUBLIC, anon, authenticated;
REVOKE EXECUTE ON FUNCTION public.accounting_confirm_customer_payment(uuid,uuid)
  FROM PUBLIC, anon, authenticated;

-- Payment allocations reserve the invoice balance while the payment is draft,
-- preventing multiple draft receipts from collectively exceeding the invoice.
CREATE OR REPLACE FUNCTION public.accounting_allocate_customer_payment(
  p_company_id uuid,
  p_payment_id uuid,
  p_invoice_id uuid,
  p_amount numeric
)
RETURNS uuid
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = ''
AS $$
DECLARE
  v_uid uuid;
  v_payment public.accounting_customer_payments%ROWTYPE;
  v_invoice public.invoices%ROWTYPE;
  v_allocated numeric;
  v_reserved numeric;
  v_id uuid;
BEGIN
  v_uid := private.accounting_assert_access(p_company_id, false);

  SELECT * INTO v_payment
    FROM public.accounting_customer_payments
   WHERE company_id = p_company_id AND id = p_payment_id
   FOR UPDATE;
  IF NOT FOUND OR v_payment.status <> 'draft' THEN
    RAISE EXCEPTION 'Only draft customer payments can be allocated';
  END IF;

  SELECT * INTO v_invoice
    FROM public.invoices
   WHERE company_id = p_company_id AND id = p_invoice_id
   FOR UPDATE;
  IF NOT FOUND
     OR v_invoice.status::text NOT IN ('Signed', 'Confirmed')
     OR v_payment.customer_id IS NULL
     OR v_payment.customer_id IS DISTINCT FROM v_invoice.customer_id THEN
    RAISE EXCEPTION 'Payment customer must match a signed/confirmed invoice customer';
  END IF;

  IF NOT EXISTS (
    SELECT 1
      FROM public.accounting_journal_entries j
     WHERE j.company_id = p_company_id
       AND j.source_module = 'invoice'
       AND j.source_record_id = p_invoice_id
       AND j.status = 'posted'
  ) THEN
    RAISE EXCEPTION 'Invoice must have an active posted ledger journal before payment allocation';
  END IF;

  IF v_payment.currency <> v_invoice.currency THEN
    RAISE EXCEPTION 'Payment and invoice currencies must match';
  END IF;

  SELECT COALESCE(SUM(a.amount), 0)
    INTO v_allocated
    FROM public.accounting_customer_payment_allocations a
   WHERE a.company_id = p_company_id AND a.payment_id = p_payment_id;

  SELECT COALESCE(SUM(a.amount), 0)
    INTO v_reserved
    FROM public.accounting_customer_payment_allocations a
    JOIN public.accounting_customer_payments p
      ON p.company_id = a.company_id AND p.id = a.payment_id
   WHERE a.company_id = p_company_id
     AND a.invoice_id = p_invoice_id
     AND p.status IN ('draft', 'confirmed');

  IF p_amount IS NULL OR p_amount <= 0
     OR v_allocated + p_amount > v_payment.amount
     OR v_reserved + p_amount > v_invoice.total THEN
    RAISE EXCEPTION 'Allocation exceeds payment amount or remaining invoice balance';
  END IF;

  INSERT INTO public.accounting_customer_payment_allocations(company_id, payment_id, invoice_id, amount)
  VALUES (p_company_id, p_payment_id, p_invoice_id, p_amount)
  RETURNING id INTO v_id;

  PERFORM private.accounting_audit(
    p_company_id, v_uid, 'customer_payment.allocated', 'customer_payment', p_payment_id,
    jsonb_build_object('invoice_id', p_invoice_id, 'amount', p_amount)
  );
  RETURN v_id;
END;
$$;

-- Confirmation independently revalidates every allocated invoice and its
-- posted journal while locking invoice rows in a deterministic order.
CREATE OR REPLACE FUNCTION public.accounting_confirm_customer_payment(
  p_company_id uuid,
  p_payment_id uuid
)
RETURNS uuid
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = ''
AS $$
DECLARE
  v_uid uuid;
  v_payment public.accounting_customer_payments%ROWTYPE;
  v_ctrl public.accounting_control_accounts%ROWTYPE;
  v_bank public.accounting_bank_accounts%ROWTYPE;
  v_period public.accounting_periods%ROWTYPE;
  v_alloc numeric;
  v_lines jsonb;
  v_journal uuid;
  v_invoice_id uuid;
  v_invoice_total numeric;
  v_invoice_customer_id uuid;
  v_invoice_status text;
  v_invoice_reserved numeric;
BEGIN
  v_uid := private.accounting_assert_access(p_company_id, false);

  SELECT * INTO v_payment
    FROM public.accounting_customer_payments
   WHERE company_id = p_company_id AND id = p_payment_id
   FOR UPDATE;
  IF NOT FOUND THEN
    RAISE EXCEPTION 'Customer payment not found';
  END IF;
  IF v_payment.status = 'confirmed' AND v_payment.journal_id IS NOT NULL THEN
    RETURN v_payment.journal_id;
  END IF;
  IF v_payment.status <> 'draft' THEN
    RAISE EXCEPTION 'Only draft customer payments can be confirmed';
  END IF;

  SELECT COALESCE(SUM(amount), 0)
    INTO v_alloc
    FROM public.accounting_customer_payment_allocations
   WHERE company_id = p_company_id AND payment_id = p_payment_id;
  IF v_alloc <> v_payment.amount THEN
    RAISE EXCEPTION 'Allocate the full payment amount to signed invoices before confirmation';
  END IF;

  IF NOT EXISTS (
    SELECT 1 FROM public.accounting_customer_payment_allocations
     WHERE company_id = p_company_id AND payment_id = p_payment_id
  ) THEN
    RAISE EXCEPTION 'A customer payment must be allocated to at least one invoice';
  END IF;

  FOR v_invoice_id IN
    SELECT DISTINCT a.invoice_id
      FROM public.accounting_customer_payment_allocations a
     WHERE a.company_id = p_company_id AND a.payment_id = p_payment_id
     ORDER BY a.invoice_id
  LOOP
    SELECT i.total, i.customer_id, i.status::text
      INTO v_invoice_total, v_invoice_customer_id, v_invoice_status
      FROM public.invoices i
     WHERE i.company_id = p_company_id AND i.id = v_invoice_id
     FOR UPDATE;

    IF NOT FOUND
       OR v_invoice_status NOT IN ('Signed', 'Confirmed')
       OR v_invoice_customer_id IS DISTINCT FROM v_payment.customer_id THEN
      RAISE EXCEPTION 'Payment allocations include an invalid invoice or customer';
    END IF;

    IF NOT EXISTS (
      SELECT 1
        FROM public.accounting_journal_entries j
       WHERE j.company_id = p_company_id
         AND j.source_module = 'invoice'
         AND j.source_record_id = v_invoice_id
         AND j.status = 'posted'
    ) THEN
      RAISE EXCEPTION 'Every allocated invoice must have an active posted ledger journal';
    END IF;

    SELECT COALESCE(SUM(a.amount), 0)
      INTO v_invoice_reserved
      FROM public.accounting_customer_payment_allocations a
      JOIN public.accounting_customer_payments p
        ON p.company_id = a.company_id AND p.id = a.payment_id
     WHERE a.company_id = p_company_id
       AND a.invoice_id = v_invoice_id
       AND p.status IN ('draft', 'confirmed');

    IF v_invoice_reserved > v_invoice_total THEN
      RAISE EXCEPTION 'Confirmed payment would exceed the remaining invoice balance';
    END IF;
  END LOOP;

  SELECT * INTO v_bank
    FROM public.accounting_bank_accounts
   WHERE company_id = p_company_id
     AND id = v_payment.bank_account_id
     AND is_active;
  SELECT * INTO v_ctrl
    FROM public.accounting_control_accounts
   WHERE company_id = p_company_id;

  IF NOT FOUND OR v_ctrl.accounts_receivable_id IS NULL OR v_bank.id IS NULL THEN
    RAISE EXCEPTION 'Configure Accounts Receivable and an active bank account';
  END IF;

  SELECT * INTO v_period
    FROM public.accounting_periods
   WHERE company_id = p_company_id
     AND v_payment.payment_date BETWEEN starts_on AND ends_on
     AND status = 'open'
   ORDER BY starts_on
   LIMIT 1
   FOR SHARE;
  IF NOT FOUND THEN
    RAISE EXCEPTION 'No open period contains the payment date';
  END IF;

  v_lines := jsonb_build_array(
    jsonb_build_object('account_id', v_bank.gl_account_id, 'debit', v_payment.amount, 'credit', 0,
      'description', 'Customer receipt ' || v_payment.payment_number),
    jsonb_build_object('account_id', v_ctrl.accounts_receivable_id, 'debit', 0, 'credit', v_payment.amount,
      'description', 'Accounts receivable receipt')
  );

  v_journal := private.accounting_create_posted_journal(
    p_company_id, v_payment.payment_date, v_period.id,
    'Customer receipt: ' || v_payment.payment_number, v_payment.currency,
    v_lines, 'customer_payment', p_payment_id, v_uid, false
  );

  UPDATE public.accounting_customer_payments
     SET status = 'confirmed', confirmed_by = v_uid, confirmed_at = now(),
         journal_id = v_journal, updated_at = now()
   WHERE company_id = p_company_id AND id = p_payment_id;

  PERFORM private.accounting_audit(
    p_company_id, v_uid, 'customer_payment.confirmed', 'customer_payment', p_payment_id,
    jsonb_build_object('journal_id', v_journal)
  );
  RETURN v_journal;
END;
$$;

-- Trigger functions do not need client EXECUTE privileges.
REVOKE ALL ON FUNCTION private.accounting_guard_payment_state()
  FROM PUBLIC, anon, authenticated, service_role;

-- Inventory openings permit zero unit costs at creation. A zero-value opening
-- therefore posts its stock movements without attempting an invalid zero journal.
CREATE OR REPLACE FUNCTION public.accounting_post_inventory_opening(
  p_company_id uuid,
  p_opening_id uuid
)
RETURNS uuid
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = ''
AS $$
DECLARE
  v_uid uuid;
  v_open public.accounting_inventory_openings%ROWTYPE;
  v_ctrl public.accounting_control_accounts%ROWTYPE;
  v_period public.accounting_periods%ROWTYPE;
  v_separate boolean;
  v_lines jsonb;
  v_total numeric;
  v_journal uuid;
  v_line record;
BEGIN
  v_uid := private.accounting_assert_access(p_company_id, false);

  SELECT * INTO v_open
    FROM public.accounting_inventory_openings
   WHERE company_id = p_company_id AND id = p_opening_id
   FOR UPDATE;
  IF NOT FOUND OR v_open.status <> 'approved' THEN
    RAISE EXCEPTION 'Only approved inventory openings can be posted';
  END IF;

  SELECT COALESCE(require_separate_approver, false)
    INTO v_separate
    FROM public.accounting_settings
   WHERE company_id = p_company_id;
  IF COALESCE(v_separate, false) AND v_open.approved_by = v_uid THEN
    RAISE EXCEPTION 'A different authorized user must post this inventory opening';
  END IF;

  SELECT * INTO v_period
    FROM public.accounting_periods
   WHERE company_id = p_company_id
     AND v_open.effective_date BETWEEN starts_on AND ends_on
     AND status = 'open'
   ORDER BY starts_on
   LIMIT 1
   FOR SHARE;
  IF NOT FOUND THEN
    RAISE EXCEPTION 'No open period contains inventory opening date';
  END IF;

  SELECT * INTO v_ctrl
    FROM public.accounting_control_accounts
   WHERE company_id = p_company_id;
  IF NOT FOUND OR v_ctrl.inventory_asset_id IS NULL OR v_ctrl.opening_balance_equity_id IS NULL THEN
    RAISE EXCEPTION 'Configure Inventory Asset and Opening Balance Equity accounts';
  END IF;

  SELECT COALESCE(SUM(line_value), 0)
    INTO v_total
    FROM public.accounting_inventory_opening_lines
   WHERE company_id = p_company_id AND opening_id = p_opening_id;

  IF EXISTS (
    SELECT 1
      FROM public.accounting_inventory_opening_lines l
      LEFT JOIN public.products p
        ON p.company_id = l.company_id AND p.id = l.product_id
      LEFT JOIN public.accounting_inventory_locations loc
        ON loc.company_id = l.company_id AND loc.id = l.location_id
     WHERE l.company_id = p_company_id
       AND l.opening_id = p_opening_id
       AND (p.id IS NULL OR p.item_type <> 'goods' OR loc.id IS NULL OR NOT loc.is_active)
  ) THEN
    RAISE EXCEPTION 'Inventory opening contains a product that is no longer a goods item or an active location';
  END IF;

  FOR v_line IN
    SELECT *
      FROM public.accounting_inventory_opening_lines
     WHERE company_id = p_company_id AND opening_id = p_opening_id
     ORDER BY product_id, location_id
  LOOP
    PERFORM pg_advisory_xact_lock(hashtextextended(
      p_company_id::text || ':' || v_line.product_id::text || ':' || v_line.location_id::text, 0
    ));

    INSERT INTO public.accounting_inventory_movements(
      company_id, product_id, location_id, movement_date, movement_type,
      quantity_in, quantity_out, unit_cost, source_module, source_record_id,
      reference, created_by
    )
    VALUES (
      p_company_id, v_line.product_id, v_line.location_id, v_open.effective_date,
      'opening', v_line.quantity, 0, v_line.unit_cost, 'inventory_opening',
      p_opening_id, v_open.description, v_uid
    );
  END LOOP;

  v_journal := NULL;
  IF v_total > 0 THEN
    v_lines := jsonb_build_array(
      jsonb_build_object('account_id', v_ctrl.inventory_asset_id, 'debit', v_total, 'credit', 0,
        'description', 'Inventory opening: ' || v_open.description),
      jsonb_build_object('account_id', v_ctrl.opening_balance_equity_id, 'debit', 0, 'credit', v_total,
        'description', 'Inventory opening equity')
    );

    v_journal := private.accounting_create_posted_journal(
      p_company_id, v_open.effective_date, v_period.id,
      'Inventory opening: ' || v_open.description, v_open.currency,
      v_lines, 'inventory_opening', p_opening_id, v_uid, false
    );
  END IF;

  UPDATE public.accounting_inventory_openings
     SET status = 'posted', journal_id = v_journal, posted_at = now()
   WHERE company_id = p_company_id AND id = p_opening_id;

  PERFORM private.accounting_audit(
    p_company_id, v_uid, 'inventory_opening.posted', 'inventory_opening', p_opening_id,
    jsonb_build_object('journal_id', v_journal, 'value', v_total)
  );
  RETURN v_journal;
END;
$$;
REVOKE ALL ON FUNCTION public.accounting_post_inventory_opening(uuid,uuid) FROM PUBLIC, anon;
GRANT EXECUTE ON FUNCTION public.accounting_post_inventory_opening(uuid,uuid) TO authenticated;

-- A non-zero bank opening balance must have a date, an open accounting period,
-- and a balanced bank-asset/opening-equity journal in the same transaction.
CREATE OR REPLACE FUNCTION public.accounting_create_bank_account(
  p_company_id uuid,
  p_account_name text,
  p_gl_account_id uuid,
  p_currency text DEFAULT 'NGN',
  p_institution_name text DEFAULT NULL,
  p_account_number_masked text DEFAULT NULL,
  p_opening_balance numeric DEFAULT 0,
  p_opening_balance_date date DEFAULT NULL
)
RETURNS uuid
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = ''
AS $$
DECLARE
  v_uid uuid;
  v_id uuid;
  v_base text;
  v_places smallint;
  v_period public.accounting_periods%ROWTYPE;
  v_ctrl public.accounting_control_accounts%ROWTYPE;
  v_lines jsonb;
  v_journal uuid;
BEGIN
  v_uid := private.accounting_assert_access(p_company_id, true);

  SELECT base_currency, decimal_places
    INTO v_base, v_places
    FROM public.accounting_settings
   WHERE company_id = p_company_id;
  v_base := COALESCE(v_base, 'NGN');
  v_places := COALESCE(v_places, 2);

  IF UPPER(COALESCE(p_currency, v_base)) <> v_base THEN
    RAISE EXCEPTION 'Bank account currency must match company base currency';
  END IF;
  IF length(trim(COALESCE(p_account_name, ''))) = 0
     OR COALESCE(p_opening_balance, 0) < 0
     OR round(COALESCE(p_opening_balance, 0), v_places) <> COALESCE(p_opening_balance, 0) THEN
    RAISE EXCEPTION 'Account name and a non-negative opening balance at company precision are required';
  END IF;

  IF NOT EXISTS (
    SELECT 1
      FROM public.accounting_chart_of_accounts a
     WHERE a.company_id = p_company_id
       AND a.id = p_gl_account_id
       AND a.is_active
       AND a.account_type = 'asset'
  ) THEN
    RAISE EXCEPTION 'Bank GL mapping must be an active asset account belonging to this company';
  END IF;

  IF COALESCE(p_opening_balance, 0) > 0 THEN
    IF p_opening_balance_date IS NULL THEN
      RAISE EXCEPTION 'An opening balance date is required for a non-zero bank opening balance';
    END IF;

    SELECT * INTO v_period
      FROM public.accounting_periods
     WHERE company_id = p_company_id
       AND p_opening_balance_date BETWEEN starts_on AND ends_on
       AND status = 'open'
     ORDER BY starts_on
     LIMIT 1
     FOR SHARE;
    IF NOT FOUND THEN
      RAISE EXCEPTION 'Bank opening balance date must fall within an open accounting period';
    END IF;

    SELECT * INTO v_ctrl
      FROM public.accounting_control_accounts
     WHERE company_id = p_company_id;
    IF NOT FOUND OR v_ctrl.opening_balance_equity_id IS NULL THEN
      RAISE EXCEPTION 'Configure the Opening Balance Equity control account before entering a bank opening balance';
    END IF;
  END IF;

  INSERT INTO public.accounting_bank_accounts(
    company_id, account_name, institution_name, account_number_masked,
    currency, gl_account_id, opening_balance, opening_balance_date, created_by
  )
  VALUES (
    p_company_id, trim(p_account_name), p_institution_name, p_account_number_masked,
    UPPER(COALESCE(p_currency, v_base)), p_gl_account_id,
    COALESCE(p_opening_balance, 0), p_opening_balance_date, v_uid
  )
  RETURNING id INTO v_id;

  IF COALESCE(p_opening_balance, 0) > 0 THEN
    v_lines := jsonb_build_array(
      jsonb_build_object('account_id', p_gl_account_id, 'debit', p_opening_balance, 'credit', 0,
        'description', 'Bank opening balance: ' || trim(p_account_name)),
      jsonb_build_object('account_id', v_ctrl.opening_balance_equity_id, 'debit', 0, 'credit', p_opening_balance,
        'description', 'Opening balance equity: ' || trim(p_account_name))
    );

    v_journal := private.accounting_create_posted_journal(
      p_company_id, p_opening_balance_date, v_period.id,
      'Bank opening balance: ' || trim(p_account_name), UPPER(COALESCE(p_currency, v_base)),
      v_lines, 'bank_account_opening', v_id, v_uid, false
    );
  END IF;

  PERFORM private.accounting_audit(
    p_company_id, v_uid, 'bank_account.created', 'bank_account', v_id,
    jsonb_build_object('opening_balance', COALESCE(p_opening_balance, 0), 'opening_journal_id', v_journal)
  );
  RETURN v_id;
END;
$$;
REVOKE ALL ON FUNCTION public.accounting_create_bank_account(uuid,text,uuid,text,text,text,numeric,date)
  FROM PUBLIC, anon;
GRANT EXECUTE ON FUNCTION public.accounting_create_bank_account(uuid,text,uuid,text,text,text,numeric,date)
  TO authenticated;

COMMIT;
;
