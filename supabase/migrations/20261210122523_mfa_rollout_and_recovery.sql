-- MFA rollout state is server owned. The default keeps mandatory enforcement off
-- until a reviewed rollout explicitly changes it; verified factors always require AAL2.
CREATE SCHEMA IF NOT EXISTS private;

CREATE TABLE IF NOT EXISTS public.mfa_rollout_config (
  singleton boolean PRIMARY KEY DEFAULT true CHECK (singleton),
  phase text NOT NULL DEFAULT 'off' CHECK (phase IN ('off', 'pilot', 'all')),
  updated_at timestamptz NOT NULL DEFAULT now(),
  updated_by uuid REFERENCES auth.users(id) ON DELETE SET NULL
);

CREATE OR REPLACE FUNCTION private.touch_mfa_rollout_config()
RETURNS trigger
LANGUAGE plpgsql
SET search_path = ''
AS $$
BEGIN
  NEW.updated_at := now();
  RETURN NEW;
END;
$$;

CREATE TRIGGER mfa_rollout_config_touch
  BEFORE UPDATE ON public.mfa_rollout_config
  FOR EACH ROW EXECUTE FUNCTION private.touch_mfa_rollout_config();

INSERT INTO public.mfa_rollout_config (singleton, phase)
VALUES (true, 'off')
ON CONFLICT (singleton) DO NOTHING;

CREATE TABLE IF NOT EXISTS public.mfa_rollout_assignments (
  user_id uuid PRIMARY KEY,
  required_at timestamptz NOT NULL DEFAULT now(),
  assigned_at timestamptz NOT NULL DEFAULT now(),
  assigned_by uuid REFERENCES auth.users(id) ON DELETE SET NULL,
  reason text NOT NULL DEFAULT 'pilot'
);

CREATE TABLE IF NOT EXISTS public.mfa_recovery_requests (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  target_user_id uuid NOT NULL REFERENCES auth.users(id) ON DELETE CASCADE,
  requested_by uuid NOT NULL REFERENCES auth.users(id),
  approved_by uuid REFERENCES auth.users(id),
  reason text NOT NULL CHECK (length(reason) BETWEEN 10 AND 500),
  status text NOT NULL DEFAULT 'pending'
    CHECK (status IN ('pending', 'approved', 'completed', 'expired', 'failed')),
  created_at timestamptz NOT NULL DEFAULT now(),
  expires_at timestamptz NOT NULL DEFAULT (now() + interval '30 minutes'),
  completed_at timestamptz,
  result_code text,
  CONSTRAINT mfa_recovery_requires_two_people
    CHECK (approved_by IS NULL OR approved_by <> requested_by)
);

CREATE UNIQUE INDEX IF NOT EXISTS mfa_recovery_one_open_request_per_user
  ON public.mfa_recovery_requests (target_user_id)
  WHERE status IN ('pending', 'approved');

ALTER TABLE public.mfa_rollout_config ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.mfa_rollout_assignments ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.mfa_recovery_requests ENABLE ROW LEVEL SECURITY;
REVOKE ALL ON public.mfa_rollout_config, public.mfa_rollout_assignments,
  public.mfa_recovery_requests FROM PUBLIC, anon, authenticated;
GRANT SELECT, INSERT, UPDATE, DELETE ON public.mfa_rollout_config,
  public.mfa_rollout_assignments, public.mfa_recovery_requests TO service_role;

CREATE OR REPLACE FUNCTION private.user_requires_mfa(p_user_id uuid)
RETURNS boolean
LANGUAGE sql
STABLE
SECURITY DEFINER
SET search_path = ''
AS $$
  SELECT p_user_id IS NOT NULL
    AND p_user_id = auth.uid()
    AND (
      EXISTS (
        SELECT 1 FROM public.mfa_rollout_assignments AS assignment
        WHERE assignment.user_id = p_user_id AND assignment.required_at <= now()
      )
      OR
      EXISTS (
        SELECT 1 FROM public.mfa_rollout_config AS config
        WHERE config.singleton AND config.phase = 'all'
      )
      OR EXISTS (
        SELECT 1 FROM public.mfa_rollout_config AS config
        JOIN auth.users AS account ON account.id = p_user_id
        WHERE config.singleton AND config.phase = 'pilot'
          AND account.created_at >= config.updated_at
      )
    );
