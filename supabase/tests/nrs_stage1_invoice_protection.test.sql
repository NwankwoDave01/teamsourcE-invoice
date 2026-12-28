BEGIN;

SELECT extensions.plan(34);

-- Everything below rolls back.
UPDATE public.mfa_rollout_config SET phase = 'off' WHERE singleton;
INSERT INTO auth.users (id, email, raw_user_meta_data, created_at, updated_at) VALUES
  ('00000000-0000-0000-0000-000000000201', 'nrs-stage1-a@example.invalid',
   '{"tsflow_signup_intent":"business_registration","business_name":"NRS Test A","admin_full_name":"NRS A"}'::jsonb, now(), now()),
  ('00000000-0000-0000-0000-000000000202', 'nrs-stage1-b@example.invalid',
   '{"tsflow_signup_intent":"business_registration","business_name":"NRS Test B","admin_full_name":"NRS B"}'::jsonb, now(), now()),
  ('00000000-0000-0000-0000-000000000203', 'nrs-stage1-staff@example.invalid',
   '{"tsflow_signup_intent":"business_registration","business_name":"NRS Test C","admin_full_name":"NRS Staff"}'::jsonb, now(), now());

INSERT INTO auth.sessions (id, user_id, aal, not_after, created_at, updated_at)
SELECT ('00000000-0000-0000-0000-0000000003' || right(id::text, 2))::uuid, id, 'aal1', now() + interval '1 hour', now(), now()
FROM auth.users WHERE id::text LIKE '00000000-0000-0000-0000-0000000002%';

INSERT INTO public.companies (id, name) VALUES
  ('00000000-0000-0000-0000-0000000002c1', 'NRS Stage 1 A'),
  ('00000000-0000-0000-0000-0000000002c2', 'NRS Stage 1 B');
INSERT INTO public.company_members (company_id, user_id, status) VALUES
  ('00000000-0000-0000-0000-0000000002c1', '00000000-0000-0000-0000-000000000201', 'Active'),
  ('00000000-0000-0000-0000-0000000002c1', '00000000-0000-0000-0000-000000000203', 'Active'),
  ('00000000-0000-0000-0000-0000000002c2', '00000000-0000-0000-0000-000000000202', 'Active');
INSERT INTO public.user_roles (user_id, company_id, role) VALUES
  ('00000000-0000-0000-0000-000000000201', '00000000-0000-0000-0000-0000000002c1', 'company_admin'),
  ('00000000-0000-0000-0000-000000000203', '00000000-0000-0000-0000-0000000002c1', 'staff_user'),
  ('00000000-0000-0000-0000-000000000202', '00000000-0000-0000-0000-0000000002c2', 'company_admin');
INSERT INTO public.customers (id, company_id, name) VALUES
  ('00000000-0000-0000-0000-0000000002d1', '00000000-0000-0000-0000-0000000002c1', 'Buyer Ltd');
INSERT INTO public.products (id, company_id, sku, name, price, hsn_code, product_category) VALUES
  ('00000000-0000-0000-0000-0000000002e1', '00000000-0000-0000-0000-0000000002c1', 'CHAIR-1', 'Chair', 100, '9401.00', 'Seats');

CREATE FUNCTION pg_temp.as_service() RETURNS void LANGUAGE plpgsql AS $$
BEGIN
  PERFORM set_config('request.jwt.claim.role', 'service_role', true);
  PERFORM set_config('request.jwt.claims', '{"role":"service_role"}', true);
END $$;
CREATE FUNCTION pg_temp.as_user(_id text) RETURNS void LANGUAGE plpgsql AS $$
BEGIN
  PERFORM set_config('request.jwt.claim.role', 'authenticated', true);
  PERFORM set_config('request.jwt.claim.sub', _id, true);
  PERFORM set_config('request.jwt.claims', json_build_object('role', 'authenticated', 'sub', _id, 'aal', 'aal1',
    'session_id', '00000000-0000-0000-0000-0000000003' || right(_id, 2))::text, true);
