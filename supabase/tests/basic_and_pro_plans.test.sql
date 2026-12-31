BEGIN;

SELECT extensions.plan(53);

-- Everything below rolls back.
UPDATE public.mfa_rollout_config SET phase = 'off' WHERE singleton;
INSERT INTO auth.users (id, email, raw_user_meta_data, created_at, updated_at)
SELECT ('00000000-0000-0000-0000-00000000080' || n)::uuid, 'plan' || n || '@example.invalid',
  jsonb_build_object('tsflow_signup_intent', 'business_registration', 'business_name', 'Plan ' || n, 'admin_full_name', 'Plan ' || n), now(), now()
FROM generate_series(1, 4) n;
INSERT INTO auth.sessions (id, user_id, aal, not_after, created_at, updated_at)
SELECT ('00000000-0000-0000-0000-00000000090' || n)::uuid, ('00000000-0000-0000-0000-00000000080' || n)::uuid, 'aal1', now() + interval '1 hour', now(), now()
FROM generate_series(1, 4) n;
INSERT INTO public.companies (id, name) VALUES ('00000000-0000-0000-0000-0000000005c1', 'Plan A'), ('00000000-0000-0000-0000-0000000005c2', 'Plan B');
-- 1 runs company A, 2 is staff there, 3 runs company B, 4 owns the software.
INSERT INTO public.company_members (company_id, user_id, status) VALUES
  ('00000000-0000-0000-0000-0000000005c1', '00000000-0000-0000-0000-000000000801', 'Active'),
  ('00000000-0000-0000-0000-0000000005c1', '00000000-0000-0000-0000-000000000802', 'Active'),
  ('00000000-0000-0000-0000-0000000005c2', '00000000-0000-0000-0000-000000000803', 'Active');
INSERT INTO public.user_roles (user_id, company_id, role) VALUES
  ('00000000-0000-0000-0000-000000000801', '00000000-0000-0000-0000-0000000005c1', 'company_admin'),
  ('00000000-0000-0000-0000-000000000802', '00000000-0000-0000-0000-0000000005c1', 'staff_user'),
  ('00000000-0000-0000-0000-000000000803', '00000000-0000-0000-0000-0000000005c2', 'company_admin');
INSERT INTO public.software_owners (email, user_id, joined_at) VALUES ('plan4@example.invalid', '00000000-0000-0000-0000-000000000804', now());

CREATE FUNCTION pg_temp.act(_n integer) RETURNS void LANGUAGE sql AS $$
  SELECT set_config('request.jwt.claims', jsonb_build_object('role', 'authenticated', 'aal', CASE WHEN _n = 4 THEN 'aal2' ELSE 'aal1' END,
    'sub', '00000000-0000-0000-0000-00000000080' || _n, 'session_id', '00000000-0000-0000-0000-00000000090' || _n)::text, true);
$$;
CREATE FUNCTION pg_temp.a() RETURNS uuid LANGUAGE sql IMMUTABLE AS $$ SELECT '00000000-0000-0000-0000-0000000005c1'::uuid $$;
CREATE FUNCTION pg_temp.b() RETURNS uuid LANGUAGE sql IMMUTABLE AS $$ SELECT '00000000-0000-0000-0000-0000000005c2'::uuid $$;
CREATE FUNCTION pg_temp.today() RETURNS date LANGUAGE sql AS $$ SELECT (now() AT TIME ZONE 'Africa/Lagos')::date $$;
CREATE FUNCTION pg_temp.pro() RETURNS text LANGUAGE sql AS $$ SELECT public.company_plan_state(pg_temp.a()) ->> 'pro' $$;
-- What the signed-in person's own browser would get back.
CREATE FUNCTION pg_temp.count_as_user(_table text) RETURNS integer LANGUAGE plpgsql AS $$
DECLARE v integer;
BEGIN
  SET LOCAL ROLE authenticated;
  EXECUTE format('SELECT count(*) FROM public.%I WHERE company_id = %L', _table, pg_temp.a()) INTO v;
  RESET ROLE;
  RETURN v;
END $$;
CREATE FUNCTION pg_temp.try_as_user(_sql text) RETURNS text LANGUAGE plpgsql AS $$
BEGIN
  SET LOCAL ROLE authenticated;
  EXECUTE _sql;
  RESET ROLE;
  RETURN 'worked';
