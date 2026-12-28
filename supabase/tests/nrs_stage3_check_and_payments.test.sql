BEGIN;

SELECT extensions.plan(30);

-- Everything below rolls back.
UPDATE public.mfa_rollout_config SET phase = 'off' WHERE singleton;
INSERT INTO auth.users (id, email, raw_user_meta_data, created_at, updated_at) VALUES
  ('00000000-0000-0000-0000-000000000401', 'nrs-stage3@example.invalid',
   '{"tsflow_signup_intent":"business_registration","business_name":"NRS Test 3","admin_full_name":"NRS C"}'::jsonb, now(), now());
INSERT INTO auth.sessions (id, user_id, aal, not_after, created_at, updated_at) VALUES
  ('00000000-0000-0000-0000-000000000501', '00000000-0000-0000-0000-000000000401', 'aal1', now() + interval '1 hour', now(), now());
INSERT INTO public.companies (id, name) VALUES
  ('00000000-0000-0000-0000-0000000003c1', 'NRS Stage 3 A'),
  ('00000000-0000-0000-0000-0000000003c2', 'NRS Stage 3 B');
INSERT INTO public.company_members (company_id, user_id, status) VALUES
  ('00000000-0000-0000-0000-0000000003c1', '00000000-0000-0000-0000-000000000401', 'Active');
INSERT INTO public.user_roles (user_id, company_id, role) VALUES
  ('00000000-0000-0000-0000-000000000401', '00000000-0000-0000-0000-0000000003c1', 'company_admin');

SELECT set_config('request.jwt.claim.role', 'service_role', true), set_config('request.jwt.claims', '{"role":"service_role"}', true);

CREATE FUNCTION pg_temp.inv(_n text) RETURNS uuid LANGUAGE sql AS $$ SELECT ('00000000-0000-0000-0000-00000000e' || _n)::uuid $$;
-- An invoice whose last send ended as _attempt, that many minutes ago.
CREATE FUNCTION pg_temp.sent(_n text, _attempt text, _minutes integer, _company text DEFAULT 'c1') RETURNS void LANGUAGE sql AS $$
  INSERT INTO public.invoices (id, company_id, number, customer_name, issue_date, due_date, subtotal, tax, total)
  VALUES (pg_temp.inv(_n), ('00000000-0000-0000-0000-0000000003' || _company)::uuid, 'T-' || _n, 'Buyer Ltd', '2026-12-01', '2026-12-31', 100, 0, 100);
  INSERT INTO public.nrs_submission_attempts (invoice_id, company_id, environment, status, started_at)
  VALUES (pg_temp.inv(_n), ('00000000-0000-0000-0000-0000000003' || _company)::uuid, 'sandbox', _attempt, now() - make_interval(mins => _minutes));
  UPDATE public.invoices SET irn = 'T' || _n || '-ABCDEFGH-20261201',
    status = (CASE _attempt WHEN 'succeeded' THEN 'Signed' ELSE 'Validated' END)::public.invoice_status,
    submission_status = (CASE _attempt WHEN 'succeeded' THEN 'signed' ELSE 'timeout' END)::public.nrs_submission_status,
    nrs_signed_at = CASE _attempt WHEN 'succeeded' THEN now() END
  WHERE id = pg_temp.inv(_n);
$$;
CREATE FUNCTION pg_temp.answer(_n text, _outcome text, _payment text DEFAULT NULL, _env text DEFAULT 'sandbox', _qr text DEFAULT 'qr') RETURNS text LANGUAGE sql AS $$
  SELECT public.nrs_record_invoice_check(pg_temp.inv(_n), '00000000-0000-0000-0000-0000000003c1', _env, 'T' || _n || '-ABCDEFGH-20261201',
    _outcome, 200, _payment, false, false, NULL, '00000000-0000-0000-0000-000000000401', _qr, _qr);
$$;
CREATE FUNCTION pg_temp.claim(_n text) RETURNS jsonb LANGUAGE sql AS $$
  SELECT public.nrs_claim_payment_update(pg_temp.inv(_n), '00000000-0000-0000-0000-0000000003c1', 'sandbox', '00000000-0000-0000-0000-000000000401');
