BEGIN;

SELECT extensions.plan(54);

-- Everything below rolls back.
UPDATE public.mfa_rollout_config SET phase = 'off' WHERE singleton;
INSERT INTO auth.users (id, email, raw_user_meta_data, created_at, updated_at)
SELECT ('00000000-0000-0000-0000-00000000060' || n)::uuid, 'split' || n || '@example.invalid',
  jsonb_build_object('tsflow_signup_intent', 'business_registration', 'business_name', 'Split ' || n, 'admin_full_name', 'Split ' || n), now(), now()
FROM generate_series(1, 3) n;
INSERT INTO auth.sessions (id, user_id, aal, not_after, created_at, updated_at)
SELECT ('00000000-0000-0000-0000-00000000070' || n)::uuid, ('00000000-0000-0000-0000-00000000060' || n)::uuid, 'aal1', now() + interval '1 hour', now(), now()
FROM generate_series(1, 3) n;
INSERT INTO public.companies (id, name) VALUES ('00000000-0000-0000-0000-0000000004c1', 'Split A'), ('00000000-0000-0000-0000-0000000004c2', 'Split B');
UPDATE public.company_plans SET plan = 'pro' WHERE company_id IN ('00000000-0000-0000-0000-0000000004c1', '00000000-0000-0000-0000-0000000004c2');
-- 1 runs company A, 2 is staff there, 3 runs company B.
INSERT INTO public.company_members (company_id, user_id, status) VALUES
  ('00000000-0000-0000-0000-0000000004c1', '00000000-0000-0000-0000-000000000601', 'Active'),
  ('00000000-0000-0000-0000-0000000004c1', '00000000-0000-0000-0000-000000000602', 'Active'),
  ('00000000-0000-0000-0000-0000000004c2', '00000000-0000-0000-0000-000000000603', 'Active');
INSERT INTO public.user_roles (user_id, company_id, role) VALUES
  ('00000000-0000-0000-0000-000000000601', '00000000-0000-0000-0000-0000000004c1', 'company_admin'),
  ('00000000-0000-0000-0000-000000000602', '00000000-0000-0000-0000-0000000004c1', 'staff_user'),
  ('00000000-0000-0000-0000-000000000603', '00000000-0000-0000-0000-0000000004c2', 'company_admin');

CREATE FUNCTION pg_temp.act(_n integer) RETURNS void LANGUAGE sql AS $$
  SELECT set_config('request.jwt.claims', CASE WHEN _n = 0 THEN '{"role":"service_role"}' ELSE jsonb_build_object('role', 'authenticated', 'aal', 'aal1',
    'sub', '00000000-0000-0000-0000-00000000060' || _n, 'session_id', '00000000-0000-0000-0000-00000000070' || _n)::text END, true);
$$;
CREATE FUNCTION pg_temp.inv(_n text) RETURNS uuid LANGUAGE sql AS $$ SELECT ('00000000-0000-0000-0000-00000000f' || _n)::uuid $$;
CREATE FUNCTION pg_temp.sign(_n text, _type text DEFAULT '381', _currency text DEFAULT 'NGN') RETURNS void LANGUAGE plpgsql AS $$
DECLARE v_claims text := current_setting('request.jwt.claims', true);
BEGIN
  -- Only the server marks an invoice as signed.
  PERFORM pg_temp.act(0);
  INSERT INTO public.invoices (id, company_id, number, customer_name, issue_date, due_date, subtotal, tax, total, currency, invoice_type)
  VALUES (pg_temp.inv(_n), '00000000-0000-0000-0000-0000000004c1', 'S-' || _n, 'Buyer Ltd', current_date, current_date, 100, 7.5, 107.5, _currency, _type);
  INSERT INTO public.nrs_submission_attempts (invoice_id, company_id, environment, status, started_at)
  VALUES (pg_temp.inv(_n), '00000000-0000-0000-0000-0000000004c1', 'sandbox', 'succeeded', now());
  UPDATE public.invoices SET irn = 'S' || _n || '-ABCDEFGH-20261201', status = 'Signed', submission_status = 'signed', nrs_signed_at = now() WHERE id = pg_temp.inv(_n);
  PERFORM set_config('request.jwt.claims', v_claims, true);