EXCEPTION WHEN OTHERS THEN RESET ROLE; RETURN SQLSTATE;
END $$;

-- A new company starts on Basic.
SELECT extensions.is((SELECT plan FROM public.company_plans WHERE company_id = pg_temp.a()), 'basic', 'a new company starts on Basic');
SELECT pg_temp.act(1);
SELECT extensions.is(pg_temp.pro(), 'false', 'a Basic company does not have Pro');

-- Records left from an earlier Pro period.
INSERT INTO public.crm_leads (id, company_id, full_name, source) VALUES ('00000000-0000-0000-0000-0000000005d1', pg_temp.a(), 'Old Lead', 'Other');
SELECT extensions.is(public.crm_is_company_admin(pg_temp.a()), false, 'Basic: the administrator has no CRM administration');
SELECT extensions.is(public.crm_is_member(pg_temp.a()), false, 'Basic: nobody is in the CRM');
SELECT extensions.is(public.crm_has_permission(pg_temp.a(), 'crm.access', NULL), false, 'Basic: no CRM permission');
SELECT extensions.is(pg_temp.count_as_user('crm_leads'), 0, 'Basic: leads cannot be read');
SELECT extensions.is(pg_temp.count_as_user('crm_pipelines'), 0, 'Basic: pipelines cannot be read');
SELECT extensions.is(pg_temp.count_as_user('accounting_settings'), 0, 'Basic: the accounting setting cannot be read');
SELECT extensions.is(pg_temp.count_as_user('accounting_chart_of_accounts'), 0, 'Basic: accounts cannot be read');
SELECT extensions.isnt(pg_temp.try_as_user(format('INSERT INTO public.crm_leads (company_id, full_name, source, created_by) VALUES (%L, ''New'', ''Other'', %L)', pg_temp.a(), '00000000-0000-0000-0000-000000000801')), 'worked', 'Basic: a lead cannot be added');
SELECT extensions.is(pg_temp.try_as_user(format('SELECT public.crm_delete_records(%L, ''leads'', ARRAY[%L]::uuid[])', pg_temp.a(), '00000000-0000-0000-0000-0000000005d1')), '42501', 'Basic: a lead cannot be deleted');
SELECT extensions.throws_ok(format('SELECT public.accounting_set_enabled(%L, true)', pg_temp.a()), '42501', 'Accounting is part of Pro', 'Basic: accounting cannot be switched on');

-- Invoicing never depends on the plan.
SELECT extensions.is(pg_temp.try_as_user(format('INSERT INTO public.customers (id, company_id, name) VALUES (''00000000-0000-0000-0000-0000000005e1'', %L, ''Buyer Ltd'')', pg_temp.a())), 'worked', 'Basic: a customer can be added');
SELECT extensions.is(pg_temp.try_as_user(format('INSERT INTO public.products (company_id, sku, name, price) VALUES (%L, ''RICE'', ''Rice'', 100)', pg_temp.a())), 'worked', 'Basic: a product can be added');
SELECT extensions.is(pg_temp.try_as_user(format('INSERT INTO public.invoices (id, company_id, number, customer_name, issue_date, due_date, subtotal, tax, total) VALUES (''00000000-0000-0000-0000-0000000005f1'', %L, ''P-1'', ''Buyer Ltd'', current_date, current_date, 100, 7.5, 107.5)', pg_temp.a())), 'worked', 'Basic: an invoice can be written');
SELECT extensions.is(pg_temp.count_as_user('invoices'), 1, 'Basic: invoices can be read');
SELECT set_config('request.jwt.claims', '{"role":"service_role"}', true);
INSERT INTO public.nrs_submission_attempts (invoice_id, company_id, environment, status, started_at) VALUES ('00000000-0000-0000-0000-0000000005f1', pg_temp.a(), 'sandbox', 'succeeded', now());
UPDATE public.invoices SET irn = 'P1-ABCDEFGH-20270101', status = 'Signed', submission_status = 'signed', nrs_signed_at = now() WHERE id = '00000000-0000-0000-0000-0000000005f1';
SELECT extensions.is((SELECT status::text FROM public.invoices WHERE number = 'P-1' AND company_id = pg_temp.a()), 'Signed', 'Basic: an invoice can be signed');
SELECT pg_temp.act(1);
SELECT extensions.lives_ok(format('SELECT public.invoice_record_payment(%L, ''00000000-0000-0000-0000-0000000005f1'', ''00000000-0000-0000-0000-0000000005a1'', 107.5, current_date, ''cash'')', pg_temp.a()), 'Basic: a payment can be recorded');
SELECT extensions.is((SELECT payment_status::text FROM public.invoices WHERE number = 'P-1' AND company_id = pg_temp.a()), 'Paid', 'Basic: the invoice becomes paid');

