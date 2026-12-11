BEGIN;

-- Enforce TOTP MFA for current active human-role accounts only.
-- Customer company_admin, finance_officer, and staff_user roles must have an
-- active matching company membership. Global super_admin accounts are
-- included only when company_id is NULL. Disabled memberships and unassigned
-- auth users created before this rollout are intentionally excluded.
INSERT INTO public.mfa_rollout_assignments
  (user_id, required_at, assigned_at, assigned_by, reason)
SELECT DISTINCT
  r.user_id,
  now(),
  now(),
  NULL::uuid,
  'mandatory_human_role'
FROM public.user_roles AS r
WHERE
  (r.role::text = 'super_admin' AND r.company_id IS NULL)
  OR (
    r.role::text IN ('company_admin', 'finance_officer', 'staff_user')
    AND EXISTS (
      SELECT 1
      FROM public.company_members AS m
      WHERE m.user_id = r.user_id
        AND m.company_id = r.company_id
        AND lower(m.status::text) = 'active'
    )
  )
ON CONFLICT (user_id) DO NOTHING;

-- Require MFA for accounts created from this point onward. Existing eligible
-- accounts are handled by the explicit assignments above. Recovery remains
-- disabled independently and must not be enabled by this migration.
UPDATE public.mfa_rollout_config
SET phase = 'pilot', updated_by = NULL::uuid
WHERE singleton = true AND phase = 'off';

COMMIT;

-- Post-deployment verification (run separately):
-- SELECT phase FROM public.mfa_rollout_config WHERE singleton;
-- SELECT count(*) FROM public.mfa_rollout_assignments
--   WHERE reason = 'mandatory_human_role';
