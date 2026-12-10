-- RLS policies do not protect SECURITY DEFINER RPC bodies. Enforce the
-- server-owned MFA requirement before every authenticated PostgREST request,
-- including directly called RPCs. Supabase Auth and Edge Functions are separate
-- APIs and retain their own authentication/MFA checks.
CREATE OR REPLACE FUNCTION private.enforce_mfa_for_data_api()
RETURNS void
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = ''
AS $$
DECLARE
  v_role text := COALESCE(
    auth.jwt() ->> 'role',
    current_setting('request.jwt.claim.role', true)
  );
  v_path text := current_setting('request.path', true);
  v_aal text := COALESCE(auth.jwt() ->> 'aal', 'aal1');
BEGIN
  -- This RPC exposes only the authenticated caller's own MFA state. It must
  -- remain available at AAL1 so a session can discover it needs step-up.
  IF v_role = 'authenticated'
    AND v_path ~ '^/rpc/current_mfa_access_state/?$' THEN
    RETURN;
  END IF;

  -- Service-role calls are controlled by the privileged Vercel/Edge entry
  -- point. Anonymous requests continue to be governed by explicit grants.
  IF v_role IS DISTINCT FROM 'authenticated' THEN
    RETURN;
  END IF;

  IF private.user_mfa_needs_aal2(auth.uid()) AND v_aal <> 'aal2' THEN
    RAISE SQLSTATE 'PT403'
      USING MESSAGE = 'Authenticator verification is required',
            DETAIL = 'mfa_required';
  END IF;
END;
$$;

REVOKE ALL ON FUNCTION private.enforce_mfa_for_data_api() FROM PUBLIC;
GRANT USAGE ON SCHEMA private TO authenticator, anon, authenticated, service_role;
GRANT EXECUTE ON FUNCTION private.enforce_mfa_for_data_api() TO authenticator, anon, authenticated, service_role;

-- PostgREST invokes this hook after JWT transaction settings are installed and
-- before any table, view, or RPC request. Do not overwrite an existing hook;
-- this project had no authenticator or database-level pre-request setting at
-- audit time.
ALTER ROLE authenticator SET pgrst.db_pre_request = 'private.enforce_mfa_for_data_api';
NOTIFY pgrst, 'reload config';

COMMENT ON FUNCTION private.enforce_mfa_for_data_api() IS
  'PostgREST AAL2 guard for authenticated requests when TS-Flow MFA is required; current_mfa_access_state remains available at AAL1.';