-- Nobody in a company can give themselves Pro.
SELECT extensions.is(pg_temp.try_as_user(format('UPDATE public.company_plans SET plan = ''pro'' WHERE company_id = %L', pg_temp.a())), '42501', 'an administrator cannot change the plan');
SELECT extensions.is(pg_temp.try_as_user(format('INSERT INTO public.plan_payments VALUES (gen_random_uuid(), %L, ''pro'', 1, current_date, current_date)', pg_temp.a())), '42501', 'an administrator cannot record a payment');
SELECT extensions.throws_ok(format('SELECT public.owner_set_company_plan(%L, ''pro'')', pg_temp.a()), '42501', NULL, 'an administrator cannot use the owner''s controls');
SELECT extensions.throws_ok(format('SELECT public.owner_record_plan_payment(gen_random_uuid(), %L, ''pro'', 1, current_date, current_date + 5)', pg_temp.a()), '42501', NULL, 'an administrator cannot use the owner''s payment form');
SELECT extensions.throws_ok('SELECT public.owner_save_plan_prices(0, 0, 0, 0, true)', '42501', NULL, 'an administrator cannot change prices');
SELECT extensions.is(pg_temp.try_as_user('SELECT count(*) FROM public.company_plans'), '42501', 'an administrator cannot read the plan list');
SELECT extensions.is(pg_temp.try_as_user('SELECT private.company_has_pro(gen_random_uuid())'), '42501', 'the plan check itself is private');
SELECT pg_temp.act(3);
SELECT extensions.throws_ok(format('SELECT public.company_plan_state(%L)', pg_temp.a()), '42501', NULL, 'another company''s plan is private');
SELECT extensions.throws_ok(format('SELECT public.company_start_pro_trial(%L)', pg_temp.a()), '42501', NULL, 'another company''s trial cannot be started');

-- One trial for each company.
SELECT pg_temp.act(2);
SELECT extensions.throws_ok(format('SELECT public.company_start_pro_trial(%L)', pg_temp.a()), '42501', NULL, 'staff cannot start the trial');
SELECT pg_temp.act(1);
SELECT extensions.lives_ok(format('SELECT public.company_start_pro_trial(%L)', pg_temp.a()), 'an administrator can start the trial');
SELECT extensions.is(pg_temp.pro(), 'true', 'the trial gives Pro');
SELECT extensions.is(pg_temp.count_as_user('crm_leads'), 1, 'earlier leads come back');
SELECT extensions.lives_ok(format('SELECT public.accounting_set_enabled(%L, true)', pg_temp.a()), 'accounting can be switched on');
SELECT extensions.is(pg_temp.count_as_user('accounting_settings'), 1, 'the accounting setting can be read');
UPDATE public.company_plans SET trial_ends_at = now() - interval '1 second' WHERE company_id = pg_temp.a();
SELECT extensions.is(pg_temp.pro(), 'false', 'the trial ends by itself');
SELECT extensions.is(pg_temp.count_as_user('crm_leads'), 0, 'leads are locked again, not lost');
SELECT extensions.throws_ok(format('SELECT public.company_start_pro_trial(%L)', pg_temp.a()), '22023', 'The free trial has already been used', 'the trial works once');

-- Automatic work waits while on Basic.
INSERT INTO public.crm_retention_policies (company_id, module_key, retain_days, auto_archive) VALUES (pg_temp.a(), 'recycle_bin', 30, true)
  ON CONFLICT (company_id, module_key) DO UPDATE SET auto_archive = true, retain_days = 30;
