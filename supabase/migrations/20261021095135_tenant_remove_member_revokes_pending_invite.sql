
CREATE OR REPLACE FUNCTION public.tenant_admin_remove_member(
  p_actor_id uuid,
  p_company_id uuid,
  p_target_user_id uuid
)
RETURNS jsonb
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = public
AS $function$
DECLARE
  v_target_role public.app_role;
  v_admin_count integer;
  v_target_email text;
  v_revoked_count integer := 0;
BEGIN
  IF NOT public.can_manage_company(p_actor_id, p_company_id) THEN
    RAISE EXCEPTION 'Forbidden: active company administrator permission required';
  END IF;
  IF public.is_super_admin(p_target_user_id) THEN
    RAISE EXCEPTION 'Super-admin membership cannot be removed through tenant management';
  END IF;
  IF p_actor_id = p_target_user_id THEN
    RAISE EXCEPTION 'You cannot remove your own company membership';
  END IF;

  SELECT email INTO v_target_email
  FROM auth.users
  WHERE id = p_target_user_id;

  PERFORM 1 FROM public.company_members
  WHERE company_id = p_company_id AND user_id = p_target_user_id
  FOR UPDATE;
  IF NOT FOUND THEN
    RAISE EXCEPTION 'Target is not a member of this company';
  END IF;

  SELECT role INTO v_target_role
  FROM public.user_roles
  WHERE company_id = p_company_id AND user_id = p_target_user_id
  ORDER BY CASE role WHEN 'company_admin' THEN 1 WHEN 'finance_officer' THEN 2 ELSE 3 END
  LIMIT 1;

  IF v_target_role = 'company_admin' THEN
    SELECT count(*) INTO v_admin_count
    FROM public.company_members cm
    JOIN public.user_roles ur ON ur.company_id = cm.company_id AND ur.user_id = cm.user_id
    WHERE cm.company_id = p_company_id AND cm.status = 'Active'
      AND ur.role = 'company_admin' AND cm.user_id <> p_target_user_id;
    IF v_admin_count = 0 THEN
      RAISE EXCEPTION 'Cannot remove the last active company administrator';
    END IF;
  END IF;

  UPDATE public.company_members SET status = 'Disabled'
  WHERE company_id = p_company_id AND user_id = p_target_user_id;

  DELETE FROM public.user_roles WHERE company_id = p_company_id AND user_id = p_target_user_id;

  -- Revocation and membership disablement share this transaction: an outstanding
  -- email invite cannot reactivate this membership after the administrator removes it.
  UPDATE public.company_invitations
  SET status = 'revoked'
  WHERE company_id = p_company_id
    AND status = 'pending'
    AND v_target_email IS NOT NULL
    AND lower(email) = lower(v_target_email);
  GET DIAGNOSTICS v_revoked_count = ROW_COUNT;

  RETURN jsonb_build_object(
    'ok', true,
    'company_id', p_company_id,
    'user_id', p_target_user_id,
    'revoked_invitations', v_revoked_count
  );
END;
$function$;

REVOKE ALL ON FUNCTION public.tenant_admin_remove_member(uuid, uuid, uuid) FROM PUBLIC, anon, authenticated;
GRANT EXECUTE ON FUNCTION public.tenant_admin_remove_member(uuid, uuid, uuid) TO service_role;
;
