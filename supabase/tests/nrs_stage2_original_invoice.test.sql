BEGIN;

SELECT extensions.plan(14);

-- Everything below rolls back.
UPDATE public.mfa_rollout_config SET phase = 'off' WHERE singleton;
INSERT INTO auth.users (id, email, raw_user_meta_data, created_at, updated_at) VALUES
  ('00000000-0000-0000-0000-000000000201', 'nrs-stage2@example.invalid',
   '{"tsflow_signup_intent":"business_registration","business_name":"NRS Test A","admin_full_name":"NRS A"}'::jsonb, now(), now());
INSERT INTO auth.sessions (id, user_id, aal, not_after, created_at, updated_at) VALUES
  ('00000000-0000-0000-0000-000000000301', '00000000-0000-0000-0000-000000000201', 'aal1', now() + interval '1 hour', now(), now());
INSERT INTO public.companies (id, name) VALUES
  ('00000000-0000-0000-0000-0000000002c1', 'NRS Stage 2 A'),
  ('00000000-0000-0000-0000-0000000002c2', 'NRS Stage 2 B');
INSERT INTO public.company_members (company_id, user_id, status) VALUES
  ('00000000-0000-0000-0000-0000000002c1', '00000000-0000-0000-0000-000000000201', 'Active');
INSERT INTO public.user_roles (user_id, company_id, role) VALUES
  ('00000000-0000-0000-0000-000000000201', '00000000-0000-0000-0000-0000000002c1', 'company_admin');

SELECT set_config('request.jwt.claim.role', 'service_role', true), set_config('request.jwt.claims', '{"role":"service_role"}', true);

CREATE FUNCTION pg_temp.make(_id text, _company text, _status text, _irn text, _original text DEFAULT NULL) RETURNS void LANGUAGE sql AS $$
  INSERT INTO public.invoices (id, company_id, number, customer_name, issue_date, due_date, subtotal, tax, total, original_invoice_id)
  VALUES (_id::uuid, _company::uuid, 'T-' || right(_id, 4), 'Buyer Ltd', '2026-12-01', '2026-12-31', 100, 0, 100, _original::uuid);
  UPDATE public.invoices SET status = _status::public.invoice_status, irn = _irn WHERE id = _id::uuid;
$$;
CREATE FUNCTION pg_temp.edit(_header jsonb) RETURNS uuid LANGUAGE sql AS $$
  SELECT (public.update_invoice_atomic('00000000-0000-0000-0000-00000000f010', '00000000-0000-0000-0000-0000000002c1',
    '{"number":"CN-1","customer_name":"Buyer Ltd","issue_date":"2026-12-02","due_date":"2026-12-31","invoice_type":"380","transaction_type":"B2C"}'::jsonb || _header,
    '[{"description":"Chair","qty":1,"unit_price":100,"tax_rate":7.5,"tax_category":"Z","hsn_code":"9401.00","product_category":"Seats"}]'::jsonb) ->> 'original_invoice_id')::uuid;
$$;

SELECT pg_temp.make('00000000-0000-0000-0000-00000000f001', '00000000-0000-0000-0000-0000000002c1', 'Signed', 'T1-ABCDEFGH-20261201');
SELECT pg_temp.make('00000000-0000-0000-0000-00000000f002', '00000000-0000-0000-0000-0000000002c1', 'Ready', NULL);
SELECT pg_temp.make('00000000-0000-0000-0000-00000000f003', '00000000-0000-0000-0000-0000000002c2', 'Signed', 'T3-ABCDEFGH-20261201');
SELECT pg_temp.make('00000000-0000-0000-0000-00000000f004', '00000000-0000-0000-0000-0000000002c1', 'Validated', 'T4-ABCDEFGH-20261201');

SELECT extensions.lives_ok($$SELECT pg_temp.make('00000000-0000-0000-0000-00000000f010', '00000000-0000-0000-0000-0000000002c1', 'Draft', NULL)$$,
  'a draft credit note can be saved before its original is chosen');
SELECT extensions.lives_ok($$SELECT pg_temp.make('00000000-0000-0000-0000-00000000f011', '00000000-0000-0000-0000-0000000002c1', 'Draft', NULL, '00000000-0000-0000-0000-00000000f001')$$,
  'a new credit note can name a signed invoice');
SELECT extensions.throws_ok($$SELECT pg_temp.make('00000000-0000-0000-0000-00000000f012', '00000000-0000-0000-0000-0000000002c1', 'Draft', NULL, '00000000-0000-0000-0000-00000000f003')$$,
  '23514', NULL, 'another company''s invoice cannot be named');

SELECT set_config('request.jwt.claim.role', 'authenticated', true), set_config('request.jwt.claim.sub', '00000000-0000-0000-0000-000000000201', true),
  set_config('request.jwt.claims', '{"role":"authenticated","sub":"00000000-0000-0000-0000-000000000201","aal":"aal1","session_id":"00000000-0000-0000-0000-000000000301"}', true);
SET LOCAL ROLE authenticated;

SELECT extensions.is(pg_temp.edit('{"original_invoice_id":"00000000-0000-0000-0000-00000000f001"}'), '00000000-0000-0000-0000-00000000f001'::uuid, 'an edit saves the original invoice');
SELECT extensions.is(pg_temp.edit('{}'), '00000000-0000-0000-0000-00000000f001'::uuid, 'an app that does not send the field keeps it');
SELECT extensions.throws_ok($$SELECT pg_temp.edit('{"original_invoice_id":"00000000-0000-0000-0000-00000000f002"}')$$, '23514', NULL, 'an unsigned invoice cannot be named');
SELECT extensions.throws_ok($$SELECT pg_temp.edit('{"original_invoice_id":"00000000-0000-0000-0000-00000000f004"}')$$, '23514', NULL, 'an invoice that was only validated cannot be named');
SELECT extensions.throws_ok($$SELECT pg_temp.edit('{"original_invoice_id":"00000000-0000-0000-0000-00000000f003"}')$$, '23514', NULL, 'an edit cannot name another company''s invoice');
SELECT extensions.throws_ok($$SELECT pg_temp.edit('{"original_invoice_id":"00000000-0000-0000-0000-00000000f010"}')$$, '23514', NULL, 'an invoice cannot name itself');
SELECT extensions.is(pg_temp.edit('{"original_invoice_id":null}'), NULL, 'an edit can clear the original invoice');
SELECT extensions.is((SELECT transaction_type::text FROM public.invoices WHERE id = '00000000-0000-0000-0000-00000000f010'), 'B2C', 'an edit saves the transaction type');
SELECT extensions.is((SELECT tax_category::text || ' ' || tax_amount::numeric(9,2) FROM public.invoice_lines WHERE invoice_id = '00000000-0000-0000-0000-00000000f010'), 'Z 0.00', 'an edit saves the lines');

RESET ROLE;
SELECT extensions.ok('G2B' = ANY (enum_range(NULL::public.nrs_transaction_type)::text[]), 'government to business can be stored');
SELECT extensions.ok(NOT has_function_privilege('authenticated', 'private.check_original_invoice()', 'EXECUTE'), 'the check cannot be called directly');

SELECT * FROM extensions.finish();
ROLLBACK;
