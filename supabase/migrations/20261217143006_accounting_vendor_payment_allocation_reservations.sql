BEGIN;

-- Serialize allocation changes on the vendor bill row and reserve amounts
-- across both draft and confirmed payments. This prevents separate draft
-- payments from collectively exceeding a bill's total.
CREATE OR REPLACE FUNCTION public.accounting_allocate_vendor_payment(
  p_company_id uuid,
  p_payment_id uuid,
  p_bill_id uuid,
  p_amount numeric
)
RETURNS uuid
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = ''
AS $$
DECLARE
  v_uid uuid;
  v_payment public.accounting_vendor_payments%ROWTYPE;
  v_bill public.accounting_vendor_bills%ROWTYPE;
  v_allocated numeric;
  v_reserved numeric;
  v_id uuid;
BEGIN
  v_uid := private.accounting_assert_access(p_company_id, false);

  IF p_amount IS NULL OR p_amount <= 0 THEN
    RAISE EXCEPTION 'Allocation amount must be greater than zero';
  END IF;

  SELECT *
    INTO v_payment
    FROM public.accounting_vendor_payments
   WHERE company_id = p_company_id
     AND id = p_payment_id
   FOR UPDATE;

  IF NOT FOUND OR v_payment.status <> 'draft' THEN
    RAISE EXCEPTION 'Only draft vendor payments can be allocated';
  END IF;

  -- Every allocator and confirmer locks the bill before checking its balance.
  -- The row lock serializes competing transactions for the same bill.
  SELECT *
    INTO v_bill
    FROM public.accounting_vendor_bills
   WHERE company_id = p_company_id
     AND id = p_bill_id
   FOR UPDATE;

  IF NOT FOUND OR v_bill.status NOT IN ('posted', 'partially_paid', 'paid') THEN
    RAISE EXCEPTION 'Only posted vendor bills can receive payment allocations';
  END IF;

  IF v_payment.vendor_id IS DISTINCT FROM v_bill.vendor_id THEN
    RAISE EXCEPTION 'Payment vendor does not match bill vendor';
  END IF;

  IF v_payment.currency IS DISTINCT FROM v_bill.currency THEN
    RAISE EXCEPTION 'Payment and bill currencies must match';
  END IF;

  SELECT COALESCE(SUM(a.amount), 0)
    INTO v_allocated
    FROM public.accounting_vendor_payment_allocations a
   WHERE a.company_id = p_company_id
     AND a.payment_id = p_payment_id;

  -- Draft allocations are reservations too. Voided/refunded payments release
  -- their reservations; confirmed payments continue consuming the bill balance.
  SELECT COALESCE(SUM(a.amount), 0)
    INTO v_reserved
    FROM public.accounting_vendor_payment_allocations a
    JOIN public.accounting_vendor_payments p
      ON p.company_id = a.company_id
     AND p.id = a.payment_id
   WHERE a.company_id = p_company_id
     AND a.bill_id = p_bill_id
     AND p.status IN ('draft', 'confirmed');

  IF v_allocated + p_amount > v_payment.amount
     OR v_reserved + p_amount > v_bill.total THEN
    RAISE EXCEPTION
      'Allocation exceeds payment amount or remaining vendor bill balance (reserved %, requested %, bill total %)',
      v_reserved, p_amount, v_bill.total;
  END IF;

  INSERT INTO public.accounting_vendor_payment_allocations(
    company_id, payment_id, bill_id, amount
  )
  VALUES (p_company_id, p_payment_id, p_bill_id, p_amount)
  RETURNING id INTO v_id;

  PERFORM private.accounting_audit(
    p_company_id,
    v_uid,
    'vendor_payment.allocated',
    'vendor_payment',
    p_payment_id,
    jsonb_build_object('bill_id', p_bill_id, 'amount', p_amount)
  );

  RETURN v_id;
END;
$$;

REVOKE ALL ON FUNCTION public.accounting_allocate_vendor_payment(uuid, uuid, uuid, numeric)
  FROM PUBLIC, anon;
GRANT EXECUTE ON FUNCTION public.accounting_allocate_vendor_payment(uuid, uuid, uuid, numeric)
  TO authenticated, service_role;