$$;
CREATE FUNCTION pg_temp.finish(_n text, _status text) RETURNS void LANGUAGE sql AS $$
  SELECT public.nrs_finish_payment_update((SELECT id FROM public.nrs_payment_updates WHERE invoice_id = pg_temp.inv(_n) AND status = 'processing'), _status, 200, NULL);
$$;
-- The paid amount normally comes from recorded payments; its guard is lifted only here.
CREATE FUNCTION pg_temp.paid(_n text, _amount numeric) RETURNS void LANGUAGE plpgsql AS $$
BEGIN
  SET LOCAL session_replication_role = replica;
  UPDATE public.invoices SET amount_paid = _amount WHERE id = pg_temp.inv(_n);
  SET LOCAL session_replication_role = origin;
END $$;
CREATE FUNCTION pg_temp.state(_n text) RETURNS text LANGUAGE sql AS $$
  SELECT i.status || ' ' || i.submission_status || ' ' || (SELECT string_agg(a.status, ',') FROM public.nrs_submission_attempts a WHERE a.invoice_id = i.id)
  FROM public.invoices i WHERE i.id = pg_temp.inv(_n);
$$;

SELECT pg_temp.sent('001', 'unknown', 60), pg_temp.sent('002', 'unknown', 60), pg_temp.sent('003', 'unknown', 60), pg_temp.sent('004', 'unknown', 3),
  pg_temp.sent('005', 'succeeded', 60), pg_temp.sent('006', 'succeeded', 60), pg_temp.sent('007', 'processing', 60), pg_temp.sent('008', 'processing', 1),
  pg_temp.sent('009', 'succeeded', 60, 'c2'), pg_temp.sent('010', 'unknown', 60);

-- Results that were never confirmed.
SELECT extensions.is(pg_temp.answer('001', 'found', 'PENDING'), 'signed', 'NRS has it: it was signed');
SELECT extensions.is(pg_temp.state('001'), 'Signed signed succeeded', 'the invoice and its attempt say so');
SELECT extensions.ok((SELECT qr_code = 'qr' AND nrs_signed_at < now() - interval '50 minutes' FROM public.invoices WHERE id = pg_temp.inv('001')), 'it gets its QR code and the time it was sent');
SELECT extensions.is(pg_temp.answer('002', 'not_found', NULL, 'sandbox', NULL), 'not_signed', 'NRS does not have it: it was not signed');
SELECT extensions.is(pg_temp.state('002'), 'Rejected rejected failed', 'it can then be corrected and sent again');
SELECT extensions.is(pg_temp.answer('003', 'unclear'), 'recorded', 'an unclear answer settles nothing');
SELECT extensions.is(pg_temp.state('003'), 'Validated timeout unknown', 'and changes nothing');
SELECT extensions.is(pg_temp.answer('003', 'not_found', NULL, 'production'), 'recorded', 'an answer from the other NRS system settles nothing');
SELECT extensions.is(pg_temp.answer('004', 'not_found'), 'recorded', 'a missing invoice is not trusted minutes after sending');
SELECT extensions.is(pg_temp.answer('007', 'found', 'PENDING'), 'signed', 'a send that stopped halfway is settled too');
SELECT extensions.is(pg_temp.answer('008', 'not_found'), 'recorded', 'a send that is still running is left alone');
SELECT extensions.throws_ok($$SELECT pg_temp.answer('010', 'found', 'PENDING', 'sandbox', NULL)$$, '23514', NULL, 'nothing is marked signed without a QR code');
SELECT extensions.is(pg_temp.answer('005', 'not_found'), 'recorded', 'a signed invoice is only recorded');
SELECT extensions.is(pg_temp.state('005'), 'Signed signed succeeded', 'and stays signed whatever NRS answers');

