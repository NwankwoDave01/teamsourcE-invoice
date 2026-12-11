BEGIN;

SELECT extensions.plan(14);

-- A transaction-local identity/session pair lets the AAL2 path prove that a
-- valid session remains usable. The whole test rolls back these fixtures.
INSERT INTO auth.users (id, email, created_at, updated_at)
VALUES (
  '00000000-0000-0000-0000-000000000101',
  'mfa-pre-request-test@example.invalid',
  now(),
  now()
)
ON CONFLICT (id) DO NOTHING;

INSERT INTO auth.sessions (id, user_id, aal, not_after, created_at, updated_at)
VALUES (
  '00000000-0000-0000-0000-000000000102',
  '00000000-0000-0000-0000-000000000101',
  'aal2',
  now() + interval '1 hour',
  now(),
  now()
)
ON CONFLICT (id) DO UPDATE SET not_after = EXCLUDED.not_after, aal = EXCLUDED.aal;

UPDATE public.mfa_rollout_config SET phase = 'off' WHERE singleton;
SELECT set_config('request.jwt.claim.sub', '00000000-0000-0000-0000-000000000101', true);
SELECT set_config('request.jwt.claim.role', 'authenticated', true);
SELECT set_config('request.jwt.claims', '{"sub":"00000000-0000-0000-0000-000000000101","session_id":"00000000-0000-0000-0000-000000000102","role":"authenticated","aal":"aal1"}', true);
SELECT set_config('request.path', '/rpc/accounting_tax_summary', true);
SELECT extensions.lives_ok(
  $$ SELECT private.enforce_mfa_for_data_api() $$,
  'rollout off preserves AAL1 PostgREST RPC access'
);

UPDATE public.mfa_rollout_config SET phase = 'all' WHERE singleton;
SELECT extensions.throws_ok(
  $$ SELECT private.enforce_mfa_for_data_api() $$,
  'PT403',
  'Authenticator verification is required',
  'AAL1 is rejected before a protected direct RPC'
);

SELECT set_config('request.jwt.claims', '{"sub":"00000000-0000-0000-0000-000000000101","session_id":"00000000-0000-0000-0000-000000000102","role":"authenticated","aal":"aal2"}', true);
SELECT extensions.lives_ok(
  $$ SELECT private.enforce_mfa_for_data_api() $$,
  'AAL2 can call protected PostgREST RPCs'
);

SELECT set_config('request.jwt.claims', '{"sub":"00000000-0000-0000-0000-000000000101","session_id":"00000000-0000-0000-0000-000000000102","role":"authenticated","aal":"aal1"}', true);
SELECT set_config('request.path', '/rpc/current_mfa_access_state', true);
SELECT extensions.lives_ok(
  $$ SELECT private.enforce_mfa_for_data_api() $$,
  'MFA state remains readable at AAL1 to allow step-up'
);

SELECT set_config('request.jwt.claim.role', 'service_role', true);
SELECT set_config('request.jwt.claims', '{"sub":"00000000-0000-0000-0000-000000000101","session_id":"00000000-0000-0000-0000-000000000102","role":"service_role","aal":"aal1"}', true);
SELECT set_config('request.path', '/rpc/accounting_tax_summary', true);
SELECT extensions.lives_ok(
  $$ SELECT private.enforce_mfa_for_data_api() $$,
  'service role reaches PostgREST hook and remains governed by its server entry point'
);

UPDATE public.mfa_rollout_config SET phase = 'off' WHERE singleton;
INSERT INTO public.mfa_rollout_assignments (user_id, required_at, reason)
VALUES ('00000000-0000-0000-0000-000000000101', now(), 'mfa_recovery');
SELECT set_config('request.jwt.claim.role', 'authenticated', true);
SELECT set_config('request.jwt.claims', '{"sub":"00000000-0000-0000-0000-000000000101","session_id":"00000000-0000-0000-0000-000000000102","role":"authenticated","aal":"aal1"}', true);
SELECT set_config('request.path', '/rpc/accounting_tax_summary', true);
SELECT extensions.throws_ok(
  $$ SELECT private.enforce_mfa_for_data_api() $$,
  'PT403',
  'Authenticator verification is required',
  'recovery assignment requires re-enrollment even with rollout off'
);

