
-- Pending invitations are created only through Supabase's invitation flow.
-- A normal self-signup must not consume or activate an invitation by matching email.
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

  IF NEW.invited_at IS NOT NULL THEN
    SELECT ci.id, ci.company_id, ci.role
      INTO v_invitation_id, v_company_id, v_invitation_role
    FROM public.company_invitations ci
    WHERE lower(ci.email) = lower(NEW.email)
      AND ci.status = 'pending'
      AND ci.expires_at > now()
    ORDER BY ci.created_at
    LIMIT 1
    FOR UPDATE;
  END IF;

  INSERT INTO public.profiles (id, display_name)
  VALUES (NEW.id, v_display_name)
  ON CONFLICT (id) DO UPDATE SET display_name = EXCLUDED.display_name;

  IF v_invitation_id IS NOT NULL THEN
    -- This identity came from a Supabase invitation. Keep its membership
    -- pending until the authenticated acceptance endpoint is called.
    INSERT INTO public.company_members (company_id, user_id, status, last_active_at)
    VALUES (v_company_id, NEW.id, 'Invited', NULL)
    ON CONFLICT (company_id, user_id)
    DO UPDATE SET status = 'Invited', last_active_at = NULL;

    DELETE FROM public.user_roles
    WHERE user_id = NEW.id AND company_id = v_company_id;

    INSERT INTO public.user_roles (user_id, company_id, role)
    VALUES (NEW.id, v_company_id, v_invitation_role);
  ELSE
    -- Ordinary self-signup retains the existing workspace/admin behavior.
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
