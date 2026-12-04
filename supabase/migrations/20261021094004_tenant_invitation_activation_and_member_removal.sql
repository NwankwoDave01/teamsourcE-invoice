
-- Invitation lifecycle and safe member removal.
CREATE OR REPLACE FUNCTION public.handle_new_user()
RETURNS trigger
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = public
AS $function$
DECLARE
  v_company_id uuid;
  v_company_name text;
  v_tin text;
  v_display_name text;
  v_invitation_id uuid;
  v_invitation_role public.app_role;
  v_is_auth_invite boolean := NEW.invited_at IS NOT NULL;
BEGIN
  v_display_name := COALESCE(NULLIF(NEW.raw_user_meta_data->>'display_name', ''), split_part(NEW.email, '@', 1));

  SELECT ci.id, ci.company_id, ci.role
    INTO v_invitation_id, v_company_id, v_invitation_role
  FROM public.company_invitations ci
  WHERE lower(ci.email) = lower(NEW.email)
    AND ci.status = 'pending'
    AND ci.expires_at > now()
  ORDER BY ci.created_at
  LIMIT 1
  FOR UPDATE;

  INSERT INTO public.profiles (id, display_name)
  VALUES (NEW.id, v_display_name)
  ON CONFLICT (id) DO UPDATE SET display_name = EXCLUDED.display_name;

  IF v_invitation_id IS NOT NULL THEN
    INSERT INTO public.company_members (company_id, user_id, status, last_active_at)
    VALUES (v_company_id, NEW.id, CASE WHEN v_is_auth_invite THEN 'Invited'::public.member_status ELSE 'Active'::public.member_status END, NULL)
    ON CONFLICT (company_id, user_id)
    DO UPDATE SET status = CASE WHEN v_is_auth_invite THEN 'Invited'::public.member_status ELSE 'Active'::public.member_status END;

    DELETE FROM public.user_roles
    WHERE user_id = NEW.id AND company_id = v_company_id;

    INSERT INTO public.user_roles (user_id, company_id, role)
    VALUES (NEW.id, v_company_id, v_invitation_role);

    IF NOT v_is_auth_invite THEN
      UPDATE public.company_invitations
      SET status = 'accepted', accepted_at = now(), accepted_user_id = NEW.id
      WHERE id = v_invitation_id;
    END IF;
  ELSE
    v_company_name := COALESCE(NULLIF(NEW.raw_user_meta_data->>'company_name', ''), v_display_name || '''s Company');
    v_tin := COALESCE(NULLIF(NEW.raw_user_meta_data->>'tin', ''), 'NG-PENDING');

    INSERT INTO public.companies (name, tin, industry, plan, status, created_by)
    VALUES (v_company_name, v_tin, COALESCE(NEW.raw_user_meta_data->>'industry', 'Other'), 'Starter', 'Trial', NEW.id)
    RETURNING id INTO v_company_id;

    INSERT INTO public.company_members (company_id, user_id, status, last_active_at)
    VALUES (v_company_id, NEW.id, 'Active', now());

    INSERT INTO public.user_roles (user_id, company_id, role)
    VALUES (NEW.id, v_company_id, 'company_admin');
  END IF;

  RETURN NEW;
END;
$function$;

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

  RETURN jsonb_build_object('ok', true, 'company_id', p_company_id, 'user_id', p_target_user_id);
END;
$function$;

REVOKE ALL ON FUNCTION public.tenant_admin_remove_member(uuid, uuid, uuid) FROM PUBLIC, anon, authenticated;
GRANT EXECUTE ON FUNCTION public.tenant_admin_remove_member(uuid, uuid, uuid) TO service_role;
;