DELETE FROM auth.sessions WHERE id = '00000000-0000-0000-0000-000000000102';
SELECT set_config('request.jwt.claims', '{"sub":"00000000-0000-0000-0000-000000000101","session_id":"00000000-0000-0000-0000-000000000102","role":"authenticated","aal":"aal2"}', true);
SELECT extensions.throws_ok(
  $$ SELECT private.enforce_mfa_for_data_api() $$,
  'PT403',
  'Authenticator verification is required',
  'a revoked session cannot reuse an unexpired AAL2 JWT'
);

DELETE FROM public.mfa_rollout_assignments WHERE user_id = '00000000-0000-0000-0000-000000000101';
UPDATE public.mfa_rollout_config SET phase = 'off' WHERE singleton;
SELECT extensions.throws_ok(
  $$ SELECT private.enforce_mfa_for_data_api() $$,
  'PT401',
  'Your session has ended. Sign in again.',
  'a revoked session remains blocked when rollout is off'
);

SELECT extensions.is(
  (SELECT count(*)::integer FROM pg_class c JOIN pg_namespace n ON n.oid = c.relnamespace
   WHERE n.nspname = 'public' AND c.relkind IN ('r', 'p') AND c.relrowsecurity
     AND (has_table_privilege('authenticated', c.oid, 'SELECT')
       OR has_table_privilege('authenticated', c.oid, 'INSERT')
       OR has_table_privilege('authenticated', c.oid, 'UPDATE')
       OR has_table_privilege('authenticated', c.oid, 'DELETE'))
     AND NOT EXISTS (SELECT 1 FROM pg_policies p WHERE p.schemaname = 'public'
       AND p.tablename = c.relname AND p.policyname = 'tsflow_mfa_aal2_gate')),
  0,
  'every authenticated public table with RLS is covered by the MFA policy'
);

SELECT extensions.is(
  (SELECT count(*)::integer FROM pg_policies WHERE schemaname = 'public' AND policyname = 'tsflow_mfa_aal2_gate'
   AND (qual NOT LIKE '%current_authenticated_session_is_active%' OR with_check NOT LIKE '%current_authenticated_session_is_active%')),
  0,
  'every MFA RLS gate denies revoked Auth sessions'
);

SELECT extensions.is(
  (SELECT count(*)::integer FROM pg_class c JOIN pg_namespace n ON n.oid = c.relnamespace
   WHERE n.nspname = 'public' AND c.relkind IN ('r', 'p') AND NOT c.relrowsecurity),
  0,
  'every public base table has row-level security enabled'
);

SELECT extensions.is(
  (SELECT count(*)::integer FROM pg_class c JOIN pg_namespace n ON n.oid = c.relnamespace
   WHERE n.nspname = 'public' AND c.relkind = 'v'
     AND has_table_privilege('authenticated', c.oid, 'SELECT')
     AND NOT coalesce(c.reloptions @> ARRAY['security_invoker=true'], false)),
  0,
  'authenticated public views use invoker permissions and underlying RLS'
);

SELECT extensions.ok(
  (SELECT count(*) = 0 FROM storage.buckets),
  'Storage currently has no buckets requiring an MFA policy'
);

SELECT extensions.ok(
  (SELECT coalesce(rolconfig::text, '') LIKE '%pgrst.db_pre_request=private.enforce_mfa_for_data_api%'
   FROM pg_roles WHERE rolname = 'authenticator'),
  'PostgREST invokes the MFA gate before authenticated Data API requests'
);

SELECT * FROM extensions.finish();
ROLLBACK;