$$;

REVOKE ALL ON FUNCTION private.user_requires_mfa(uuid) FROM PUBLIC, anon;
GRANT USAGE ON SCHEMA private TO authenticated;
GRANT EXECUTE ON FUNCTION private.user_requires_mfa(uuid) TO authenticated;

CREATE OR REPLACE FUNCTION private.user_mfa_needs_aal2(p_user_id uuid)
RETURNS boolean
LANGUAGE sql
STABLE
SECURITY DEFINER
SET search_path = ''
AS $$
  SELECT p_user_id IS NOT NULL
    AND p_user_id = auth.uid()
    AND (
      private.user_requires_mfa(p_user_id)
      OR EXISTS (
        SELECT 1 FROM auth.mfa_factors AS factor
        WHERE factor.user_id = p_user_id
          AND factor.factor_type = 'totp'
          AND factor.status = 'verified'
      )
    );
$$;

REVOKE ALL ON FUNCTION private.user_mfa_needs_aal2(uuid) FROM PUBLIC, anon;
GRANT EXECUTE ON FUNCTION private.user_mfa_needs_aal2(uuid) TO authenticated;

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
  v_aal text := COALESCE(auth.jwt() ->> 'aal', 'aal1');
BEGIN
  IF v_user_id IS NULL THEN
    RAISE EXCEPTION 'Authentication required' USING ERRCODE = '28000';
  END IF;

  SELECT EXISTS (
    SELECT 1 FROM auth.mfa_factors AS factor
    WHERE factor.user_id = v_user_id AND factor.factor_type = 'totp' AND factor.status = 'verified'
  ) INTO v_has_factor;

  v_enforced := private.user_requires_mfa(v_user_id);
  v_required := v_enforced OR v_has_factor;

  RETURN jsonb_build_object(
    'enforcement_required', v_enforced,
    'requires_mfa', v_required,
    'has_verified_totp', v_has_factor,
    'aal', v_aal,
    'aal2', v_aal = 'aal2'
  );
END;
$$;

REVOKE ALL ON FUNCTION public.current_mfa_access_state() FROM PUBLIC, anon;
GRANT EXECUTE ON FUNCTION public.current_mfa_access_state() TO authenticated;

-- A restrictive policy composes with each existing tenant/role policy. Rollout
-- tables are service-role-only already; applying the gate there is harmless.
DO $$
DECLARE
  table_name text;
BEGIN
  FOR table_name IN
    SELECT tablename
    FROM pg_tables
    WHERE schemaname = 'public'
      AND rowsecurity
      AND (
        has_table_privilege('authenticated', format('public.%I', tablename), 'SELECT')
        OR has_table_privilege('authenticated', format('public.%I', tablename), 'INSERT')
        OR has_table_privilege('authenticated', format('public.%I', tablename), 'UPDATE')
        OR has_table_privilege('authenticated', format('public.%I', tablename), 'DELETE')
      )
  LOOP
    EXECUTE format(
      'CREATE POLICY tsflow_mfa_aal2_gate ON public.%I AS RESTRICTIVE FOR ALL TO authenticated USING (NOT private.user_mfa_needs_aal2((select auth.uid())) OR (select auth.jwt() ->> ''aal'') = ''aal2'') WITH CHECK (NOT private.user_mfa_needs_aal2((select auth.uid())) OR (select auth.jwt() ->> ''aal'') = ''aal2'')',
      table_name
    );
  END LOOP;
END;
$$;

COMMENT ON TABLE public.mfa_rollout_config IS
  'Service-role-only MFA enforcement phase. Keep phase off until the relevant rollout is approved.';
COMMENT ON TABLE public.mfa_rollout_assignments IS
  'Service-role-only pilot assignments for phased MFA enforcement.';
COMMENT ON TABLE public.mfa_recovery_requests IS
  'Service-role-only, two-person administrative TOTP factor recovery audit trail.';
