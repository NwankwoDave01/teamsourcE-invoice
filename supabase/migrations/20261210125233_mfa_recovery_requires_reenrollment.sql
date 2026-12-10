-- Recovery creates a server-owned MFA requirement that persists even while the
-- organization is still in the optional/off phase.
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
      OR EXISTS (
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