END $$;
CREATE FUNCTION pg_temp.pay(_n text, _amount numeric, _request text, _date date DEFAULT current_date) RETURNS jsonb LANGUAGE sql AS $$
  SELECT public.invoice_record_payment('00000000-0000-0000-0000-0000000004c1', pg_temp.inv(_n), ('00000000-0000-0000-0000-0000000a' || _request)::uuid, _amount, _date, 'cash');
$$;
CREATE FUNCTION pg_temp.payment(_request text) RETURNS uuid LANGUAGE sql AS $$
  SELECT id FROM public.invoice_payments WHERE request_id = ('00000000-0000-0000-0000-0000000a' || _request)::uuid $$;
CREATE FUNCTION pg_temp.money(_n text) RETURNS text LANGUAGE sql AS $$ SELECT payment_status || ' ' || round(amount_paid, 2) FROM public.invoices WHERE id = pg_temp.inv(_n) $$;
CREATE FUNCTION pg_temp.queued(_n text) RETURNS text LANGUAGE sql AS $$ SELECT status FROM public.accounting_invoice_posting_queue WHERE invoice_id = pg_temp.inv(_n) $$;
CREATE FUNCTION pg_temp.paid_in(_request text) RETURNS text LANGUAGE sql AS $$ SELECT step || ' ' || status FROM public.accounting_payment_posting_queue WHERE payment_id = pg_temp.payment(_request) $$;
CREATE FUNCTION pg_temp.balance(_code text) RETURNS numeric LANGUAGE sql AS $$
  SELECT coalesce(sum(l.debit - l.credit), 0) FROM public.accounting_journal_lines l
  JOIN public.accounting_chart_of_accounts a ON a.id = l.account_id
  WHERE l.company_id = '00000000-0000-0000-0000-0000000004c1' AND a.account_code = _code $$;
CREATE FUNCTION pg_temp.work() RETURNS integer LANGUAGE plpgsql AS $$
DECLARE v_claims text := current_setting('request.jwt.claims', true); v integer;
BEGIN
  v := private.accounting_process_all_pending_invoices(25);
  PERFORM set_config('request.jwt.claims', v_claims, true);
  RETURN v;
END $$;
CREATE FUNCTION pg_temp.now_due() RETURNS void LANGUAGE sql AS $$
  UPDATE public.accounting_invoice_posting_queue SET next_attempt_at = now() WHERE next_attempt_at IS NOT NULL;
  UPDATE public.accounting_payment_posting_queue SET next_attempt_at = now() WHERE next_attempt_at IS NOT NULL;
$$;

-- With accounting off, invoicing works on its own.
SELECT extensions.is((SELECT accounting_enabled FROM public.accounting_settings WHERE company_id = '00000000-0000-0000-0000-0000000004c1'), false, 'accounting starts off for a new company');
SELECT pg_temp.sign('001'), pg_temp.sign('002', '380');
SELECT pg_temp.act(1);
SELECT extensions.is(pg_temp.pay('001', 40, '0001') ->> 'payment_status', 'Partially Paid', 'a payment is recorded without any accounting');
SELECT extensions.is(pg_temp.pay('001', 40, '0001') ->> 'payment_id', pg_temp.payment('0001')::text, 'the same request again returns the first payment');
SELECT extensions.is(pg_temp.money('001'), 'Partially Paid 40.00', 'and is counted once');
SELECT extensions.throws_ok($$SELECT pg_temp.pay('001', 41, '0001')$$, '23514', NULL, 'the same request cannot carry another amount');
SELECT extensions.throws_ok($$SELECT pg_temp.pay('001', 67.51, '0002')$$, '23514', 'This is more than the amount still owed', 'no more than is owed');
SELECT extensions.throws_ok($$SELECT pg_temp.pay('001', 1.005, '0002')$$, '22023', NULL, 'kobo is the smallest amount');
SELECT extensions.throws_ok($$SELECT pg_temp.pay('001', 0, '0002')$$, '22023', NULL, 'an amount is needed');
SELECT extensions.throws_ok($$SELECT pg_temp.pay('001', 1, '0002', current_date + 3)$$, '22023', NULL, 'no payments from the future');
SELECT extensions.throws_ok($$SELECT pg_temp.pay('002', 1, '0002')$$, '23514', 'A credit note does not take payments', 'a credit note takes no payment');
SELECT pg_temp.pay('001', 67.5, '0003');
SELECT extensions.is(pg_temp.money('001'), 'Paid 107.50', 'paid in full');
SELECT extensions.throws_ok($$SELECT public.invoice_reverse_payment('00000000-0000-0000-0000-0000000004c1', pg_temp.payment('0003'), current_date, 'x')$$, '22023', NULL, 'a reversal needs a reason');
SELECT public.invoice_reverse_payment('00000000-0000-0000-0000-0000000004c1', pg_temp.payment('0003'), current_date, 'Bounced');
SELECT extensions.is(pg_temp.money('001'), 'Partially Paid 40.00', 'a reversal lowers the paid amount');
SELECT extensions.throws_ok($$SELECT public.invoice_reverse_payment('00000000-0000-0000-0000-0000000004c1', pg_temp.payment('0003'), current_date, 'Bounced')$$, '23514', NULL, 'and happens once');
SELECT extensions.is((SELECT count(*)::integer FROM public.audit_logs WHERE target = 'S-001' AND action LIKE '%payment%'), 3, 'each step is in the audit log');
SELECT extensions.is(pg_temp.work(), 0, 'the worker leaves the company alone');
SELECT extensions.is(pg_temp.queued('001'), NULL, 'and collects nothing');