END $$;
CREATE FUNCTION pg_temp.make(_id text, _status text, _submission text, _irn text) RETURNS void LANGUAGE sql AS $$
  INSERT INTO public.invoices (id, company_id, number, customer_id, customer_name, issue_date, due_date, status, submission_status, irn, subtotal, tax, total)
  VALUES (_id::uuid, '00000000-0000-0000-0000-0000000002c1', 'T-' || right(_id, 4), '00000000-0000-0000-0000-0000000002d1', 'Buyer Ltd',
    '2026-12-01', '2026-12-31', 'Draft', 'not_submitted', NULL, 100, 7.5, 107.5);
  INSERT INTO public.invoice_lines (invoice_id, product_id, description, qty, unit_price, line_total, hsn_code, product_category)
  VALUES (_id::uuid, '00000000-0000-0000-0000-0000000002e1', 'Chair', 1, 100, 100, '9401.00', 'Seats');
  UPDATE public.invoices SET status = _status::public.invoice_status,
    submission_status = _submission::public.nrs_submission_status, irn = _irn WHERE id = _id::uuid;
$$;

SELECT pg_temp.as_service();
SELECT pg_temp.make('00000000-0000-0000-0000-00000000f001', 'Signed', 'signed', 'T1-ABCDEFGH-20261201');
SELECT pg_temp.make('00000000-0000-0000-0000-00000000f002', 'Rejected', 'rejected', 'T2-ABCDEFGH-20261201');
SELECT pg_temp.make('00000000-0000-0000-0000-00000000f003', 'Ready', 'not_submitted', NULL);
SELECT pg_temp.make('00000000-0000-0000-0000-00000000f004', 'Rejected', 'rejected', 'T4-ABCDEFGH-20261201');
SELECT pg_temp.make('00000000-0000-0000-0000-00000000f005', 'Draft', 'not_submitted', NULL);
SELECT pg_temp.make('00000000-0000-0000-0000-00000000f006', 'Rejected', 'rejected', NULL);
INSERT INTO public.nrs_submission_attempts (invoice_id, company_id, environment, status) VALUES
  ('00000000-0000-0000-0000-00000000f002', '00000000-0000-0000-0000-0000000002c1', 'sandbox', 'failed'),
  ('00000000-0000-0000-0000-00000000f004', '00000000-0000-0000-0000-0000000002c1', 'sandbox', 'unknown');
UPDATE public.invoices SET submission_response = '{"stage":"nrs_validate"}'
  WHERE id = '00000000-0000-0000-0000-00000000f002';

-- Signed content is locked for everyone, including the service role.
SELECT extensions.throws_ok(
  $$ UPDATE public.invoices SET total = 1 WHERE id = '00000000-0000-0000-0000-00000000f001' $$,
  '23514', NULL, 'service role cannot change a signed total');
SELECT extensions.throws_ok(
  $$ UPDATE public.invoice_lines SET qty = 5 WHERE invoice_id = '00000000-0000-0000-0000-00000000f001' $$,
  '23514', NULL, 'signed line cannot be changed');
SELECT extensions.throws_ok(
  $$ DELETE FROM public.invoice_lines WHERE invoice_id = '00000000-0000-0000-0000-00000000f001' $$,
  '23514', NULL, 'signed line cannot be removed');
SELECT extensions.throws_ok(
  $$ INSERT INTO public.invoice_lines (invoice_id, description, hsn_code, product_category) VALUES ('00000000-0000-0000-0000-00000000f001', 'Extra', '9401', 'Seats') $$,
  '23514', NULL, 'a line cannot be added to a signed invoice');
SELECT extensions.throws_ok(
  $$ UPDATE public.invoice_lines SET invoice_id = '00000000-0000-0000-0000-00000000f001' WHERE invoice_id = '00000000-0000-0000-0000-00000000f005' $$,
  '23514', NULL, 'a line cannot be moved onto a signed invoice');
SELECT extensions.lives_ok(
  $$ UPDATE public.invoices SET qr_code = 'x', amount_paid = 107.5, payment_status = 'Paid' WHERE id = '00000000-0000-0000-0000-00000000f001' $$,
  'QR repair and payment totals still work on a signed invoice');

