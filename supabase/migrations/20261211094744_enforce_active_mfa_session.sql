BEGIN;

-- Factor deletion and administrative recovery revoke Auth sessions, but an
-- already-issued JWT can remain cryptographically valid until exp. Bind API
-- access and AAL claims to the still-active Auth session row.
CREATE OR REPLACE FUNCTION private.current_authenticated_session_is_active(p_user_id uuid)
RETURNS boolean
LANGUAGE plpgsql
STABLE
SECURITY DEFINER
SET search_path = ''
AS $$
DECLARE
  v_session_id text := auth.jwt() ->> 'session_id';
BEGIN
  IF p_user_id IS NULL OR p_user_id <> auth.uid()
    OR v_session_id IS NULL
    OR v_session_id !~ '^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$' THEN
    RETURN false;
  END IF;

  RETURN EXISTS (
    SELECT 1
    FROM auth.sessions AS session
    WHERE session.id = v_session_id::uuid
      AND session.user_id = p_user_id
      AND (session.not_after IS NULL OR session.not_after > now())
  );
END;
$$;

REVOKE ALL ON FUNCTION private.current_authenticated_session_is_active(uuid) FROM PUBLIC, anon;
GRANT EXECUTE ON FUNCTION private.current_authenticated_session_is_active(uuid) TO authenticated, service_role;

CREATE OR REPLACE FUNCTION public.current_mfa_access_state()
RETURNS jsonb
LANGUAGE plpgsql
STABLE
SECURITY DEFINER
SET search_path = ''
AS $$
DECLARE
  v_user_id uuid := auth.uid();
  v_has_factor boolean;
  v_required boolean;
  v_enforced boolean;
  v_session_active boolean;
  v_aal text := COALESCE(auth.jwt() ->> 'aal', 'aal1');
BEGIN
  IF v_user_id IS NULL THEN
    RAISE EXCEPTION 'Authentication required' USING ERRCODE = '28000';
  END IF;

  SELECT EXISTS (
    SELECT 1 FROM auth.mfa_factors AS factor
    WHERE factor.user_id = v_user_id
      AND factor.factor_type = 'totp'
      AND factor.status = 'verified'
  ) INTO v_has_factor;

  v_enforced := private.user_requires_mfa(v_user_id);
  v_required := v_enforced OR v_has_factor;
  v_session_active := private.current_authenticated_session_is_active(v_user_id);

  RETURN jsonb_build_object(
    'enforcement_required', v_enforced,
    'requires_mfa', v_required,
    'has_verified_totp', v_has_factor,
    'aal', v_aal,
    'aal2', v_aal = 'aal2',
    'session_active', v_session_active
  );
END;
$$;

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
  v_user_id uuid := auth.uid();
BEGIN
  -- This RPC exposes only the authenticated caller's MFA state and must stay
  -- readable at AAL1 so the client can initiate a step-up or reauthentication.
  IF v_role = 'authenticated'
    AND v_path ~ '^/rpc/current_mfa_access_state/?$' THEN
    RETURN;
  END IF;

  -- Service-role calls are controlled by their privileged Vercel/Edge entry
  -- point. Anonymous requests remain governed by explicit grants.
  IF v_role IS DISTINCT FROM 'authenticated' THEN
    RETURN;
  END IF;

  IF NOT private.current_authenticated_session_is_active(auth.uid()) THEN
    RAISE SQLSTATE 'PT401'
      USING MESSAGE = 'Your session has ended. Sign in again.',
            DETAIL = 'session_revoked';
  END IF;

  IF private.user_mfa_needs_aal2(v_user_id)
    AND v_aal <> 'aal2' THEN
    RAISE SQLSTATE 'PT403'
      USING MESSAGE = 'Authenticator verification is required',
            DETAIL = 'mfa_required';
  END IF;
END;
$$;

DO $$
DECLARE
  v_table_name text;
  v_policy record;
BEGIN
  FOR v_policy IN
    SELECT DISTINCT tablename
    FROM pg_policies
    WHERE schemaname = 'public'
      AND policyname = 'tsflow_mfa_aal2_gate'
  LOOP
    v_table_name := v_policy.tablename;
    EXECUTE format(
      'ALTER POLICY tsflow_mfa_aal2_gate ON public.%I USING (private.current_authenticated_session_is_active((select auth.uid())) AND (NOT private.user_mfa_needs_aal2((select auth.uid())) OR (select auth.jwt() ->> ''aal'') = ''aal2'')) WITH CHECK (private.current_authenticated_session_is_active((select auth.uid())) AND (NOT private.user_mfa_needs_aal2((select auth.uid())) OR (select auth.jwt() ->> ''aal'') = ''aal2''))',
      v_table_name
    );
  END LOOP;
END;
$$;

COMMENT ON FUNCTION private.current_authenticated_session_is_active(uuid) IS
  'Checks the JWT session_id against an active auth.sessions row for the current caller; revoked JWTs cannot access protected data until reauthentication.';

COMMENT ON FUNCTION public.current_mfa_access_state() IS
  'Returns rollout, factor, and JWT AAL2 claims plus whether the current Auth session remains active.';

NOTIFY pgrst, 'reload config';

COMMIT;
