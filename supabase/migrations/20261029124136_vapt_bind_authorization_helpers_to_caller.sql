
-- VAPT hardening: bind exposed role/membership helper RPCs to the caller.
-- Preserve service-role access for trusted backend operations.
CREATE OR REPLACE FUNCTION public.can_manage_company(_user_id uuid, _company_id uuid)
RETURNS boolean LANGUAGE sql STABLE SECURITY DEFINER SET search_path TO 'public'
AS $$
  SELECT
    ((_user_id = auth.uid()) OR (auth.uid() IS NULL AND (auth.jwt() ->> 'role') = 'service_role'))
    AND (
      public.is_super_admin(_user_id)
      OR (
        EXISTS (
          SELECT 1 FROM public.company_members
          WHERE user_id = _user_id AND company_id = _company_id AND status = 'Active'
        )
        AND public.has_role(_user_id, 'company_admin', _company_id)
      )
    );
$$;

CREATE OR REPLACE FUNCTION public.has_role(_user_id uuid, _role public.app_role, _company_id uuid DEFAULT NULL::uuid)
RETURNS boolean LANGUAGE sql STABLE SECURITY DEFINER SET search_path TO 'public'
AS $$
  SELECT
    ((_user_id = auth.uid()) OR (auth.uid() IS NULL AND (auth.jwt() ->> 'role') = 'service_role'))
    AND EXISTS (
      SELECT 1 FROM public.user_roles
      WHERE user_id = _user_id
        AND role = _role
        AND (_company_id IS NULL OR company_id = _company_id OR (role = 'super_admin' AND company_id IS NULL))
    );
$$;

CREATE OR REPLACE FUNCTION public.is_company_member(_user_id uuid, _company_id uuid)
RETURNS boolean LANGUAGE sql STABLE SECURITY DEFINER SET search_path TO 'public'
AS $$
  SELECT
    ((_user_id = auth.uid()) OR (auth.uid() IS NULL AND (auth.jwt() ->> 'role') = 'service_role'))
    AND (
      EXISTS (
        SELECT 1 FROM public.company_members
        WHERE user_id = _user_id AND company_id = _company_id AND status = 'Active'
      ) OR public.is_super_admin(_user_id)
    );
$$;

CREATE OR REPLACE FUNCTION public.is_super_admin(_user_id uuid)
RETURNS boolean LANGUAGE sql STABLE SECURITY DEFINER SET search_path TO 'public'
AS $$
  SELECT
    ((_user_id = auth.uid()) OR (auth.uid() IS NULL AND (auth.jwt() ->> 'role') = 'service_role'))
    AND EXISTS (
      SELECT 1 FROM public.user_roles
      WHERE user_id = _user_id AND role = 'super_admin' AND company_id IS NULL
    );
$$;

-- These are trigger/event-trigger functions, not client RPCs.
REVOKE ALL ON FUNCTION public.handle_new_user() FROM PUBLIC, anon, authenticated;
REVOKE ALL ON FUNCTION public.rls_auto_enable() FROM PUBLIC, anon, authenticated;
REVOKE ALL ON FUNCTION public.set_nrs_taxpayer_credentials_updated_at() FROM PUBLIC, anon, authenticated;
REVOKE ALL ON FUNCTION public.touch_updated_at() FROM PUBLIC, anon, authenticated;

-- No anonymous caller should query authorization helpers.
REVOKE ALL ON FUNCTION public.can_manage_company(uuid, uuid) FROM PUBLIC, anon;
REVOKE ALL ON FUNCTION public.has_role(uuid, public.app_role, uuid) FROM PUBLIC, anon;
REVOKE ALL ON FUNCTION public.is_company_member(uuid, uuid) FROM PUBLIC, anon;
REVOKE ALL ON FUNCTION public.is_super_admin(uuid) FROM PUBLIC, anon;
;