SELECT pg_temp.as_user('00000000-0000-0000-0000-000000000201');
SET LOCAL ROLE authenticated;
SELECT extensions.throws_ok(
  $$ UPDATE public.invoices SET notes = 'changed' WHERE id = '00000000-0000-0000-0000-00000000f001' $$,
  '23514', NULL, 'admin cannot change a signed invoice');
SELECT extensions.throws_ok(
  $$ DELETE FROM public.invoices WHERE id = '00000000-0000-0000-0000-00000000f001' $$,
  '23514', NULL, 'signed invoice cannot be deleted');
SELECT extensions.throws_ok(
  $$ DELETE FROM public.invoices WHERE id = '00000000-0000-0000-0000-00000000f002' $$,
  '23514', NULL, 'an invoice NRS rejected cannot be deleted');
SELECT extensions.throws_ok(
  $$ UPDATE public.invoices SET status = 'Draft' WHERE id = '00000000-0000-0000-0000-00000000f002' $$,
  NULL, NULL, 'admin cannot move a rejected invoice directly');
SELECT set_config('ts360.nrs_reopen_invoice', '00000000-0000-0000-0000-00000000f002', true);
SELECT extensions.throws_ok(
  $$ UPDATE public.invoices SET status = 'Draft' WHERE id = '00000000-0000-0000-0000-00000000f002' $$,
  NULL, NULL, 'setting the reopen marker by hand gives nothing');
SELECT set_config('ts360.nrs_reopen_invoice', '', true);
SELECT extensions.throws_ok(
  $$ UPDATE public.invoices SET nrs_reopen_count = 9 WHERE id = '00000000-0000-0000-0000-00000000f005' $$,
  '42501', NULL, 'the reopen count is system-managed');

-- Reopening.
SELECT extensions.throws_ok(
  $$ SELECT public.nrs_reopen_rejected_invoice('00000000-0000-0000-0000-0000000002c1', '00000000-0000-0000-0000-00000000f001') $$,
  '23514', 'Only a rejected invoice can be reopened', 'signed invoice cannot be reopened');
SELECT extensions.throws_ok(
  $$ SELECT public.nrs_reopen_rejected_invoice('00000000-0000-0000-0000-0000000002c1', '00000000-0000-0000-0000-00000000f004') $$,
  '23514', 'NRS may already have signed this invoice, so it cannot be reopened', 'unknown outcome cannot be reopened');
SELECT pg_temp.as_user('00000000-0000-0000-0000-000000000202');
SELECT extensions.throws_ok(
  $$ SELECT public.nrs_reopen_rejected_invoice('00000000-0000-0000-0000-0000000002c1', '00000000-0000-0000-0000-00000000f002') $$,
  '42501', NULL, 'another company cannot reopen');
SELECT extensions.throws_ok(
  $$ SELECT public.nrs_reopen_rejected_invoice('00000000-0000-0000-0000-0000000002c2', '00000000-0000-0000-0000-00000000f002') $$,
  '42501', NULL, 'another company cannot reopen through its own ID');
SELECT pg_temp.as_user('00000000-0000-0000-0000-000000000203');
SELECT extensions.throws_ok(
  $$ SELECT public.nrs_reopen_rejected_invoice('00000000-0000-0000-0000-0000000002c1', '00000000-0000-0000-0000-00000000f002') $$,
  '42501', NULL, 'staff cannot reopen');
SELECT pg_temp.as_user('00000000-0000-0000-0000-000000000201');
SELECT extensions.lives_ok(
  $$ SELECT public.nrs_reopen_rejected_invoice('00000000-0000-0000-0000-0000000002c1', '00000000-0000-0000-0000-00000000f002') $$,
  'admin can reopen a rejected invoice');
SELECT extensions.results_eq(
  $$ SELECT status::text, submission_status::text, irn, nrs_reopen_count, submission_response->>'stage' FROM public.invoices WHERE id = '00000000-0000-0000-0000-00000000f002' $$,
  $$ VALUES ('Draft', 'not_submitted', NULL::text, 1, 'nrs_validate') $$,
  'reopened as Draft, IRN cleared, reason kept');
