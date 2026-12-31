BEGIN;
SELECT extensions.plan(46);

-- Everything below rolls back. 1 runs a company, 2 is the first super admin, 3 is added later, 4 has not confirmed their email.
UPDATE public.mfa_rollout_config SET phase = 'off' WHERE singleton;
DELETE FROM public.software_owners;
INSERT INTO auth.users (id, email, email_confirmed_at, raw_user_meta_data, created_at, updated_at)
SELECT ('00000000-0000-0000-0000-00000000081' || n)::uuid, 'Owner' || n || '@example.invalid', CASE WHEN n <> 4 THEN now() END,
  jsonb_build_object('tsflow_signup_intent', 'business_registration', 'business_name', 'Owner ' || n, 'admin_full_name', 'Owner ' || n), now(), now()
FROM generate_series(1, 4) n;
INSERT INTO auth.sessions (id, user_id, aal, not_after, created_at, updated_at)
SELECT ('00000000-0000-0000-0000-00000000091' || n)::uuid, ('00000000-0000-0000-0000-00000000081' || n)::uuid, 'aal2', now() + interval '1 hour', now(), now()
FROM generate_series(1, 4) n;
INSERT INTO public.companies (id, name) VALUES ('00000000-0000-0000-0000-0000000006c1', 'Dash A');
INSERT INTO public.company_members (company_id, user_id, status) VALUES ('00000000-0000-0000-0000-0000000006c1', '00000000-0000-0000-0000-000000000811', 'Active');
INSERT INTO public.user_roles (user_id, company_id, role) VALUES ('00000000-0000-0000-0000-000000000811', '00000000-0000-0000-0000-0000000006c1', 'company_admin');
INSERT INTO public.invoices (company_id, number, customer_name, issue_date, due_date, subtotal, tax, total) VALUES ('00000000-0000-0000-0000-0000000006c1', 'D-1', 'Secret Buyer', current_date, current_date, 100, 7.5, 107.5);
INSERT INTO public.software_owners (email) VALUES ('owner2@example.invalid');

CREATE FUNCTION pg_temp.act(_n integer, _aal text DEFAULT 'aal2') RETURNS void LANGUAGE sql AS $$
  SELECT set_config('request.jwt.claims', jsonb_build_object('role', 'authenticated', 'aal', _aal,
    'sub', '00000000-0000-0000-0000-00000000081' || _n, 'session_id', '00000000-0000-0000-0000-00000000091' || _n)::text, true);
$$;
CREATE FUNCTION pg_temp.try_as_user(_sql text) RETURNS text LANGUAGE plpgsql AS $$
BEGIN
  SET LOCAL ROLE authenticated;
  EXECUTE _sql;
  RESET ROLE;
  RETURN 'worked';
EXCEPTION WHEN OTHERS THEN RESET ROLE; RETURN SQLSTATE;
END $$;
CREATE FUNCTION pg_temp.a() RETURNS uuid LANGUAGE sql IMMUTABLE AS $$ SELECT '00000000-0000-0000-0000-0000000006c1'::uuid $$;
CREATE FUNCTION pg_temp.today() RETURNS date LANGUAGE sql AS $$ SELECT (now() AT TIME ZONE 'Africa/Lagos')::date $$;

-- Someone who is not on the list, even a company administrator with a phone code.
SELECT pg_temp.act(1);
SELECT extensions.is(public.owner_me(), '{"owner": false}'::jsonb, 'a company administrator is not a super admin');
SELECT extensions.is(pg_temp.try_as_user(q), '42501', 'refused: ' || q) FROM unnest(ARRAY[
  'SELECT public.owner_companies()', 'SELECT public.owner_company(''00000000-0000-0000-0000-0000000006c1'')', 'SELECT public.owner_money()', 'SELECT public.owner_prices()', 'SELECT public.owner_admins()',
  'SELECT public.owner_phone_requests()', 'SELECT public.owner_add_admin(''owner1@example.invalid'', ''Me'')', 'SELECT public.owner_remove_admin(gen_random_uuid())', 'SELECT * FROM public.software_owners', 'SELECT * FROM public.owner_changes',
  'INSERT INTO public.software_owners (email) VALUES (''owner1@example.invalid'')', 'UPDATE public.software_owners SET email = ''owner1@example.invalid''']) q;

-- The old company-side role opens nothing here.
INSERT INTO public.user_roles (user_id, company_id, role) VALUES ('00000000-0000-0000-0000-000000000811', NULL, 'super_admin');
SELECT extensions.throws_ok('SELECT public.owner_companies()', '42501', NULL, 'the old super admin role does not open the dashboard');
DELETE FROM public.user_roles WHERE role = 'super_admin' AND user_id = '00000000-0000-0000-0000-000000000811';

-- The first super admin joins only with the phone code.
SELECT pg_temp.act(2, 'aal1');
SELECT extensions.is(public.owner_me() ->> 'needs_code', 'true', 'without the phone code they are asked for it');
SELECT extensions.is((SELECT joined_at FROM public.software_owners), NULL, 'and have not joined yet');
SELECT extensions.throws_ok('SELECT public.owner_companies()', '42501', NULL, 'and see nothing');
SELECT pg_temp.act(2);
SELECT extensions.throws_ok('SELECT public.owner_companies()', '42501', NULL, 'being on the list is not enough until they join');
SELECT extensions.is(public.owner_me() ->> 'needs_code', 'false', 'with the code they join, whatever the capitals in the email');
SELECT extensions.is((SELECT user_id FROM public.software_owners), '00000000-0000-0000-0000-000000000812'::uuid, 'and the place is theirs');
SELECT pg_temp.act(2, 'aal1');
SELECT extensions.throws_ok('SELECT public.owner_companies()', '42501', NULL, 'the code is needed every time');
SELECT pg_temp.act(2);