-- NRS is told about these payments, still only when somebody asks.
SELECT extensions.is((SELECT count(*)::integer FROM public.nrs_payment_updates), 0, 'recording a payment tells NRS nothing');
SELECT pg_temp.act(0);
SELECT extensions.is(public.nrs_claim_payment_update(pg_temp.inv('001'), '00000000-0000-0000-0000-0000000004c1', 'sandbox', NULL) - 'id' - 'irn',
  '{"payment_status":"PARTIAL","amount":40.00}'::jsonb, 'the message for NRS comes from the recorded payments');

-- Who may do what.
SELECT pg_temp.act(2);
SELECT extensions.throws_ok($$SELECT pg_temp.pay('001', 1, '0009')$$, '42501', NULL, 'staff cannot record payments');
SELECT pg_temp.act(3);
SELECT extensions.throws_ok($$SELECT pg_temp.pay('001', 1, '0009')$$, '42501', NULL, 'nor can another company');
SELECT extensions.throws_ok($$SELECT public.invoice_reverse_payment('00000000-0000-0000-0000-0000000004c1', pg_temp.payment('0001'), current_date, 'Not ours')$$, '42501', NULL, 'or reverse them');
SELECT extensions.throws_ok($$SELECT public.accounting_set_enabled('00000000-0000-0000-0000-0000000004c1', true)$$, '42501', NULL, 'or switch accounting on');
SET LOCAL ROLE authenticated;
SELECT extensions.is((SELECT count(*)::integer FROM public.invoice_payments), 0, 'another company sees no payments');
RESET ROLE;
SELECT pg_temp.act(2);
SET LOCAL ROLE authenticated;
SELECT extensions.is((SELECT count(*)::integer FROM public.invoice_payments), 0, 'staff see no payments');
RESET ROLE;
SELECT extensions.throws_ok($$SELECT public.accounting_set_enabled('00000000-0000-0000-0000-0000000004c1', true)$$, '42501', NULL, 'staff cannot switch accounting on');
SELECT pg_temp.act(1);
SET LOCAL ROLE authenticated;
SELECT extensions.is((SELECT count(*)::integer FROM public.invoice_payments), 2, 'the administrator sees them');
SELECT extensions.throws_ok($$UPDATE public.invoice_payments SET amount = 1$$, '42501', NULL, 'but cannot edit them');
SELECT extensions.throws_ok($$INSERT INTO public.accounting_payment_posting_queue (payment_id, company_id) SELECT id, company_id FROM public.invoice_payments$$, '42501', NULL, 'or write to the waiting list');
SELECT extensions.throws_ok($$SELECT private.accounting_collect('00000000-0000-0000-0000-0000000004c1')$$, '42501', NULL, 'or run the worker');

-- Switching on collects from now on.
SELECT public.accounting_set_enabled('00000000-0000-0000-0000-0000000004c1', true);
RESET ROLE;
SELECT extensions.is(pg_temp.queued('001'), 'skipped', 'earlier invoices are left out');
SELECT pg_temp.sign('003'), pg_temp.sign('004', '381', 'USD');
SELECT pg_temp.pay('003', 100, '0010');
SELECT extensions.is(pg_temp.queued('003'), NULL, 'signing an invoice runs no accounting');
SELECT pg_temp.work();
SELECT extensions.is(pg_temp.queued('003'), 'posted', 'the worker enters it afterwards');
SELECT extensions.is(pg_temp.queued('004'), 'failed', 'what it cannot enter waits');
SELECT extensions.is(pg_temp.paid_in('0010'), 'payment failed', 'a payment without a bank account waits too');
SELECT extensions.is(pg_temp.money('003'), 'Partially Paid 100.00', 'while the invoice already shows it');
SELECT extensions.is(pg_temp.paid_in('0001'), NULL, 'payments of invoices left out are left out');