-- Re-lock every bill in deterministic UUID order during confirmation and
-- revalidate the aggregate draft + confirmed reservations before posting.
CREATE OR REPLACE FUNCTION public.accounting_confirm_vendor_payment(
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
  v_payment public.accounting_vendor_payments%ROWTYPE;
  v_ctrl public.accounting_control_accounts%ROWTYPE;
  v_bank public.accounting_bank_accounts%ROWTYPE;
  v_period public.accounting_periods%ROWTYPE;
  v_alloc numeric;
  v_reserved numeric;
  v_lines jsonb;
  v_journal uuid;
  v_bill record;
  v_separate boolean;
BEGIN
  v_uid := private.accounting_assert_access(p_company_id, false);

  SELECT *
    INTO v_payment
    FROM public.accounting_vendor_payments
   WHERE company_id = p_company_id
     AND id = p_payment_id
   FOR UPDATE;

  IF NOT FOUND THEN
    RAISE EXCEPTION 'Vendor payment not found';
  END IF;

  IF v_payment.status = 'confirmed' AND v_payment.journal_id IS NOT NULL THEN
    RETURN v_payment.journal_id;
  END IF;

  IF v_payment.status <> 'draft' THEN
    RAISE EXCEPTION 'Only draft vendor payments can be confirmed';
  END IF;

  SELECT COALESCE(SUM(amount), 0)
    INTO v_alloc
    FROM public.accounting_vendor_payment_allocations
   WHERE company_id = p_company_id
     AND payment_id = p_payment_id;

  IF v_alloc <> v_payment.amount THEN
    RAISE EXCEPTION 'Allocate the full payment amount to posted vendor bills before confirmation';
  END IF;

  -- The unique (company_id, payment_id, bill_id) constraint guarantees one
  -- allocation row per bill for this payment. ORDER BY plus FOR UPDATE keeps
  -- concurrent multi-bill confirmations from taking locks in opposite order.
  FOR v_bill IN
    SELECT b.id, b.vendor_id, b.currency, b.status, b.total
      FROM public.accounting_vendor_payment_allocations a
      JOIN public.accounting_vendor_bills b
        ON b.company_id = a.company_id
       AND b.id = a.bill_id
     WHERE a.company_id = p_company_id
       AND a.payment_id = p_payment_id
     ORDER BY b.id
     FOR UPDATE OF b
  LOOP
    IF v_bill.vendor_id IS DISTINCT FROM v_payment.vendor_id
       OR v_bill.currency IS DISTINCT FROM v_payment.currency
       OR v_bill.status NOT IN ('posted', 'partially_paid', 'paid') THEN
      RAISE EXCEPTION 'Payment allocations include an invalid vendor bill';
    END IF;

    SELECT COALESCE(SUM(a.amount), 0)
      INTO v_reserved
      FROM public.accounting_vendor_payment_allocations a
      JOIN public.accounting_vendor_payments p
        ON p.company_id = a.company_id
       AND p.id = a.payment_id
     WHERE a.company_id = p_company_id
       AND a.bill_id = v_bill.id
       AND p.status IN ('draft', 'confirmed');

    IF v_reserved > v_bill.total THEN
      RAISE EXCEPTION
        'Vendor bill % is over-allocated: reserved %, bill total %',
        v_bill.id, v_reserved, v_bill.total;
    END IF;
  END LOOP;

  SELECT COALESCE(require_separate_approver, false)
    INTO v_separate
    FROM public.accounting_settings
   WHERE company_id = p_company_id;

  IF COALESCE(v_separate, false) AND v_payment.created_by = v_uid THEN
    RAISE EXCEPTION 'A different authorized user must confirm this vendor payment';
  END IF;

  SELECT *
    INTO v_bank
    FROM public.accounting_bank_accounts
   WHERE company_id = p_company_id
     AND id = v_payment.bank_account_id
     AND is_active;

  IF NOT FOUND THEN
    RAISE EXCEPTION 'Configure an active bank account before confirming the vendor payment';
  END IF;

  SELECT *
    INTO v_ctrl
    FROM public.accounting_control_accounts
   WHERE company_id = p_company_id;

  IF NOT FOUND OR v_ctrl.accounts_payable_id IS NULL THEN
    RAISE EXCEPTION 'Configure Accounts Payable before confirming the vendor payment';
  END IF;

  SELECT *
    INTO v_period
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
    jsonb_build_object(
      'account_id', v_ctrl.accounts_payable_id,
      'debit', v_payment.amount,
      'credit', 0,
      'description', 'Accounts payable payment'
    ),
    jsonb_build_object(
      'account_id', v_bank.gl_account_id,
      'debit', 0,
      'credit', v_payment.amount,
      'description', 'Vendor payment ' || v_payment.payment_number
    )
  );

  v_journal := private.accounting_create_posted_journal(
    p_company_id,
    v_payment.payment_date,
    v_period.id,
    'Vendor payment: ' || v_payment.payment_number,
    v_payment.currency,
    v_lines,
    'vendor_payment',
    p_payment_id,
    v_uid,
    false
  );

  UPDATE public.accounting_vendor_payments
     SET status = 'confirmed',
         confirmed_by = v_uid,
         confirmed_at = now(),
         journal_id = v_journal,
         updated_at = now()
   WHERE company_id = p_company_id
     AND id = p_payment_id;

  UPDATE public.accounting_vendor_bills b
     SET status = CASE
       WHEN COALESCE((
         SELECT SUM(a.amount)
           FROM public.accounting_vendor_payment_allocations a
           JOIN public.accounting_vendor_payments p
             ON p.company_id = a.company_id
            AND p.id = a.payment_id
          WHERE a.company_id = p_company_id
            AND a.bill_id = b.id
            AND p.status = 'confirmed'
       ), 0) >= b.total THEN 'paid'
       ELSE 'partially_paid'
     END,
     updated_at = now()
   WHERE b.company_id = p_company_id
     AND b.id IN (
       SELECT a.bill_id
         FROM public.accounting_vendor_payment_allocations a
        WHERE a.company_id = p_company_id
          AND a.payment_id = p_payment_id
     );

  PERFORM private.accounting_audit(
    p_company_id,
    v_uid,
    'vendor_payment.confirmed',
    'vendor_payment',
    p_payment_id,
    jsonb_build_object('journal_id', v_journal)
  );

  RETURN v_journal;
END;
$$;

REVOKE ALL ON FUNCTION public.accounting_confirm_vendor_payment(uuid, uuid)
  FROM PUBLIC, anon;
GRANT EXECUTE ON FUNCTION public.accounting_confirm_vendor_payment(uuid, uuid)
  TO authenticated, service_role;

COMMIT;