-- What they see, and do not see.
SELECT extensions.is((SELECT x ->> 'invoices' FROM jsonb_array_elements(public.owner_companies()) x WHERE x ->> 'name' = 'Dash A'), '1', 'they see how many invoices a company has');
SELECT extensions.ok(public.owner_companies()::text !~ 'Secret Buyer' AND public.owner_company(pg_temp.a())::text !~ 'Secret Buyer', 'but nothing inside them');
CREATE TEMP TABLE seen (n integer); GRANT ALL ON seen TO authenticated;
SELECT pg_temp.try_as_user('INSERT INTO seen SELECT count(*) FROM public.invoices WHERE number = ''D-1''');
SELECT extensions.is((SELECT n FROM seen), 0, 'the invoice itself cannot be read either');
SELECT extensions.is(public.owner_company(pg_temp.a()) #>> '{people,0,role}', 'company_admin', 'they see who runs the company');

-- Plans, payments and prices are written down.
SELECT extensions.lives_ok(format('SELECT public.owner_set_company_plan(%L, ''trial'')', pg_temp.a()), 'a trial can be given');
SELECT extensions.lives_ok(format('SELECT public.owner_record_plan_payment(''00000000-0000-0000-0000-0000000006b1'', %L, ''pro'', 250000, %L, %L)', pg_temp.a(), pg_temp.today(), pg_temp.today() + 365), 'a payment can be recorded');
SELECT extensions.lives_ok(format('SELECT public.owner_record_plan_payment(''00000000-0000-0000-0000-0000000006b1'', %L, ''pro'', 250000, %L, %L)', pg_temp.a(), pg_temp.today(), pg_temp.today() + 365), 'sending it twice is harmless');
SELECT extensions.is((SELECT array_agg(what ORDER BY id) FROM public.owner_changes WHERE company_id = pg_temp.a()),
  ARRAY['Moved Dash A from Basic to the Pro trial', 'Moved Dash A from the Pro trial to Pro', 'Recorded ₦250,000 from Dash A for Pro'], 'and each change is written once, in plain words');
SELECT extensions.is((SELECT sum((x ->> 'pro')::numeric) FROM jsonb_array_elements(public.owner_money() -> 'months') x), (SELECT sum(amount) FROM public.plan_payments WHERE plan = 'pro' AND extract(year FROM paid_on) = extract(year FROM pg_temp.today())), 'the year adds up');
SELECT extensions.is(jsonb_array_length(public.owner_money() -> 'months'), 12, 'every month is there');
SELECT extensions.lives_ok(format('SELECT public.owner_save_plan_prices(%s, %s, 30000.50, %s, true)', (public.owner_prices() ->> 'basic_setup'), (public.owner_prices() ->> 'basic_year'), (public.owner_prices() ->> 'pro_year')), 'prices can be changed');
SELECT extensions.ok(EXISTS (SELECT 1 FROM public.owner_changes WHERE kind = 'price' AND what LIKE 'Changed Pro a month from % to ₦30,000.50'), 'with the old and new price kept');

-- A lost phone is written down when asked for.
INSERT INTO public.mfa_recovery_requests (target_user_id, requested_by, reason) VALUES ('00000000-0000-0000-0000-000000000811', '00000000-0000-0000-0000-000000000812', 'Called them on their usual number');
SELECT extensions.is(jsonb_array_length(public.owner_phone_requests()), 1, 'a lost phone request is seen');
SELECT extensions.is(public.owner_phone_requests() #>> '{0,mine}', 'true', 'and who asked is known');
SELECT extensions.ok(EXISTS (SELECT 1 FROM public.owner_changes WHERE kind = 'phone' AND what LIKE 'Asked to reset the lost phone of %'), 'and written down');

-- Adding and removing people.
SELECT extensions.lives_ok('SELECT public.owner_add_admin('' OWNER3@example.invalid '', ''The GM'')', 'a super admin can add another by email');
SELECT extensions.throws_ok('SELECT public.owner_add_admin(''owner3@example.invalid'', ''The GM'')', '22023', 'This email is already on the list', 'once');
SELECT extensions.throws_ok('SELECT public.owner_add_admin(''nonsense'', ''X'')', '22023', 'Enter a full email address', 'with a real email');
SELECT extensions.throws_ok('SELECT public.owner_remove_admin((SELECT id FROM public.software_owners WHERE email = ''owner2@example.invalid''))', '22023', 'The last super admin cannot be removed', 'someone waiting to join does not count');
SELECT public.owner_add_admin('owner4@example.invalid', 'Unconfirmed');
SELECT pg_temp.act(4);
SELECT extensions.is(public.owner_me() ->> 'owner', 'false', 'an email nobody has confirmed cannot take a place');
SELECT pg_temp.act(3);
SELECT extensions.is(public.owner_me() ->> 'name', 'The GM', 'the person added joins');
SELECT extensions.lives_ok('SELECT public.owner_remove_admin((SELECT id FROM public.software_owners WHERE email = ''owner2@example.invalid''))', 'and can remove the first one');
SELECT pg_temp.act(2);
SELECT extensions.throws_ok('SELECT public.owner_companies()', '42501', NULL, 'who is shut out at once');
SELECT pg_temp.act(3);
SELECT extensions.is(jsonb_array_length(public.owner_admins() -> 'admins'), 2, 'the list shows who is left');
SELECT extensions.throws_ok('SELECT public.owner_remove_admin((SELECT id FROM public.software_owners WHERE user_id IS NOT NULL))', '22023', 'The last super admin cannot be removed', 'and never becomes empty');

SELECT * FROM extensions.finish();
ROLLBACK;
