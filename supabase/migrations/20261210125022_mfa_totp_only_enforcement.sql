-- The initial TS-Flow rollout uses authenticator-app TOTP factors only.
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
    WHERE factor.user_id = v_user_id
      AND factor.factor_type = 'totp'
      AND factor.status = 'verified'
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