SELECT extensions.lives_ok(
  $$ UPDATE public.invoices SET number = 'T-FIXED', issue_date = '2026-12-02' WHERE id = '00000000-0000-0000-0000-00000000f002' $$,
  'a reopened invoice can be corrected');
SELECT extensions.lives_ok(
  $$ UPDATE public.invoice_lines SET description = 'Office chair' WHERE invoice_id = '00000000-0000-0000-0000-00000000f002' $$,
  'its lines can be corrected');
SELECT extensions.throws_ok(
  $$ DELETE FROM public.invoices WHERE id = '00000000-0000-0000-0000-00000000f002' $$,
  '23514', NULL, 'a reopened invoice that was sent still cannot be deleted');
SELECT extensions.lives_ok(
  $$ DELETE FROM public.invoices WHERE id = '00000000-0000-0000-0000-00000000f005' $$,
  'a draft that never went out can be deleted with its lines');
SELECT extensions.lives_ok(
  $$ DELETE FROM public.invoices WHERE id = '00000000-0000-0000-0000-00000000f006' $$,
  'an invoice rejected before sending can be deleted');
SELECT extensions.throws_ok(
  $$ SELECT public.nrs_claim_submission_attempt('00000000-0000-0000-0000-00000000f003', '00000000-0000-0000-0000-0000000002c1', 'sandbox', NULL) $$,
  '42501', NULL, 'users cannot claim an attempt');
RESET ROLE;

SELECT extensions.is(
  (SELECT count(*)::int FROM public.audit_logs WHERE company_id = '00000000-0000-0000-0000-0000000002c1' AND action = 'Reopened rejected invoice'),
  1, 'reopening is recorded once');
SELECT extensions.is(
  (SELECT count(*)::int FROM public.nrs_submission_attempts WHERE invoice_id = '00000000-0000-0000-0000-00000000f002'),
  1, 'the earlier attempt is kept');

-- Claiming.
SELECT pg_temp.as_service();
SELECT extensions.throws_like(
  $$ SELECT public.nrs_claim_submission_attempt('00000000-0000-0000-0000-00000000f001', '00000000-0000-0000-0000-0000000002c1', 'sandbox', NULL) $$,
  '%already completed%', 'signed invoice cannot be claimed, even without a complete QR');
SELECT extensions.throws_like(
  $$ SELECT public.nrs_claim_submission_attempt('00000000-0000-0000-0000-00000000f002', '00000000-0000-0000-0000-0000000002c1', 'sandbox', NULL) $$,
  '%not ready to send%', 'a draft cannot be claimed');
SELECT extensions.lives_ok(
  $$ SELECT public.nrs_claim_submission_attempt('00000000-0000-0000-0000-00000000f003', '00000000-0000-0000-0000-0000000002c1', 'sandbox', NULL) $$,
  'a Ready invoice can be claimed');
SELECT extensions.throws_ok(
  $$ UPDATE public.invoices SET total = 5 WHERE id = '00000000-0000-0000-0000-00000000f003' $$,
  '23514', NULL, 'an invoice being sent is locked');
SELECT extensions.lives_ok(
  $$ UPDATE public.invoices SET irn = 'T3', submission_status = 'pending', nrs_payment_status = 'PAID' WHERE id = '00000000-0000-0000-0000-00000000f003' $$,
  'the submission service can record progress');

-- Removing a customer or product must not be blocked by, or alter, a signed invoice.
SELECT extensions.lives_ok(
  $$ DELETE FROM public.products WHERE id = '00000000-0000-0000-0000-0000000002e1' $$,
  'a product used on a signed invoice can still be removed');
SELECT extensions.lives_ok(
  $$ DELETE FROM public.customers WHERE id = '00000000-0000-0000-0000-0000000002d1' $$,
  'a customer on a signed invoice can still be removed');

SELECT * FROM extensions.finish();
ROLLBACK;