SELECT public.accounting_create_bank_account('00000000-0000-0000-0000-0000000004c1', 'Main', (SELECT id FROM public.accounting_chart_of_accounts
  WHERE company_id = '00000000-0000-0000-0000-0000000004c1' AND account_code = '1000'));
SELECT public.accounting_retry_payment_posting('00000000-0000-0000-0000-0000000004c1', pg_temp.payment('0010'));
SELECT pg_temp.work();
SELECT extensions.is(pg_temp.paid_in('0010'), 'payment posted', 'it goes in once the reason is fixed');
SELECT extensions.is(pg_temp.balance('1000') || ' ' || pg_temp.balance('1100'), '100.0000 7.5000', 'the bank and the customer balance are right');
SELECT extensions.is((SELECT balance_due::numeric(20,2) FROM public.accounting_receivables_aging WHERE invoice_id = pg_temp.inv('003')), 7.50, 'and so is the report of what is owed');
SELECT pg_temp.work();
SELECT extensions.is(pg_temp.balance('1000'), 100.0000, 'nothing goes in twice');

SELECT public.invoice_reverse_payment('00000000-0000-0000-0000-0000000004c1', pg_temp.payment('0010'), current_date, 'Bounced');
SELECT extensions.is(pg_temp.money('003'), 'Pending 0.00', 'a reversal shows on the invoice at once');
SELECT pg_temp.work();
SELECT extensions.is(pg_temp.paid_in('0010'), 'reversal posted', 'and accounting follows');
SELECT extensions.is(pg_temp.balance('1000') || ' ' || pg_temp.balance('1100'), '0.0000 107.5000', 'with the balances put back');

-- Earlier invoices, with their payments, when asked for.
SELECT extensions.is(public.accounting_enqueue_historical_signed_invoices('00000000-0000-0000-0000-0000000004c1'), 2, 'earlier invoices can be brought in');
SELECT pg_temp.work();
SELECT extensions.is(pg_temp.queued('001') || ', ' || pg_temp.paid_in('0001'), 'posted, payment posted', 'and their payments follow');
SELECT extensions.is(pg_temp.paid_in('0003'), NULL, 'a payment reversed before that never goes in');

-- An invoice that keeps failing is still tried once a day.
UPDATE public.accounting_invoice_posting_queue SET attempts = 7 WHERE invoice_id = pg_temp.inv('004');
SELECT pg_temp.now_due(), pg_temp.work();
SELECT extensions.ok((SELECT status = 'dead_letter' AND next_attempt_at > now() + interval '23 hours' FROM public.accounting_invoice_posting_queue WHERE invoice_id = pg_temp.inv('004')), 'the next try is tomorrow');

-- A broken accounting side changes nothing for invoicing.
ALTER TABLE public.accounting_invoice_posting_queue RENAME TO broken_queue;
ALTER TABLE public.accounting_settings RENAME COLUMN base_currency TO broken_currency;
SELECT extensions.lives_ok($$SELECT pg_temp.sign('005')$$, 'an invoice is signed while accounting is broken');
SELECT extensions.lives_ok($$SELECT pg_temp.pay('005', 107.5, '0020')$$, 'and paid');
SELECT extensions.is(pg_temp.money('005'), 'Paid 107.50', 'and shows as paid');
SELECT extensions.lives_ok($$SELECT pg_temp.work()$$, 'the worker reports the fault and carries on');
SELECT extensions.lives_ok($$INSERT INTO public.companies (id, name) VALUES ('00000000-0000-0000-0000-0000000004c3', 'Split C')$$, 'a business can still register');
ALTER TABLE public.accounting_settings RENAME COLUMN broken_currency TO base_currency;
ALTER TABLE public.broken_queue RENAME TO accounting_invoice_posting_queue;
SELECT pg_temp.work();
SELECT extensions.is(pg_temp.queued('005') || ', ' || pg_temp.paid_in('0020'), 'posted, payment posted', 'once repaired, accounting catches up by itself');

SELECT * FROM extensions.finish();
ROLLBACK;
