
-- Tenant-safe company invitations and role management.
-- Invitations are internal-only; clients cannot read/write this table directly.
CREATE TABLE IF NOT EXISTS public.company_invitations (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  email text NOT NULL,
  company_id uuid NOT NULL REFERENCES public.companies(id) ON DELETE CASCADE,
  role public.app_role NOT NULL CHECK (role IN ('company_admin', 'finance_officer', 'staff_user')),
  invited_by uuid NOT NULL REFERENCES auth.users(id),
  status text NOT NULL DEFAULT 'pending' CHECK (status IN ('pending', 'accepted', 'revoked')),
  created_at timestamptz NOT NULL DEFAULT now(),
  expires_at timestamptz NOT NULL DEFAULT (now() + interval '7 days'),
  accepted_at timestamptz,
  accepted_user_id uuid REFERENCES auth.users(id),
  CONSTRAINT company_invitations_email_not_blank CHECK (length(trim(email)) > 3)
);

CREATE UNIQUE INDEX IF NOT EXISTS company_invitations_pending_email_company_uidx
  ON public.company_invitations (lower(email), company_id)
  WHERE status = 'pending';

ALTER TABLE public.company_invitations ENABLE ROW LEVEL SECURITY;
REVOKE ALL ON TABLE public.company_invitations FROM PUBLIC, anon, authenticated;
GRANT ALL ON TABLE public.company_invitations TO service_role;

-- Make company/invoice management require an active tenant membership in addition to a role.
-- Global super-admins are the intentional exception.
CREATE OR REPLACE FUNCTION public.can_manage_company(_user_id uuid, _company_id uuid)
RETURNS boolean
LANGUAGE sql
STABLE
SECURITY DEFINER
SET search_path = public
AS $function$
  SELECT public.is_super_admin(_user_id)
      OR (
        public.is_company_member(_user_id, _company_id)
        AND public.has_role(_user_id, 'company_admin', _company_id)
      )
$function$;

CREATE OR REPLACE FUNCTION public.can_manage_invoices(_user_id uuid, _company_id uuid)
RETURNS boolean
LANGUAGE sql
STABLE
SECURITY DEFINER
SET search_path = public
AS $function$
  SELECT public.is_super_admin(_user_id)
      OR (
        public.is_company_member(_user_id, _company_id)
        AND (
          public.has_role(_user_id, 'company_admin', _company_id)
          OR public.has_role(_user_id, 'finance_officer', _company_id)
        )
      )
$function$;

-- Atomic role assignment. Exposed only to the service role; the Edge Function
-- authenticates the caller and passes their verified auth user ID.
CREATE OR REPLACE FUNCTION public.tenant_admin_set_member_role(
  p_actor_id uuid,
  p_company_id uuid,
  p_target_user_id uuid,
  p_role text
)
RETURNS jsonb
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = public
AS $function$
DECLARE
  v_target_status public.member_status;
  v_existing_role public.app_role;
  v_new_role public.app_role;
  v_admin_count integer;
BEGIN
  IF p_role NOT IN ('company_admin', 'finance_officer', 'staff_user') THEN
    RAISE EXCEPTION 'Unsupported company role';
  END IF;
  v_new_role := p_role::public.app_role;

  IF NOT public.can_manage_company(p_actor_id, p_company_id) THEN
    RAISE EXCEPTION 'Forbidden: active company administrator permission required';
  END IF;

  IF public.is_super_admin(p_target_user_id) THEN
    RAISE EXCEPTION 'Super-admin assignments cannot be changed through tenant role management';
  END IF;

  SELECT status INTO v_target_status
  FROM public.company_members
  WHERE company_id = p_company_id AND user_id = p_target_user_id
  FOR UPDATE;

  IF NOT FOUND OR v_target_status <> 'Active' THEN
    RAISE EXCEPTION 'Target must be an active member of this company';
  END IF;

  SELECT role INTO v_existing_role
  FROM public.user_roles
  WHERE company_id = p_company_id AND user_id = p_target_user_id
  ORDER BY CASE role WHEN 'company_admin' THEN 1 WHEN 'finance_officer' THEN 2 ELSE 3 END
  LIMIT 1;

  IF v_existing_role = 'company_admin' AND v_new_role <> 'company_admin' THEN
    SELECT count(*) INTO v_admin_count
    FROM public.company_members cm
    JOIN public.user_roles ur
      ON ur.company_id = cm.company_id AND ur.user_id = cm.user_id
    WHERE cm.company_id = p_company_id
      AND cm.status = 'Active'
      AND ur.role = 'company_admin'
      AND cm.user_id <> p_target_user_id;
    IF v_admin_count = 0 THEN
      RAISE EXCEPTION 'Cannot remove the last active company administrator';
    END IF;
  END IF;

  DELETE FROM public.user_roles
  WHERE company_id = p_company_id AND user_id = p_target_user_id;

  INSERT INTO public.user_roles (user_id, company_id, role)
  VALUES (p_target_user_id, p_company_id, v_new_role);

  RETURN jsonb_build_object('ok', true, 'company_id', p_company_id, 'user_id', p_target_user_id, 'role', v_new_role);
END;
$function$;

REVOKE ALL ON FUNCTION public.tenant_admin_set_member_role(uuid, uuid, uuid, text) FROM PUBLIC, anon, authenticated;
GRANT EXECUTE ON FUNCTION public.tenant_admin_set_member_role(uuid, uuid, uuid, text) TO service_role;

-- On invited signup, attach the new Auth identity to the authorized pending
-- tenant invitation instead of creating an unrelated tenant-admin workspace.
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
    VALUES (v_company_id, NEW.id, 'Active', now())
    ON CONFLICT (company_id, user_id)
    DO UPDATE SET status = 'Active', last_active_at = now();

    DELETE FROM public.user_roles
    WHERE user_id = NEW.id AND company_id = v_company_id;

    INSERT INTO public.user_roles (user_id, company_id, role)
    VALUES (NEW.id, v_company_id, v_invitation_role);

    UPDATE public.company_invitations
    SET status = 'accepted', accepted_at = now(), accepted_user_id = NEW.id
    WHERE id = v_invitation_id;
  ELSE
    -- Preserve existing self-signup behavior: a new self-registrant owns a
    -- newly created workspace and is its first company administrator.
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
;