INSERT INTO public.crm_recycle_bin (company_id, module_key, original_id, label, snapshot, deleted_at) VALUES (pg_temp.a(), 'leads', gen_random_uuid(), 'Kept', '{}', now() - interval '90 days');
SELECT private.crm_apply_retention_policies();
SELECT extensions.is((SELECT count(*)::integer FROM public.crm_recycle_bin WHERE company_id = pg_temp.a()), 1, 'nothing is cleaned up while on Basic');

-- The software owner.
SELECT pg_temp.act(4);
SELECT extensions.lives_ok(format('SELECT public.owner_record_plan_payment(''00000000-0000-0000-0000-0000000005b1'', %L, ''pro'', 25000, %L, %L)', pg_temp.a(), pg_temp.today(), pg_temp.today() + 30), 'the owner records a payment');
SELECT extensions.lives_ok(format('SELECT public.owner_record_plan_payment(''00000000-0000-0000-0000-0000000005b1'', %L, ''pro'', 25000, %L, %L)', pg_temp.a(), pg_temp.today(), pg_temp.today() + 30), 'sending it twice is harmless');
SELECT extensions.is((SELECT count(*)::integer FROM public.plan_payments WHERE company_id = pg_temp.a()), 1, 'and it is recorded once');
SELECT pg_temp.act(1);
SELECT extensions.is(pg_temp.pro(), 'true', 'a paid company has Pro');
UPDATE public.company_plans SET renews_on = pg_temp.today() WHERE company_id = pg_temp.a();
SELECT extensions.is(pg_temp.pro(), 'true', 'Pro lasts through its final day');
UPDATE public.company_plans SET renews_on = pg_temp.today() - 1 WHERE company_id = pg_temp.a();
SELECT extensions.is(pg_temp.pro(), 'false', 'and goes back to Basic the day after');
SELECT extensions.is(pg_temp.count_as_user('invoices'), 1, 'invoices stay open when a payment is late');
SELECT extensions.is(pg_temp.try_as_user('DO $x$ BEGIN IF EXISTS (SELECT 1 FROM public.plan_prices) THEN RAISE EXCEPTION ''seen''; END IF; END $x$'), 'worked', 'customers cannot see prices yet');
SELECT pg_temp.act(4);
SELECT extensions.lives_ok('SELECT public.owner_save_plan_prices(60000, 100000, 20000, 200000, true)', 'the owner changes prices');
SELECT pg_temp.act(1);
SELECT extensions.is(pg_temp.try_as_user('DO $x$ BEGIN IF NOT EXISTS (SELECT 1 FROM public.plan_prices WHERE pro_month = 20000) THEN RAISE EXCEPTION ''not seen''; END IF; END $x$'), 'worked', 'and customers see them once shown');
SELECT pg_temp.act(4);
SELECT extensions.lives_ok(format('SELECT public.owner_set_company_plan(%L, ''trial'')', pg_temp.a()), 'the owner can give another trial');
SELECT extensions.is((SELECT count(*)::integer FROM public.audit_logs WHERE company_id = pg_temp.a() AND category = 'Settings' AND action IN ('Changed the plan', 'Started a Pro trial')), 3, 'each change is written down');

INSERT INTO public.crm_profile_assignments (company_id, user_id, profile, scope, assigned_by)
SELECT pg_temp.a(), ('00000000-0000-0000-0000-00000000080' || n)::uuid, 'crm_admin', 'company', '00000000-0000-0000-0000-000000000801' FROM generate_series(1, 2) n ON CONFLICT DO NOTHING;
SELECT extensions.is((SELECT count(*)::integer FROM public.crm_profile_assignments WHERE company_id = pg_temp.a() AND user_id = '00000000-0000-0000-0000-000000000802'), 1, 'staff have sales access');
UPDATE public.company_members SET status = 'Disabled' WHERE company_id = pg_temp.a() AND user_id = '00000000-0000-0000-0000-000000000802';
SELECT extensions.is((SELECT count(*)::integer FROM public.crm_profile_assignments WHERE company_id = pg_temp.a() AND user_id = '00000000-0000-0000-0000-000000000802'), 0, 'which goes when they are removed from the company');
SELECT extensions.is((SELECT count(*)::integer FROM public.crm_profile_assignments WHERE company_id = pg_temp.a() AND user_id = '00000000-0000-0000-0000-000000000801'), 1, 'and nobody else loses theirs');

SELECT * FROM extensions.finish();
ROLLBACK;