-- Payments.
SELECT extensions.throws_ok($$SELECT pg_temp.claim('005')$$, '23514', 'There is no new payment to tell NRS about', 'no payment, nothing to send');
SELECT pg_temp.paid('005', 40);
SELECT extensions.is(pg_temp.claim('005') - 'id' - 'irn', '{"payment_status":"PARTIAL","amount":40.00}'::jsonb, 'a part payment sends its amount');
SELECT extensions.throws_ok($$SELECT pg_temp.claim('005')$$, '23514', 'A payment update is already being sent', 'two people cannot send the same payment');
SELECT pg_temp.finish('005', 'confirmed');
SELECT pg_temp.paid('005', 70);
SELECT extensions.is(pg_temp.claim('005') ->> 'amount', '30.00', 'the next one sends only what is new');
SELECT pg_temp.finish('005', 'unknown');
SELECT pg_temp.paid('005', 80);
SELECT extensions.throws_ok($$SELECT pg_temp.claim('005')$$, '23514', NULL, 'an unconfirmed part payment blocks the next one');
SELECT pg_temp.answer('005', 'found', 'PARTIAL');
SELECT extensions.throws_ok($$SELECT pg_temp.claim('005')$$, '23514', NULL, 'NRS cannot tell us which part payments it has, so it still blocks');
SELECT pg_temp.paid('005', 100);
SELECT extensions.is(pg_temp.claim('005') - 'id' - 'irn', '{"payment_status":"PAID","amount":null}'::jsonb, 'paid in full is sent without an amount');
SELECT pg_temp.finish('005', 'confirmed');
SELECT extensions.throws_ok($$SELECT pg_temp.claim('005')$$, '23514', 'NRS already has a final payment status for this invoice', 'paid is final');
SELECT pg_temp.paid('006', 40);
SELECT pg_temp.claim('006'), pg_temp.finish('006', 'unknown'), pg_temp.answer('006', 'found', 'PENDING');
SELECT extensions.is(pg_temp.claim('006') ->> 'amount', '40.00', 'a payment NRS never got can be sent again');
SELECT extensions.throws_ok($$SELECT pg_temp.claim('003')$$, '23514', NULL, 'an unsigned invoice has no payment to update');
SELECT extensions.throws_ok($$SELECT pg_temp.claim('009')$$, '23514', NULL, 'another company''s invoice cannot be used');

-- Schedule.
SELECT extensions.is(private.nrs_refresh_lists(), false, 'the weekly refresh calls nobody until it is set up');
SELECT extensions.ok(public.nrs_lists_company_for_secret('anything') IS NULL AND public.nrs_lists_company_for_secret(NULL) IS NULL, 'a made-up secret names no company');

-- Access.
SELECT set_config('request.jwt.claim.role', 'authenticated', true), set_config('request.jwt.claim.sub', '00000000-0000-0000-0000-000000000401', true),
  set_config('request.jwt.claims', '{"role":"authenticated","sub":"00000000-0000-0000-0000-000000000401","aal":"aal1","session_id":"00000000-0000-0000-0000-000000000501"}', true);
INSERT INTO public.nrs_invoice_checks (invoice_id, company_id, environment, irn, outcome)
  VALUES ('00000000-0000-0000-0000-00000000e009', '00000000-0000-0000-0000-0000000003c2', 'sandbox', 'T009-ABCDEFGH-20261201', 'found');
SET LOCAL ROLE authenticated;
SELECT extensions.ok((SELECT count(*) > 0 AND bool_and(company_id = '00000000-0000-0000-0000-0000000003c1') FROM public.nrs_invoice_checks), 'members see only their own company''s answers');
SELECT extensions.throws_ok($$INSERT INTO public.nrs_payment_updates (invoice_id, company_id, environment, irn, payment_status) VALUES ('00000000-0000-0000-0000-00000000e006', '00000000-0000-0000-0000-0000000003c1', 'sandbox', 'x', 'PAID')$$,
  '42501', NULL, 'browsers cannot write payment updates');
RESET ROLE;
SELECT extensions.ok(NOT EXISTS (SELECT 1 FROM pg_proc p, unnest(ARRAY['anon', 'authenticated']) r
  WHERE p.proname IN ('nrs_record_invoice_check', 'nrs_claim_payment_update', 'nrs_finish_payment_update', 'nrs_lists_company_for_secret', 'nrs_refresh_lists')
    AND has_function_privilege(r, p.oid, 'EXECUTE')), 'only the server can run these functions');

SELECT * FROM extensions.finish();
ROLLBACK;
