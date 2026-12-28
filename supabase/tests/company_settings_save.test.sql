BEGIN;

SELECT extensions.plan(11);

-- Everything below rolls back.
UPDATE public.mfa_rollout_config SET phase = 'off' WHERE singleton;
INSERT INTO auth.users (id, email, raw_user_meta_data, created_at, updated_at)
SELECT id::uuid, mail, jsonb_build_object('tsflow_signup_intent', 'business_registration', 'business_name', mail, 'admin_full_name', mail), now(), now()
FROM (VALUES ('00000000-0000-0000-0000-000000000401', 'settings-admin@example.invalid'),
             ('00000000-0000-0000-0000-000000000402', 'settings-staff@example.invalid')) AS u (id, mail);
INSERT INTO auth.sessions (id, user_id, aal, not_after, created_at, updated_at) VALUES
  ('00000000-0000-0000-0000-000000000501', '00000000-0000-0000-0000-000000000401', 'aal1', now() + interval '1 hour', now(), now()),
  ('00000000-0000-0000-0000-000000000502', '00000000-0000-0000-0000-000000000402', 'aal1', now() + interval '1 hour', now(), now());
INSERT INTO public.companies (id, name) VALUES
  ('00000000-0000-0000-0000-0000000004c1', 'Settings A'), ('00000000-0000-0000-0000-0000000004c2', 'Settings B');
INSERT INTO public.company_members (company_id, user_id, status) VALUES
  ('00000000-0000-0000-0000-0000000004c1', '00000000-0000-0000-0000-000000000401', 'Active'),
  ('00000000-0000-0000-0000-0000000004c1', '00000000-0000-0000-0000-000000000402', 'Active');
INSERT INTO public.user_roles (user_id, company_id, role) VALUES
  ('00000000-0000-0000-0000-000000000401', '00000000-0000-0000-0000-0000000004c1', 'company_admin'),
  ('00000000-0000-0000-0000-000000000402', '00000000-0000-0000-0000-0000000004c1', 'staff_user');

CREATE FUNCTION pg_temp.rename(_company text, _name text) RETURNS bigint LANGUAGE sql AS $$
  WITH changed AS (UPDATE public.companies SET name = _name WHERE id = _company::uuid RETURNING 1) SELECT count(*) FROM changed;
$$;

SELECT set_config('request.jwt.claim.role', 'authenticated', true), set_config('request.jwt.claim.sub', '00000000-0000-0000-0000-000000000401', true),
  set_config('request.jwt.claims', '{"role":"authenticated","sub":"00000000-0000-0000-0000-000000000401","aal":"aal1","session_id":"00000000-0000-0000-0000-000000000501"}', true);
SET LOCAL ROLE authenticated;

SELECT extensions.is(pg_temp.rename('00000000-0000-0000-0000-0000000004c1', 'Settings A2'), 1::bigint, 'an admin can save their company');
SELECT extensions.lives_ok($$UPDATE public.companies SET legal_name='L', tin='1', rc_number='R', vat_number='V', industry='I', industry_code='1', email='a@example.invalid', phone='+2348000000000',
  address_line1='1', address_line2='2', city='Ikeja', state='Lagos', lga='Ikeja', postcode='1', country_code='NG', nrs_business_id='b', nrs_service_id='ABCDEFGH', nrs_environment='sandbox',
  nrs_sandbox_base_url='https://sandbox.einvoice.nrs.gov.ng', nrs_production_base_url='https://einvoice.nrs.gov.ng' WHERE id='00000000-0000-0000-0000-0000000004c1'$$,
  'every field on the Settings page can be saved');
SELECT extensions.is(pg_temp.rename('00000000-0000-0000-0000-0000000004c2', 'Taken'), 0::bigint, 'an admin cannot change another company');
SELECT extensions.throws_ok($$UPDATE public.companies SET plan = plan$$, '42501', NULL, 'an admin cannot change the plan');
SELECT extensions.throws_ok($$UPDATE public.companies SET status = status$$, '42501', NULL, 'an admin cannot change the status');
SELECT extensions.throws_ok($$INSERT INTO public.company_members (company_id, user_id, status) VALUES ('00000000-0000-0000-0000-0000000004c1', '00000000-0000-0000-0000-000000000402', 'Active')$$,
  '42501', NULL, 'members cannot be added directly');
SELECT extensions.throws_ok($$UPDATE public.user_roles SET role = 'company_admin'$$, '42501', NULL, 'roles cannot be changed directly');
SELECT extensions.throws_ok($$DELETE FROM public.user_roles$$, '42501', NULL, 'roles cannot be removed directly');
SELECT extensions.is((SELECT count(*) FROM public.company_members WHERE company_id = '00000000-0000-0000-0000-0000000004c1'), 2::bigint, 'the team can still be read');

SELECT set_config('request.jwt.claim.sub', '00000000-0000-0000-0000-000000000402', true),
  set_config('request.jwt.claims', '{"role":"authenticated","sub":"00000000-0000-0000-0000-000000000402","aal":"aal1","session_id":"00000000-0000-0000-0000-000000000502"}', true);
SELECT extensions.is(pg_temp.rename('00000000-0000-0000-0000-0000000004c1', 'Staff'), 0::bigint, 'staff cannot change the company');

RESET ROLE;
SELECT extensions.is((SELECT name FROM public.companies WHERE id = '00000000-0000-0000-0000-0000000004c1'), 'Settings A2', 'only the admin''s change was saved');

SELECT * FROM extensions.finish();
ROLLBACK;
