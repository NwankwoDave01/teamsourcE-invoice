BEGIN;

-- CRM permissions are independent of company roles and never grant access to
-- accounting, invoicing, HR, or other application modules.
CREATE TABLE public.crm_profile_permissions (
  profile TEXT NOT NULL CHECK (profile IN ('crm_admin','sales_manager','sales_rep','sales_support','crm_viewer')),
  module_key TEXT NOT NULL CHECK (module_key IN ('crm','leads','contacts','activities','deals','pipelines','settings','custom_modules')),
  permission_key TEXT NOT NULL CHECK (permission_key ~ '^crm(\.[a-z_]+)+$'),
  scope TEXT NOT NULL CHECK (scope IN ('own','team','company')),
  PRIMARY KEY (profile, module_key, permission_key, scope)
);

INSERT INTO public.crm_profile_permissions (profile, module_key, permission_key, scope) VALUES
 ('crm_admin','crm','crm.access','company'),('crm_admin','settings','crm.settings.manage','company'),
  ('crm_admin','settings','crm.profiles.manage','company'),('crm_admin','pipelines','crm.pipelines.manage','company'),('crm_admin','custom_modules','crm.customize','company'),
 ('crm_admin','leads','crm.leads.read','company'),('crm_admin','leads','crm.leads.write','company'),('crm_admin','leads','crm.leads.assign','company'),
 ('crm_admin','contacts','crm.contacts.read','company'),('crm_admin','contacts','crm.contacts.write','company'),('crm_admin','contacts','crm.contacts.assign','company'),
 ('crm_admin','activities','crm.activities.read','company'),('crm_admin','activities','crm.activities.write','company'),
 ('crm_admin','deals','crm.deals.read','company'),('crm_admin','deals','crm.deals.write','company'),('crm_admin','deals','crm.deals.assign','company'),
 ('crm_admin','custom_modules','crm.custom_records.read','company'),('crm_admin','custom_modules','crm.custom_records.write','company'),
 ('sales_manager','crm','crm.access','team'),('sales_manager','leads','crm.leads.read','team'),('sales_manager','leads','crm.leads.write','team'),('sales_manager','leads','crm.leads.assign','team'),
 ('sales_manager','contacts','crm.contacts.read','team'),('sales_manager','contacts','crm.contacts.write','team'),('sales_manager','contacts','crm.contacts.assign','team'),('sales_manager','activities','crm.activities.read','team'),('sales_manager','activities','crm.activities.write','team'),
 ('sales_manager','deals','crm.deals.read','team'),('sales_manager','deals','crm.deals.write','team'),('sales_manager','deals','crm.deals.assign','team'),('sales_manager','custom_modules','crm.custom_records.read','team'),('sales_manager','custom_modules','crm.custom_records.write','team'),
 ('sales_rep','crm','crm.access','own'),('sales_rep','leads','crm.leads.read','own'),('sales_rep','leads','crm.leads.write','own'),('sales_rep','contacts','crm.contacts.read','own'),('sales_rep','contacts','crm.contacts.write','own'),
 ('sales_rep','activities','crm.activities.read','own'),('sales_rep','activities','crm.activities.write','own'),('sales_rep','deals','crm.deals.read','own'),('sales_rep','deals','crm.deals.write','own'),('sales_rep','custom_modules','crm.custom_records.read','own'),('sales_rep','custom_modules','crm.custom_records.write','own'),
 ('sales_support','crm','crm.access','own'),('sales_support','contacts','crm.contacts.read','own'),('sales_support','contacts','crm.contacts.write','own'),('sales_support','activities','crm.activities.read','own'),('sales_support','activities','crm.activities.write','own'),
 ('crm_viewer','crm','crm.access','company'),('crm_viewer','leads','crm.leads.read','company'),('crm_viewer','contacts','crm.contacts.read','company'),('crm_viewer','activities','crm.activities.read','company'),('crm_viewer','deals','crm.deals.read','company'),('crm_viewer','custom_modules','crm.custom_records.read','company');

CREATE TABLE public.crm_profile_assignments (
  id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  company_id UUID NOT NULL REFERENCES public.companies(id) ON DELETE CASCADE,
  user_id UUID NOT NULL REFERENCES auth.users(id) ON DELETE CASCADE,
  profile TEXT NOT NULL CHECK (profile IN ('crm_admin','sales_manager','sales_rep','sales_support','crm_viewer')),
  module_key TEXT NOT NULL DEFAULT 'crm' CHECK (module_key IN ('crm','leads','contacts','activities','deals','pipelines','settings','custom_modules')),
  scope TEXT NOT NULL CHECK (scope IN ('own','team','company')),
  assigned_by UUID NOT NULL DEFAULT auth.uid() REFERENCES auth.users(id),
  created_at TIMESTAMPTZ NOT NULL DEFAULT now(),
  UNIQUE (company_id,user_id,profile,module_key),
  FOREIGN KEY (company_id,user_id) REFERENCES public.company_members(company_id,user_id) ON DELETE CASCADE
);
CREATE INDEX crm_profile_assignments_user_idx ON public.crm_profile_assignments(company_id,user_id);

CREATE TABLE public.crm_teams (
  id UUID PRIMARY KEY DEFAULT gen_random_uuid(), company_id UUID NOT NULL REFERENCES public.companies(id) ON DELETE CASCADE,
  name TEXT NOT NULL CHECK (char_length(btrim(name)) BETWEEN 1 AND 100), created_at TIMESTAMPTZ NOT NULL DEFAULT now(),
  UNIQUE(company_id,id), UNIQUE(company_id,name)
);
CREATE TABLE public.crm_team_members (
  company_id UUID NOT NULL, team_id UUID NOT NULL, user_id UUID NOT NULL,
  PRIMARY KEY(company_id,team_id,user_id),
  FOREIGN KEY(company_id,team_id) REFERENCES public.crm_teams(company_id,id) ON DELETE CASCADE,
  FOREIGN KEY(company_id,user_id) REFERENCES public.company_members(company_id,user_id) ON DELETE CASCADE
);
CREATE OR REPLACE FUNCTION public.crm_validate_team_member()
RETURNS TRIGGER LANGUAGE plpgsql SET search_path = ''
AS $$ BEGIN IF NOT EXISTS(SELECT 1 FROM public.company_members m WHERE m.company_id=NEW.company_id AND m.user_id=NEW.user_id AND m.status='Active') THEN RAISE EXCEPTION 'CRM team members must have active company membership'; END IF; RETURN NEW; END $$;
CREATE TRIGGER crm_team_member_validate BEFORE INSERT OR UPDATE ON public.crm_team_members FOR EACH ROW EXECUTE FUNCTION public.crm_validate_team_member();

CREATE OR REPLACE FUNCTION public.crm_has_permission(_company_id UUID, _permission TEXT, _record_user_id UUID DEFAULT NULL)
RETURNS BOOLEAN LANGUAGE SQL STABLE SECURITY DEFINER SET search_path = ''
AS $$
 SELECT auth.uid() IS NOT NULL AND EXISTS (
   SELECT 1 FROM public.company_members m WHERE m.company_id=_company_id AND m.user_id=auth.uid() AND m.status='Active'
 ) AND (
   public.crm_is_company_admin(_company_id)
   OR EXISTS (
     SELECT 1 FROM public.company_members m JOIN public.user_roles r ON r.user_id=m.user_id AND r.company_id=m.company_id
     WHERE m.company_id=_company_id AND m.user_id=auth.uid() AND m.status='Active'
       AND r.role='finance_officer'::public.app_role AND _permission IN ('crm.leads.read','crm.contacts.read','crm.activities.read','crm.deals.read')
   )
   OR EXISTS (
     SELECT 1 FROM public.crm_profile_assignments a JOIN public.crm_profile_permissions p
       ON p.profile=a.profile AND p.module_key=a.module_key AND p.permission_key=_permission AND p.scope=a.scope
     WHERE a.company_id=_company_id AND a.user_id=auth.uid() AND (
       a.scope='company' OR (_record_user_id IS NOT NULL AND _record_user_id=auth.uid()) OR
       (a.scope='team' AND _record_user_id IS NOT NULL AND EXISTS (
         SELECT 1 FROM public.crm_team_members mine JOIN public.crm_team_members theirs
           ON theirs.company_id=mine.company_id AND theirs.team_id=mine.team_id
         WHERE mine.company_id=_company_id AND mine.user_id=auth.uid() AND theirs.user_id=_record_user_id
       ))
     )
   )
 )
$$;

CREATE OR REPLACE FUNCTION public.crm_assign_profile(_company_id UUID, _user_id UUID, _profile TEXT, _scope TEXT, _module_key TEXT DEFAULT 'crm')
RETURNS UUID LANGUAGE plpgsql SECURITY DEFINER SET search_path = ''
AS $$
DECLARE v_actor UUID := auth.uid(); v_id UUID; v_admin BOOLEAN;
BEGIN
 IF v_actor IS NULL OR NOT private.current_authenticated_session_is_active(v_actor) OR (private.user_mfa_needs_aal2(v_actor) AND COALESCE(auth.jwt()->>'aal','')<>'aal2') THEN RAISE EXCEPTION 'An active MFA-verified session is required' USING ERRCODE='42501'; END IF;
 IF _profile NOT IN ('crm_admin','sales_manager','sales_rep','sales_support','crm_viewer') OR _scope NOT IN ('own','team','company') OR _module_key NOT IN ('crm','leads','contacts','activities','deals','pipelines','settings','custom_modules') THEN RAISE EXCEPTION 'Invalid CRM profile assignment'; END IF;
 SELECT public.crm_is_company_admin(_company_id) INTO v_admin;
 IF NOT v_admin AND NOT public.crm_has_permission(_company_id,'crm.profiles.manage',NULL) THEN RAISE EXCEPTION 'CRM profile administration is not permitted'; END IF;
 IF _user_id=v_actor THEN RAISE EXCEPTION 'Self-assignment and self-revocation are not permitted'; END IF;
 IF NOT EXISTS (SELECT 1 FROM public.company_members WHERE company_id=_company_id AND user_id=_user_id AND status='Active') THEN RAISE EXCEPTION 'Target must be an active member of this company'; END IF;
 IF NOT v_admin AND (_profile='crm_admin' OR _scope='company') THEN RAISE EXCEPTION 'CRM administrators cannot delegate company-wide or administrator access'; END IF;
 IF NOT EXISTS (SELECT 1 FROM public.crm_profile_permissions WHERE profile=_profile AND module_key=_module_key AND scope=_scope) THEN RAISE EXCEPTION 'Profile does not support this module and scope'; END IF;
 INSERT INTO public.crm_profile_assignments(company_id,user_id,profile,module_key,scope,assigned_by)
 VALUES(_company_id,_user_id,_profile,_module_key,_scope,v_actor)
 ON CONFLICT(company_id,user_id,profile,module_key) DO UPDATE SET scope=excluded.scope,assigned_by=v_actor
 RETURNING id INTO v_id; RETURN v_id;
END $$;

CREATE OR REPLACE FUNCTION public.crm_revoke_profile(_company_id UUID, _user_id UUID, _profile TEXT, _module_key TEXT DEFAULT 'crm')
RETURNS BOOLEAN LANGUAGE plpgsql SECURITY DEFINER SET search_path = ''
AS $$
BEGIN
 IF auth.uid() IS NULL OR NOT private.current_authenticated_session_is_active(auth.uid()) OR (private.user_mfa_needs_aal2(auth.uid()) AND COALESCE(auth.jwt()->>'aal','')<>'aal2') THEN RAISE EXCEPTION 'An active MFA-verified session is required' USING ERRCODE='42501'; END IF;
 IF _user_id=auth.uid() THEN RAISE EXCEPTION 'Self-assignment and self-revocation are not permitted'; END IF;
 IF NOT public.crm_is_company_admin(_company_id) AND NOT public.crm_has_permission(_company_id,'crm.profiles.manage',NULL) THEN RAISE EXCEPTION 'CRM profile administration is not permitted'; END IF;
 IF NOT public.crm_is_company_admin(_company_id) AND _profile='crm_admin' THEN RAISE EXCEPTION 'CRM administrators cannot revoke administrator access'; END IF;
 DELETE FROM public.crm_profile_assignments WHERE company_id=_company_id AND user_id=_user_id AND profile=_profile AND module_key=_module_key;
 RETURN FOUND;
END $$;

CREATE OR REPLACE FUNCTION public.crm_list_members()
RETURNS TABLE(user_id UUID, display_name TEXT, company_role TEXT, crm_profiles TEXT[])
LANGUAGE SQL STABLE SECURITY DEFINER SET search_path = ''
AS $$
 SELECT m.user_id, p.display_name, r.role::text,
   COALESCE(array_agg(DISTINCT a.profile) FILTER (WHERE a.profile IS NOT NULL), ARRAY[]::TEXT[])
 FROM public.company_members m
 LEFT JOIN public.profiles p ON p.id=m.user_id
 LEFT JOIN public.user_roles r ON r.company_id=m.company_id AND r.user_id=m.user_id
 LEFT JOIN public.crm_profile_assignments a ON a.company_id=m.company_id AND a.user_id=m.user_id
 WHERE m.company_id=(SELECT active.company_id FROM public.company_members active WHERE active.user_id=auth.uid() AND active.status='Active' ORDER BY active.created_at DESC LIMIT 1) AND m.status='Active'
   AND private.current_authenticated_session_is_active(auth.uid())
   AND (NOT private.user_mfa_needs_aal2(auth.uid()) OR auth.jwt()->>'aal'='aal2')
   AND (public.crm_is_company_admin(m.company_id) OR public.crm_has_permission(m.company_id,'crm.profiles.manage',NULL))
 GROUP BY m.user_id,p.display_name,r.role
$$;

CREATE OR REPLACE FUNCTION public.crm_assign_profile_bundle(_company_id UUID, _user_id UUID, _profile TEXT)
RETURNS INTEGER LANGUAGE plpgsql SECURITY DEFINER SET search_path = ''
AS $$
DECLARE v_actor UUID:=auth.uid(); v_admin BOOLEAN; v_count INTEGER;
BEGIN
 IF v_actor IS NULL OR NOT private.current_authenticated_session_is_active(v_actor) OR (private.user_mfa_needs_aal2(v_actor) AND COALESCE(auth.jwt()->>'aal','')<>'aal2') THEN RAISE EXCEPTION 'An active MFA-verified session is required' USING ERRCODE='42501'; END IF;
 IF _profile NOT IN ('crm_admin','sales_manager','sales_rep','sales_support','crm_viewer') THEN RAISE EXCEPTION 'Invalid CRM profile assignment'; END IF;
 v_admin:=public.crm_is_company_admin(_company_id);
 IF NOT v_admin AND NOT public.crm_has_permission(_company_id,'crm.profiles.manage',NULL) THEN RAISE EXCEPTION 'CRM profile administration is not permitted'; END IF;
 IF _user_id=v_actor THEN RAISE EXCEPTION 'Self-assignment and self-revocation are not permitted'; END IF;
 IF _profile='crm_admin' AND NOT v_admin THEN RAISE EXCEPTION 'Only a company administrator can assign CRM administrators'; END IF;
 IF NOT EXISTS (SELECT 1 FROM public.company_members WHERE company_id=_company_id AND user_id=_user_id AND status='Active') THEN RAISE EXCEPTION 'Target must be an active member of this company'; END IF;
 INSERT INTO public.crm_profile_assignments(company_id,user_id,profile,module_key,scope,assigned_by)
 SELECT DISTINCT _company_id,_user_id,p.profile,p.module_key,p.scope,v_actor FROM public.crm_profile_permissions p
 WHERE p.profile=_profile ON CONFLICT(company_id,user_id,profile,module_key) DO UPDATE SET scope=excluded.scope,assigned_by=v_actor;
 GET DIAGNOSTICS v_count=ROW_COUNT; IF v_count=0 THEN RAISE EXCEPTION 'Profile has no approved permission catalogue entries'; END IF; RETURN v_count;
END $$;

CREATE OR REPLACE FUNCTION public.crm_revoke_profile_bundle(_company_id UUID, _user_id UUID, _profile TEXT)
RETURNS INTEGER LANGUAGE plpgsql SECURITY DEFINER SET search_path = ''
AS $$
DECLARE v_count INTEGER;
BEGIN
 IF auth.uid() IS NULL OR NOT private.current_authenticated_session_is_active(auth.uid()) OR (private.user_mfa_needs_aal2(auth.uid()) AND COALESCE(auth.jwt()->>'aal','')<>'aal2') THEN RAISE EXCEPTION 'An active MFA-verified session is required' USING ERRCODE='42501'; END IF;
 IF _user_id=auth.uid() THEN RAISE EXCEPTION 'Self-assignment and self-revocation are not permitted'; END IF;
 IF NOT public.crm_is_company_admin(_company_id) AND NOT public.crm_has_permission(_company_id,'crm.profiles.manage',NULL) THEN RAISE EXCEPTION 'CRM profile administration is not permitted'; END IF;
 IF NOT public.crm_is_company_admin(_company_id) AND _profile='crm_admin' THEN RAISE EXCEPTION 'CRM administrators cannot revoke administrator access'; END IF;
 DELETE FROM public.crm_profile_assignments WHERE company_id=_company_id AND user_id=_user_id AND profile=_profile;
 GET DIAGNOSTICS v_count=ROW_COUNT; RETURN v_count;
END $$;

CREATE TABLE public.crm_custom_modules (
 id UUID PRIMARY KEY DEFAULT gen_random_uuid(), company_id UUID NOT NULL REFERENCES public.companies(id) ON DELETE CASCADE,
 module_key TEXT NOT NULL CHECK (module_key ~ '^[a-z][a-z0-9_]{1,39}$'), label TEXT NOT NULL CHECK (char_length(btrim(label)) BETWEEN 1 AND 80),
 description TEXT, created_by UUID NOT NULL DEFAULT auth.uid() REFERENCES auth.users(id), created_at TIMESTAMPTZ NOT NULL DEFAULT now(), updated_at TIMESTAMPTZ NOT NULL DEFAULT now(),
 UNIQUE(company_id,id), UNIQUE(company_id,module_key)
);
CREATE TABLE public.crm_custom_fields (
 id UUID PRIMARY KEY DEFAULT gen_random_uuid(), company_id UUID NOT NULL REFERENCES public.companies(id) ON DELETE CASCADE,
 module_key TEXT NOT NULL, field_key TEXT NOT NULL CHECK (field_key ~ '^[a-z][a-z0-9_]{1,39}$'), label TEXT NOT NULL CHECK (char_length(btrim(label)) BETWEEN 1 AND 80),
 field_type TEXT NOT NULL CHECK (field_type IN ('text','number','date','boolean','select')), is_required BOOLEAN NOT NULL DEFAULT false,
 is_archived BOOLEAN NOT NULL DEFAULT false,
 options JSONB NOT NULL DEFAULT '[]'::jsonb CHECK (jsonb_typeof(options)='array' AND jsonb_array_length(options)<=100), position INTEGER NOT NULL DEFAULT 0 CHECK(position BETWEEN 0 AND 500),
 created_by UUID NOT NULL DEFAULT auth.uid() REFERENCES auth.users(id), created_at TIMESTAMPTZ NOT NULL DEFAULT now(),
 UNIQUE(company_id,module_key,field_key)
);
CREATE TABLE public.crm_layouts (
 id UUID PRIMARY KEY DEFAULT gen_random_uuid(), company_id UUID NOT NULL REFERENCES public.companies(id) ON DELETE CASCADE,
 module_key TEXT NOT NULL, name TEXT NOT NULL CHECK(char_length(btrim(name)) BETWEEN 1 AND 80), field_order JSONB NOT NULL DEFAULT '[]'::jsonb CHECK(jsonb_typeof(field_order)='array' AND jsonb_array_length(field_order)<=100),
 updated_by UUID NOT NULL DEFAULT auth.uid() REFERENCES auth.users(id), updated_at TIMESTAMPTZ NOT NULL DEFAULT now(), UNIQUE(company_id,module_key,name)
);
CREATE OR REPLACE FUNCTION public.crm_create_default_layout()
RETURNS TRIGGER LANGUAGE plpgsql SET search_path = '' AS $$
BEGIN
 INSERT INTO public.crm_layouts(company_id,module_key,name,field_order)
 VALUES(NEW.company_id,NEW.module_key,'Default','[]'::jsonb);
 RETURN NEW;
END $$;
CREATE TRIGGER crm_custom_module_default_layout AFTER INSERT ON public.crm_custom_modules FOR EACH ROW EXECUTE FUNCTION public.crm_create_default_layout();
CREATE OR REPLACE FUNCTION public.crm_append_field_to_default_layout()
RETURNS TRIGGER LANGUAGE plpgsql SET search_path = '' AS $$
BEGIN
 UPDATE public.crm_layouts l SET field_order=CASE WHEN l.field_order ? NEW.field_key THEN l.field_order ELSE l.field_order||jsonb_build_array(NEW.field_key) END
 WHERE l.company_id=NEW.company_id AND l.module_key=NEW.module_key AND l.name='Default';
 RETURN NEW;
END $$;
CREATE TRIGGER crm_custom_field_default_layout AFTER INSERT ON public.crm_custom_fields FOR EACH ROW EXECUTE FUNCTION public.crm_append_field_to_default_layout();
CREATE TABLE public.crm_custom_records (
 id UUID PRIMARY KEY DEFAULT gen_random_uuid(), company_id UUID NOT NULL REFERENCES public.companies(id) ON DELETE CASCADE,
 module_key TEXT NOT NULL, "values" JSONB NOT NULL DEFAULT '{}'::jsonb CHECK(jsonb_typeof("values")='object' AND pg_column_size("values")<=65536),
 owner_id UUID NOT NULL DEFAULT auth.uid() REFERENCES auth.users(id), created_by UUID NOT NULL DEFAULT auth.uid() REFERENCES auth.users(id),
 created_at TIMESTAMPTZ NOT NULL DEFAULT now(), updated_at TIMESTAMPTZ NOT NULL DEFAULT now(), UNIQUE(company_id,module_key,id)
);
CREATE INDEX crm_custom_records_company_module_idx ON public.crm_custom_records(company_id,module_key,updated_at DESC);

CREATE OR REPLACE FUNCTION public.crm_validate_custom_field()
RETURNS TRIGGER LANGUAGE plpgsql SECURITY DEFINER SET search_path = ''
AS $$
BEGIN
 IF auth.uid() IS NULL OR NOT private.current_authenticated_session_is_active(auth.uid()) OR (private.user_mfa_needs_aal2(auth.uid()) AND COALESCE(auth.jwt()->>'aal','')<>'aal2') THEN RAISE EXCEPTION 'An active MFA-verified session is required' USING ERRCODE='42501'; END IF;
 IF NOT public.crm_has_permission(NEW.company_id,'crm.customize',NULL) THEN RAISE EXCEPTION 'CRM customization is not permitted' USING ERRCODE='42501'; END IF;
 IF NOT EXISTS(SELECT 1 FROM public.crm_custom_modules m WHERE m.company_id=NEW.company_id AND m.module_key=NEW.module_key) THEN RAISE EXCEPTION 'Custom module does not exist in this company'; END IF;
 IF NEW.field_key='title' THEN RAISE EXCEPTION 'The title key is reserved for the record title'; END IF;
 IF NEW.field_type='select' AND (jsonb_array_length(NEW.options)=0 OR EXISTS(SELECT 1 FROM jsonb_array_elements(NEW.options) AS items(option) WHERE jsonb_typeof(items.option)<>'string' OR btrim(items.option#>>'{}')='')) THEN RAISE EXCEPTION 'Select fields require non-empty text options'; END IF;
 IF NEW.field_type<>'select' AND NEW.options<>'[]'::jsonb THEN RAISE EXCEPTION 'Options are only valid for select fields'; END IF;
 IF TG_OP='UPDATE' AND NEW.field_type IS DISTINCT FROM OLD.field_type AND EXISTS (SELECT 1 FROM public.crm_custom_records r WHERE r.company_id=NEW.company_id AND r.module_key=NEW.module_key AND r."values"->NEW.field_key IS NOT NULL AND r."values"->NEW.field_key<>'null'::jsonb) THEN RAISE EXCEPTION 'Field type cannot change while records contain values'; END IF;
 IF NEW.field_type='select' AND EXISTS (SELECT 1 FROM public.crm_custom_records r WHERE r.company_id=NEW.company_id AND r.module_key=NEW.module_key AND r."values"->NEW.field_key IS NOT NULL AND r."values"->NEW.field_key<>'null'::jsonb AND NOT (NEW.options ? (r."values"->>NEW.field_key))) THEN RAISE EXCEPTION 'Select options cannot remove a value used by a record'; END IF;
 IF NEW.is_required AND EXISTS (SELECT 1 FROM public.crm_custom_records r WHERE r.company_id=NEW.company_id AND r.module_key=NEW.module_key AND (r."values"->NEW.field_key IS NULL OR r."values"->NEW.field_key='null'::jsonb OR (jsonb_typeof(r."values"->NEW.field_key)='string' AND btrim(r."values"->>NEW.field_key)=''))) THEN RAISE EXCEPTION 'Existing records do not satisfy this required field'; END IF;
 RETURN NEW;
END $$;
CREATE TRIGGER crm_custom_field_validate BEFORE INSERT OR UPDATE ON public.crm_custom_fields FOR EACH ROW EXECUTE FUNCTION public.crm_validate_custom_field();

CREATE OR REPLACE FUNCTION public.crm_validate_layout()
RETURNS TRIGGER LANGUAGE plpgsql SET search_path = ''
AS $$
BEGIN
 IF NOT EXISTS(SELECT 1 FROM public.crm_custom_modules m WHERE m.company_id=NEW.company_id AND m.module_key=NEW.module_key) THEN RAISE EXCEPTION 'Custom module does not exist in this company'; END IF;
 IF EXISTS(SELECT 1 FROM jsonb_array_elements_text(NEW.field_order) AS items(field_key) WHERE NOT EXISTS(SELECT 1 FROM public.crm_custom_fields f WHERE f.company_id=NEW.company_id AND f.module_key=NEW.module_key AND f.field_key=items.field_key)) THEN RAISE EXCEPTION 'Layout contains an unknown field'; END IF;
 IF (SELECT count(*) FROM jsonb_array_elements_text(NEW.field_order)) <> (SELECT count(DISTINCT items.field_key) FROM jsonb_array_elements_text(NEW.field_order) AS items(field_key)) THEN RAISE EXCEPTION 'Layout fields cannot be repeated'; END IF;
 RETURN NEW;
END $$;
CREATE TRIGGER crm_layout_validate BEFORE INSERT OR UPDATE ON public.crm_layouts FOR EACH ROW EXECUTE FUNCTION public.crm_validate_layout();

CREATE OR REPLACE FUNCTION public.crm_validate_custom_record()
RETURNS TRIGGER LANGUAGE plpgsql SET search_path = ''
AS $$
DECLARE f RECORD; v JSONB;
BEGIN
 IF NOT EXISTS(SELECT 1 FROM public.crm_custom_modules m WHERE m.company_id=NEW.company_id AND m.module_key=NEW.module_key)
 THEN RAISE EXCEPTION 'Custom module does not exist in this company'; END IF;
 IF COALESCE(jsonb_typeof(NEW."values"->'title')<>'string',true) OR COALESCE(char_length(btrim(NEW."values"->>'title')) NOT BETWEEN 1 AND 160,true) THEN RAISE EXCEPTION 'Record title is required and must be at most 160 characters'; END IF;
 FOR f IN SELECT field_key,field_type,is_required,options FROM public.crm_custom_fields WHERE company_id=NEW.company_id AND module_key=NEW.module_key AND is_archived=false LOOP
   v:=NEW."values"->f.field_key;
   IF f.is_required AND (v IS NULL OR v='null'::jsonb OR (jsonb_typeof(v)='string' AND btrim(v#>>'{}')='')) THEN RAISE EXCEPTION 'Required custom field % is missing',f.field_key; END IF;
   IF v IS NOT NULL AND v<>'null'::jsonb AND NOT (CASE f.field_type
     WHEN 'text' THEN jsonb_typeof(v)='string' WHEN 'number' THEN jsonb_typeof(v)='number' WHEN 'boolean' THEN jsonb_typeof(v)='boolean'
     WHEN 'date' THEN jsonb_typeof(v)='string' AND (v#>>'{}')::text ~ '^\d{4}-\d{2}-\d{2}$' AND pg_input_is_valid(v#>>'{}','date')
     WHEN 'select' THEN jsonb_typeof(v)='string' AND f.options ? (v#>>'{}') ELSE false END)
   THEN RAISE EXCEPTION 'Invalid value for custom field %',f.field_key; END IF;
 END LOOP;
 IF EXISTS(SELECT 1 FROM jsonb_object_keys(NEW."values") AS keys(field_key) WHERE keys.field_key <> 'title' AND NOT EXISTS(SELECT 1 FROM public.crm_custom_fields field_def WHERE field_def.company_id=NEW.company_id AND field_def.module_key=NEW.module_key AND field_def.field_key=keys.field_key))
 THEN RAISE EXCEPTION 'Record contains unknown custom fields'; END IF;
 NEW.updated_at:=now(); RETURN NEW;
END $$;
CREATE TRIGGER crm_custom_record_validate BEFORE INSERT OR UPDATE ON public.crm_custom_records FOR EACH ROW EXECUTE FUNCTION public.crm_validate_custom_record();

CREATE OR REPLACE FUNCTION public.crm_delete_custom_field(_company_id UUID,_module_key TEXT,_field_key TEXT)
RETURNS BOOLEAN LANGUAGE plpgsql SECURITY DEFINER SET search_path = ''
AS $$
DECLARE v_changed BOOLEAN;
BEGIN
 IF auth.uid() IS NULL OR NOT private.current_authenticated_session_is_active(auth.uid()) OR (private.user_mfa_needs_aal2(auth.uid()) AND COALESCE(auth.jwt()->>'aal','')<>'aal2') THEN RAISE EXCEPTION 'An active MFA-verified session is required' USING ERRCODE='42501'; END IF;
 IF NOT public.crm_has_permission(_company_id,'crm.customize',NULL) THEN RAISE EXCEPTION 'CRM customization is not permitted'; END IF;
 UPDATE public.crm_custom_fields SET is_archived=true WHERE company_id=_company_id AND module_key=_module_key AND field_key=_field_key AND is_archived=false;
 v_changed:=FOUND;
 RETURN v_changed;
END $$;

CREATE OR REPLACE FUNCTION public.crm_restore_custom_field(_company_id UUID,_module_key TEXT,_field_key TEXT)
RETURNS BOOLEAN LANGUAGE plpgsql SECURITY DEFINER SET search_path = '' AS $$
DECLARE v_changed BOOLEAN;
BEGIN
 IF auth.uid() IS NULL OR NOT private.current_authenticated_session_is_active(auth.uid()) OR (private.user_mfa_needs_aal2(auth.uid()) AND COALESCE(auth.jwt()->>'aal','')<>'aal2') THEN RAISE EXCEPTION 'An active MFA-verified session is required' USING ERRCODE='42501'; END IF;
 IF NOT public.crm_has_permission(_company_id,'crm.customize',NULL) THEN RAISE EXCEPTION 'CRM customization is not permitted'; END IF;
 UPDATE public.crm_custom_fields SET is_archived=false WHERE company_id=_company_id AND module_key=_module_key AND field_key=_field_key AND is_archived=true;
 v_changed:=FOUND;
 RETURN v_changed;
END $$;

CREATE OR REPLACE FUNCTION public.crm_is_eligible_crm_owner(_company_id UUID,_candidate_user_id UUID,_write_permission TEXT)
RETURNS BOOLEAN LANGUAGE SQL STABLE SECURITY DEFINER SET search_path = '' AS $$
 SELECT auth.uid() IS NOT NULL
  AND EXISTS(SELECT 1 FROM public.company_members actor WHERE actor.company_id=_company_id AND actor.user_id=auth.uid() AND actor.status='Active')
  AND private.current_authenticated_session_is_active(auth.uid())
  AND (NOT private.user_mfa_needs_aal2(auth.uid()) OR COALESCE(auth.jwt()->>'aal','')='aal2')
  AND _candidate_user_id IS NOT NULL
  AND _write_permission IN ('crm.leads.write','crm.contacts.write','crm.deals.write','crm.custom_records.write')
  AND EXISTS(SELECT 1 FROM public.company_members m WHERE m.company_id=_company_id AND m.user_id=_candidate_user_id AND m.status='Active')
  AND (EXISTS(SELECT 1 FROM public.user_roles r WHERE r.company_id=_company_id AND r.user_id=_candidate_user_id AND r.role IN ('company_admin'::public.app_role,'staff_user'::public.app_role))
   OR EXISTS(SELECT 1 FROM public.crm_profile_assignments a JOIN public.crm_profile_permissions p ON p.profile=a.profile AND p.module_key=a.module_key AND p.permission_key=_write_permission AND p.scope=a.scope
    WHERE a.company_id=_company_id AND a.user_id=_candidate_user_id
     AND (a.scope IN ('own','company') OR (a.scope='team' AND EXISTS(SELECT 1 FROM public.crm_team_members tm WHERE tm.company_id=_company_id AND tm.user_id=_candidate_user_id)))))
$$;

CREATE OR REPLACE FUNCTION public.crm_can_assign_record(_company_id UUID,_permission TEXT,_current_owner UUID,_new_owner UUID)
RETURNS BOOLEAN LANGUAGE SQL STABLE SECURITY DEFINER SET search_path = ''
AS $$
 SELECT public.crm_is_company_admin(_company_id) OR EXISTS (
   SELECT 1 FROM public.crm_profile_assignments a JOIN public.crm_profile_permissions p
     ON p.profile=a.profile AND p.module_key=a.module_key AND p.permission_key=_permission AND p.scope=a.scope
   JOIN public.company_members target ON target.company_id=a.company_id AND target.user_id=_new_owner AND target.status='Active'
   WHERE a.company_id=_company_id AND a.user_id=auth.uid()
     AND (_current_owner IS NULL OR a.scope='company' OR (_current_owner=auth.uid() AND a.scope='own') OR (a.scope='team' AND EXISTS (
       SELECT 1 FROM public.crm_team_members mine JOIN public.crm_team_members assigned
         ON assigned.company_id=mine.company_id AND assigned.team_id=mine.team_id
       WHERE mine.company_id=_company_id AND mine.user_id=auth.uid() AND assigned.user_id=_new_owner
     )))
     AND (a.scope<>'team' OR EXISTS (
       SELECT 1 FROM public.crm_team_members mine JOIN public.crm_team_members assigned
         ON assigned.company_id=mine.company_id AND assigned.team_id=mine.team_id
       WHERE mine.company_id=_company_id AND mine.user_id=auth.uid() AND assigned.user_id=_new_owner
     ))
 )
$$;

CREATE OR REPLACE FUNCTION public.crm_guard_custom_record_owner()
RETURNS TRIGGER LANGUAGE plpgsql SECURITY DEFINER SET search_path = ''
AS $$
BEGIN
 IF NOT EXISTS(SELECT 1 FROM public.company_members m WHERE m.company_id=NEW.company_id AND m.user_id=NEW.owner_id AND m.status='Active') THEN RAISE EXCEPTION 'Custom record owner must be an active member of this company'; END IF;
 IF TG_OP='UPDATE' AND NEW.owner_id IS DISTINCT FROM OLD.owner_id AND NOT public.crm_can_assign_record(OLD.company_id,'crm.custom_records.write',OLD.owner_id,NEW.owner_id) THEN RAISE EXCEPTION 'Custom record assignment is not permitted'; END IF;
 RETURN NEW;
END $$;
CREATE TRIGGER crm_custom_record_owner_guard BEFORE INSERT OR UPDATE OF company_id,owner_id ON public.crm_custom_records FOR EACH ROW EXECUTE FUNCTION public.crm_guard_custom_record_owner();

CREATE OR REPLACE FUNCTION public.crm_guard_record_assignment()
RETURNS TRIGGER LANGUAGE plpgsql SET search_path = ''
AS $$
DECLARE v_owner_key TEXT:=TG_ARGV[0]; v_permission TEXT:=TG_ARGV[1]; v_old_owner UUID; v_new_owner UUID;
BEGIN
 IF (to_jsonb(NEW)->>'company_id') IS DISTINCT FROM (to_jsonb(OLD)->>'company_id') THEN RAISE EXCEPTION 'CRM record company cannot be changed'; END IF;
 v_old_owner:=NULLIF(to_jsonb(OLD)->>v_owner_key,'')::UUID; v_new_owner:=NULLIF(to_jsonb(NEW)->>v_owner_key,'')::UUID;
 IF v_old_owner IS DISTINCT FROM v_new_owner AND NOT public.crm_can_assign_record(OLD.company_id,v_permission,v_old_owner,v_new_owner) THEN RAISE EXCEPTION 'CRM record assignment is not permitted'; END IF;
 RETURN NEW;
END $$;
CREATE TRIGGER crm_leads_assignment_guard BEFORE UPDATE ON public.crm_leads FOR EACH ROW EXECUTE FUNCTION public.crm_guard_record_assignment('assigned_user_id','crm.leads.assign');
CREATE TRIGGER crm_contacts_assignment_guard BEFORE UPDATE ON public.crm_contacts FOR EACH ROW EXECUTE FUNCTION public.crm_guard_record_assignment('assigned_user_id','crm.contacts.assign');
CREATE TRIGGER crm_deals_assignment_guard BEFORE UPDATE ON public.crm_deals FOR EACH ROW EXECUTE FUNCTION public.crm_guard_record_assignment('owner_id','crm.deals.assign');

ALTER TABLE public.crm_profile_permissions ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.crm_profile_assignments ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.crm_teams ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.crm_team_members ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.crm_custom_modules ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.crm_custom_fields ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.crm_layouts ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.crm_custom_records ENABLE ROW LEVEL SECURITY;

REVOKE ALL ON public.crm_profile_permissions,public.crm_profile_assignments,public.crm_teams,public.crm_team_members,public.crm_custom_modules,public.crm_custom_fields,public.crm_layouts,public.crm_custom_records FROM PUBLIC,anon,authenticated;
GRANT SELECT ON public.crm_profile_permissions TO authenticated;
GRANT SELECT ON public.crm_profile_assignments,public.crm_teams,public.crm_team_members TO authenticated;
GRANT INSERT(company_id,name),UPDATE(name),DELETE ON public.crm_teams TO authenticated;
GRANT INSERT(company_id,team_id,user_id),DELETE ON public.crm_team_members TO authenticated;
GRANT SELECT ON public.crm_custom_modules TO authenticated;
GRANT INSERT(company_id,module_key,label,description) ON public.crm_custom_modules TO authenticated;
GRANT UPDATE(label,description) ON public.crm_custom_modules TO authenticated;
GRANT SELECT ON public.crm_custom_fields TO authenticated;
GRANT INSERT(company_id,module_key,field_key,label,field_type,is_required,options,position) ON public.crm_custom_fields TO authenticated;
GRANT UPDATE(label,field_type,is_required,options,position) ON public.crm_custom_fields TO authenticated;
GRANT SELECT ON public.crm_layouts TO authenticated;
GRANT INSERT(company_id,module_key,name,field_order) ON public.crm_layouts TO authenticated;
GRANT UPDATE(name,field_order) ON public.crm_layouts TO authenticated;
GRANT SELECT,DELETE ON public.crm_custom_records TO authenticated;
GRANT INSERT(company_id,module_key,"values",owner_id) ON public.crm_custom_records TO authenticated;
GRANT UPDATE("values",owner_id) ON public.crm_custom_records TO authenticated;
CREATE POLICY crm_profile_permissions_read ON public.crm_profile_permissions FOR SELECT TO authenticated USING (auth.uid() IS NOT NULL);
CREATE POLICY crm_profile_assignments_read ON public.crm_profile_assignments FOR SELECT TO authenticated USING (user_id=auth.uid() OR public.crm_is_company_admin(company_id) OR public.crm_has_permission(company_id,'crm.profiles.manage',NULL));
CREATE POLICY crm_teams_read ON public.crm_teams FOR SELECT TO authenticated USING (public.crm_has_permission(company_id,'crm.settings.manage',NULL));
CREATE POLICY crm_teams_manage ON public.crm_teams FOR ALL TO authenticated USING (public.crm_has_permission(company_id,'crm.settings.manage',NULL)) WITH CHECK (public.crm_has_permission(company_id,'crm.settings.manage',NULL));
CREATE POLICY crm_team_members_read ON public.crm_team_members FOR SELECT TO authenticated USING (public.crm_has_permission(company_id,'crm.settings.manage',NULL));
CREATE POLICY crm_team_members_manage ON public.crm_team_members FOR ALL TO authenticated USING (public.crm_has_permission(company_id,'crm.settings.manage',NULL)) WITH CHECK (public.crm_has_permission(company_id,'crm.settings.manage',NULL));
CREATE POLICY crm_custom_modules_read ON public.crm_custom_modules FOR SELECT TO authenticated USING (public.crm_has_permission(company_id,'crm.custom_records.read',auth.uid()));
CREATE POLICY crm_custom_modules_manage ON public.crm_custom_modules FOR ALL TO authenticated USING (public.crm_has_permission(company_id,'crm.customize',NULL)) WITH CHECK (public.crm_has_permission(company_id,'crm.customize',NULL));
CREATE POLICY crm_custom_fields_read ON public.crm_custom_fields FOR SELECT TO authenticated USING (public.crm_has_permission(company_id,'crm.customize',NULL));
CREATE POLICY crm_custom_fields_manage ON public.crm_custom_fields FOR ALL TO authenticated USING (public.crm_has_permission(company_id,'crm.customize',NULL)) WITH CHECK (public.crm_has_permission(company_id,'crm.customize',NULL));
CREATE POLICY crm_layouts_read ON public.crm_layouts FOR SELECT TO authenticated USING (public.crm_has_permission(company_id,'crm.customize',NULL));
CREATE POLICY crm_layouts_manage ON public.crm_layouts FOR ALL TO authenticated USING (public.crm_has_permission(company_id,'crm.customize',NULL)) WITH CHECK (public.crm_has_permission(company_id,'crm.customize',NULL));
CREATE POLICY crm_custom_records_select ON public.crm_custom_records FOR SELECT TO authenticated USING (public.crm_has_permission(company_id,'crm.custom_records.read',owner_id));
CREATE POLICY crm_custom_records_insert ON public.crm_custom_records FOR INSERT TO authenticated WITH CHECK (created_by=auth.uid() AND public.crm_has_permission(company_id,'crm.custom_records.write',owner_id));
CREATE POLICY crm_custom_records_update ON public.crm_custom_records FOR UPDATE TO authenticated USING (public.crm_has_permission(company_id,'crm.custom_records.write',owner_id)) WITH CHECK (public.crm_has_permission(company_id,'crm.custom_records.write',owner_id));
CREATE POLICY crm_custom_records_delete ON public.crm_custom_records FOR DELETE TO authenticated USING (public.crm_has_permission(company_id,'crm.customize',NULL));

DO $$
DECLARE v_table TEXT;
BEGIN
 FOREACH v_table IN ARRAY ARRAY['crm_profile_permissions','crm_profile_assignments','crm_teams','crm_team_members','crm_custom_modules','crm_custom_fields','crm_layouts','crm_custom_records'] LOOP
   EXECUTE format('CREATE POLICY tsflow_mfa_aal2_gate ON public.%I AS RESTRICTIVE FOR ALL TO authenticated USING (private.current_authenticated_session_is_active((SELECT auth.uid())) AND (NOT private.user_mfa_needs_aal2((SELECT auth.uid())) OR (SELECT auth.jwt() ->> ''aal'') = ''aal2'')) WITH CHECK (private.current_authenticated_session_is_active((SELECT auth.uid())) AND (NOT private.user_mfa_needs_aal2((SELECT auth.uid())) OR (SELECT auth.jwt() ->> ''aal'') = ''aal2''))',v_table);
 END LOOP;
END $$;

CREATE OR REPLACE FUNCTION public.crm_can_read_lead(_company_id UUID,_assigned_user_id UUID) RETURNS BOOLEAN LANGUAGE SQL STABLE SECURITY DEFINER SET search_path = '' AS $$ SELECT public.crm_is_company_admin(_company_id) OR public.crm_has_permission(_company_id,'crm.leads.read',_assigned_user_id) OR public.crm_is_staff_user(_company_id) AND _assigned_user_id=auth.uid() $$;
CREATE OR REPLACE FUNCTION public.crm_can_manage_lead(_company_id UUID,_assigned_user_id UUID) RETURNS BOOLEAN LANGUAGE SQL STABLE SECURITY DEFINER SET search_path = '' AS $$ SELECT public.crm_is_company_admin(_company_id) OR public.crm_has_permission(_company_id,'crm.leads.write',_assigned_user_id) OR public.crm_is_staff_user(_company_id) AND _assigned_user_id=auth.uid() $$;
CREATE OR REPLACE FUNCTION public.crm_can_read_contact(_company_id UUID,_assigned_user_id UUID) RETURNS BOOLEAN LANGUAGE SQL STABLE SECURITY DEFINER SET search_path = '' AS $$ SELECT public.crm_is_company_admin(_company_id) OR public.crm_is_finance_officer(_company_id) OR public.crm_has_permission(_company_id,'crm.contacts.read',_assigned_user_id) OR public.crm_is_staff_user(_company_id) AND _assigned_user_id=auth.uid() $$;
CREATE OR REPLACE FUNCTION public.crm_can_manage_contact(_company_id UUID,_assigned_user_id UUID) RETURNS BOOLEAN LANGUAGE SQL STABLE SECURITY DEFINER SET search_path = '' AS $$ SELECT public.crm_is_company_admin(_company_id) OR public.crm_has_permission(_company_id,'crm.contacts.write',_assigned_user_id) OR public.crm_is_staff_user(_company_id) AND _assigned_user_id=auth.uid() $$;
CREATE OR REPLACE FUNCTION public.crm_can_read_deal(_company_id UUID,_owner_id UUID) RETURNS BOOLEAN LANGUAGE SQL STABLE SECURITY DEFINER SET search_path = '' AS $$ SELECT public.crm_is_company_admin(_company_id) OR public.crm_is_finance_officer(_company_id) OR public.crm_has_permission(_company_id,'crm.deals.read',_owner_id) OR public.crm_is_staff_user(_company_id) AND _owner_id=auth.uid() $$;
CREATE OR REPLACE FUNCTION public.crm_can_manage_deal(_company_id UUID,_owner_id UUID) RETURNS BOOLEAN LANGUAGE SQL STABLE SECURITY DEFINER SET search_path = '' AS $$ SELECT public.crm_is_company_admin(_company_id) OR public.crm_has_permission(_company_id,'crm.deals.write',_owner_id) OR public.crm_is_staff_user(_company_id) AND _owner_id=auth.uid() $$;

CREATE OR REPLACE FUNCTION public.crm_is_member(_company_id UUID)
RETURNS BOOLEAN LANGUAGE SQL STABLE SECURITY DEFINER SET search_path = ''
AS $$ SELECT auth.uid() IS NOT NULL AND (public.crm_is_company_admin(_company_id) OR public.crm_is_finance_officer(_company_id) OR public.crm_is_staff_user(_company_id) OR public.crm_has_permission(_company_id,'crm.access',auth.uid())) $$;

DROP POLICY IF EXISTS crm_pipelines_select_roles ON public.crm_pipelines;
CREATE POLICY crm_pipelines_select_roles ON public.crm_pipelines FOR SELECT TO authenticated
USING (public.crm_is_company_admin(company_id) OR public.crm_is_finance_officer(company_id) OR public.crm_is_staff_user(company_id) OR public.crm_has_permission(company_id,'crm.deals.read',auth.uid()));
DROP POLICY IF EXISTS crm_pipeline_stages_select_roles ON public.crm_pipeline_stages;
CREATE POLICY crm_pipeline_stages_select_roles ON public.crm_pipeline_stages FOR SELECT TO authenticated
USING (public.crm_is_company_admin(company_id) OR public.crm_is_finance_officer(company_id) OR public.crm_is_staff_user(company_id) OR public.crm_has_permission(company_id,'crm.deals.read',auth.uid()));

REVOKE ALL ON FUNCTION public.crm_has_permission(UUID,TEXT,UUID),public.crm_assign_profile(UUID,UUID,TEXT,TEXT,TEXT),public.crm_revoke_profile(UUID,UUID,TEXT,TEXT),public.crm_assign_profile_bundle(UUID,UUID,TEXT),public.crm_revoke_profile_bundle(UUID,UUID,TEXT),public.crm_list_members(),public.crm_delete_custom_field(UUID,TEXT,TEXT) FROM PUBLIC,anon;
GRANT EXECUTE ON FUNCTION public.crm_has_permission(UUID,TEXT,UUID),public.crm_assign_profile(UUID,UUID,TEXT,TEXT,TEXT),public.crm_revoke_profile(UUID,UUID,TEXT,TEXT),public.crm_assign_profile_bundle(UUID,UUID,TEXT),public.crm_revoke_profile_bundle(UUID,UUID,TEXT),public.crm_list_members(),public.crm_delete_custom_field(UUID,TEXT,TEXT) TO authenticated;
REVOKE ALL ON FUNCTION public.crm_is_member(UUID) FROM PUBLIC,anon;
GRANT EXECUTE ON FUNCTION public.crm_is_member(UUID) TO authenticated;
REVOKE ALL ON FUNCTION public.crm_validate_custom_record(),public.crm_validate_custom_field(),public.crm_validate_layout(),public.crm_guard_record_assignment(),public.crm_validate_team_member() FROM PUBLIC,anon,authenticated;
REVOKE ALL ON FUNCTION public.crm_guard_custom_record_owner() FROM PUBLIC,anon,authenticated;
REVOKE ALL ON FUNCTION public.crm_can_assign_record(UUID,TEXT,UUID,UUID) FROM PUBLIC,anon;
GRANT EXECUTE ON FUNCTION public.crm_can_assign_record(UUID,TEXT,UUID,UUID) TO authenticated;
GRANT EXECUTE ON FUNCTION public.crm_can_read_lead(UUID,UUID),public.crm_can_manage_lead(UUID,UUID),public.crm_can_read_contact(UUID,UUID),public.crm_can_manage_contact(UUID,UUID),public.crm_can_read_deal(UUID,UUID),public.crm_can_manage_deal(UUID,UUID) TO authenticated;

-- Assignment entry points share one authorization contract. CRM administrators
-- may delegate only catalogue scopes they are allowed to grant; only company
-- administrators may grant CRM administrator or company-wide profiles.
CREATE OR REPLACE FUNCTION public.crm_assert_profile_assignment_allowed(_company_id UUID,_user_id UUID,_profile TEXT,_module_key TEXT,_scope TEXT)
RETURNS BOOLEAN LANGUAGE plpgsql SECURITY DEFINER SET search_path = ''
AS $$
DECLARE v_admin BOOLEAN;
BEGIN
 IF auth.uid() IS NULL OR NOT private.current_authenticated_session_is_active(auth.uid()) OR (private.user_mfa_needs_aal2(auth.uid()) AND COALESCE(auth.jwt()->>'aal','')<>'aal2') THEN RAISE EXCEPTION 'An active MFA-verified session is required' USING ERRCODE='42501'; END IF;
 v_admin:=public.crm_is_company_admin(_company_id);
 IF NOT v_admin AND NOT public.crm_has_permission(_company_id,'crm.profiles.manage',NULL) THEN RAISE EXCEPTION 'CRM profile administration is not permitted' USING ERRCODE='42501'; END IF;
 IF _user_id=auth.uid() THEN RAISE EXCEPTION 'Self-assignment and self-revocation are not permitted' USING ERRCODE='42501'; END IF;
 IF _profile NOT IN ('crm_admin','sales_manager','sales_rep','sales_support','crm_viewer') OR _module_key NOT IN ('crm','leads','contacts','activities','deals','pipelines','settings','custom_modules') OR _scope NOT IN ('own','team','company') THEN RAISE EXCEPTION 'Invalid CRM profile assignment' USING ERRCODE='22023'; END IF;
 IF NOT EXISTS(SELECT 1 FROM public.company_members m WHERE m.company_id=_company_id AND m.user_id=_user_id AND m.status='Active') THEN RAISE EXCEPTION 'Target must be an active member of this company' USING ERRCODE='42501'; END IF;
 IF NOT EXISTS(SELECT 1 FROM public.crm_profile_permissions p WHERE p.profile=_profile AND p.module_key=_module_key AND p.scope=_scope) THEN RAISE EXCEPTION 'Profile does not support this module and scope' USING ERRCODE='22023'; END IF;
 IF NOT v_admin AND (_profile='crm_admin' OR _scope='company') THEN RAISE EXCEPTION 'Only a company administrator can grant CRM administrator or company-wide access' USING ERRCODE='42501'; END IF;
 RETURN true;
END $$;

CREATE OR REPLACE FUNCTION public.crm_assign_profile(_company_id UUID,_user_id UUID,_profile TEXT,_scope TEXT,_module_key TEXT DEFAULT 'crm')
RETURNS UUID LANGUAGE plpgsql SECURITY DEFINER SET search_path = ''
AS $$
DECLARE v_id UUID;
BEGIN
 PERFORM public.crm_assert_profile_assignment_allowed(_company_id,_user_id,_profile,_module_key,_scope);
 INSERT INTO public.crm_profile_assignments(company_id,user_id,profile,module_key,scope,assigned_by)
 VALUES(_company_id,_user_id,_profile,_module_key,_scope,auth.uid())
 ON CONFLICT(company_id,user_id,profile,module_key) DO UPDATE SET scope=excluded.scope,assigned_by=auth.uid()
 RETURNING id INTO v_id;
 RETURN v_id;
END $$;

CREATE OR REPLACE FUNCTION public.crm_assign_profile_bundle(_company_id UUID,_user_id UUID,_profile TEXT)
RETURNS INTEGER LANGUAGE plpgsql SECURITY DEFINER SET search_path = ''
AS $$
DECLARE v_id RECORD; v_count INTEGER:=0;
BEGIN
 IF _profile NOT IN ('crm_admin','sales_manager','sales_rep','sales_support','crm_viewer') THEN RAISE EXCEPTION 'Invalid CRM profile assignment' USING ERRCODE='22023'; END IF;
 IF NOT EXISTS(SELECT 1 FROM public.crm_profile_permissions p WHERE p.profile=_profile) THEN RAISE EXCEPTION 'Profile has no approved permission catalogue entries' USING ERRCODE='22023'; END IF;
 FOR v_id IN SELECT DISTINCT p.module_key,p.scope FROM public.crm_profile_permissions p WHERE p.profile=_profile LOOP
   PERFORM public.crm_assert_profile_assignment_allowed(_company_id,_user_id,_profile,v_id.module_key,v_id.scope);
 END LOOP;
 INSERT INTO public.crm_profile_assignments(company_id,user_id,profile,module_key,scope,assigned_by)
 SELECT DISTINCT _company_id,_user_id,p.profile,p.module_key,p.scope,auth.uid()
 FROM public.crm_profile_permissions p WHERE p.profile=_profile
 ON CONFLICT(company_id,user_id,profile,module_key) DO UPDATE SET scope=excluded.scope,assigned_by=auth.uid();
 GET DIAGNOSTICS v_count=ROW_COUNT;
 RETURN v_count;
END $$;

DROP FUNCTION public.crm_list_members();
CREATE FUNCTION public.crm_list_members(_company_id UUID)
RETURNS TABLE(user_id UUID,display_name TEXT,company_role TEXT,crm_profiles TEXT[])
LANGUAGE SQL STABLE SECURITY DEFINER SET search_path = ''
AS $$
 SELECT m.user_id,p.display_name,r.role::text,COALESCE(array_agg(DISTINCT a.profile) FILTER(WHERE a.profile IS NOT NULL),ARRAY[]::TEXT[])
 FROM public.company_members actor
 JOIN public.company_members m ON m.company_id=actor.company_id AND m.status='Active'
 LEFT JOIN public.profiles p ON p.id=m.user_id
 LEFT JOIN public.user_roles r ON r.company_id=m.company_id AND r.user_id=m.user_id
 LEFT JOIN public.crm_profile_assignments a ON a.company_id=m.company_id AND a.user_id=m.user_id
 WHERE actor.company_id=_company_id AND actor.user_id=auth.uid() AND actor.status='Active'
   AND private.current_authenticated_session_is_active(auth.uid())
   AND (NOT private.user_mfa_needs_aal2(auth.uid()) OR auth.jwt()->>'aal'='aal2')
   AND (public.crm_is_company_admin(_company_id) OR public.crm_has_permission(_company_id,'crm.profiles.manage',NULL))
 GROUP BY m.user_id,p.display_name,r.role
$$;

-- Scope checks in crm_has_permission only match the authenticated user's own
-- team rows against the record owner. New owners are separately required to be
-- active members of the same tenant, including when the actor is an admin.
CREATE OR REPLACE FUNCTION public.crm_can_assign_record(_company_id UUID,_permission TEXT,_current_owner UUID,_new_owner UUID)
RETURNS BOOLEAN LANGUAGE SQL STABLE SECURITY DEFINER SET search_path = ''
AS $$
 SELECT _new_owner IS NOT NULL
   AND EXISTS(SELECT 1 FROM public.company_members target WHERE target.company_id=_company_id AND target.user_id=_new_owner AND target.status='Active')
   AND public.crm_is_eligible_crm_owner(_company_id,_new_owner,CASE _permission WHEN 'crm.leads.assign' THEN 'crm.leads.write' WHEN 'crm.contacts.assign' THEN 'crm.contacts.write' WHEN 'crm.deals.assign' THEN 'crm.deals.write' ELSE _permission END)
   AND (public.crm_is_company_admin(_company_id)
     OR (public.crm_is_staff_user(_company_id) AND (_current_owner IS NULL OR _current_owner=auth.uid()) AND _new_owner=auth.uid())
     OR EXISTS(
     SELECT 1 FROM public.crm_profile_assignments a
     JOIN public.crm_profile_permissions p ON p.profile=a.profile AND p.module_key=a.module_key AND p.permission_key=_permission AND p.scope=a.scope
     WHERE a.company_id=_company_id AND a.user_id=auth.uid()
       AND (a.scope='company' OR (a.scope='own' AND (_current_owner IS NULL OR _current_owner=auth.uid()) AND _new_owner=auth.uid())
         OR (a.scope='team' AND EXISTS(SELECT 1 FROM public.crm_team_members mine JOIN public.crm_team_members target ON target.company_id=mine.company_id AND target.team_id=mine.team_id WHERE mine.company_id=_company_id AND mine.user_id=auth.uid() AND target.user_id=_new_owner)))
       AND (a.scope<>'team' OR EXISTS(SELECT 1 FROM public.crm_team_members mine JOIN public.crm_team_members target ON target.company_id=mine.company_id AND target.team_id=mine.team_id WHERE mine.company_id=_company_id AND mine.user_id=auth.uid() AND target.user_id=_new_owner))
   ))
$$;

-- Leads, contacts, and deals use their CRM permission and record scope for all
-- writes. The legacy role paths remain explicit to preserve their prior access.
CREATE OR REPLACE FUNCTION public.crm_is_eligible_deal_owner(_company_id UUID,_candidate_user_id UUID)
RETURNS BOOLEAN LANGUAGE SQL STABLE SECURITY DEFINER SET search_path = ''
AS $$ SELECT public.crm_is_eligible_crm_owner(_company_id,_candidate_user_id,'crm.deals.write') $$;

CREATE OR REPLACE FUNCTION public.crm_can_convert_lead(_company_id UUID,_assigned_user_id UUID)
RETURNS BOOLEAN LANGUAGE SQL STABLE SECURITY DEFINER SET search_path = ''
AS $$ SELECT public.crm_can_manage_lead(_company_id,_assigned_user_id) $$;

CREATE OR REPLACE FUNCTION public.crm_list_assignment_targets(_company_id UUID,_permission TEXT,_current_owner UUID DEFAULT NULL)
RETURNS TABLE(user_id UUID,display_name TEXT)
LANGUAGE plpgsql STABLE SECURITY DEFINER SET search_path = '' AS $$
BEGIN
 IF auth.uid() IS NULL OR NOT private.current_authenticated_session_is_active(auth.uid()) OR (private.user_mfa_needs_aal2(auth.uid()) AND COALESCE(auth.jwt()->>'aal','')<>'aal2') THEN RAISE EXCEPTION 'An active MFA-verified session is required' USING ERRCODE='42501'; END IF;
 IF NOT public.crm_is_member(_company_id) OR _permission NOT IN ('crm.leads.assign','crm.contacts.assign','crm.deals.assign') THEN RAISE EXCEPTION 'CRM assignment target request is not permitted' USING ERRCODE='42501'; END IF;
 RETURN QUERY SELECT m.user_id,profile.display_name FROM public.company_members m LEFT JOIN public.profiles profile ON profile.id=m.user_id
 WHERE m.company_id=_company_id AND m.status='Active' AND public.crm_can_assign_record(_company_id,_permission,_current_owner,m.user_id)
 ORDER BY profile.display_name NULLS LAST,m.user_id;
END $$;

CREATE OR REPLACE FUNCTION public.crm_guard_custom_record_owner()
RETURNS TRIGGER LANGUAGE plpgsql SECURITY DEFINER SET search_path = '' AS $$
BEGIN
 IF NOT EXISTS(SELECT 1 FROM public.company_members m WHERE m.company_id=NEW.company_id AND m.user_id=NEW.owner_id AND m.status='Active') THEN RAISE EXCEPTION 'Custom record owner must be an active member of this company'; END IF;
 IF TG_OP='INSERT' AND NOT public.crm_is_eligible_crm_owner(NEW.company_id,NEW.owner_id,'crm.custom_records.write') THEN RAISE EXCEPTION 'Custom record owner is not eligible for this module'; END IF;
 IF TG_OP='UPDATE' AND NEW.owner_id IS DISTINCT FROM OLD.owner_id AND NOT public.crm_can_assign_record(OLD.company_id,'crm.custom_records.write',OLD.owner_id,NEW.owner_id) THEN RAISE EXCEPTION 'Custom record assignment is not permitted'; END IF;
 RETURN NEW;
END $$;

DROP POLICY IF EXISTS crm_leads_insert_role_scoped ON public.crm_leads;
CREATE POLICY crm_leads_insert_role_scoped ON public.crm_leads FOR INSERT TO authenticated
WITH CHECK (created_by=auth.uid() AND status<>'Converted' AND public.crm_can_manage_lead(company_id,assigned_user_id)
 AND (assigned_user_id IS NULL OR public.crm_is_eligible_crm_owner(company_id,assigned_user_id,'crm.leads.write')));
DROP POLICY IF EXISTS crm_leads_update_role_scoped ON public.crm_leads;
CREATE POLICY crm_leads_update_role_scoped ON public.crm_leads FOR UPDATE TO authenticated
USING (public.crm_can_manage_lead(company_id,assigned_user_id))
WITH CHECK (public.crm_can_manage_lead(company_id,assigned_user_id)
 AND (assigned_user_id IS NULL OR public.crm_is_eligible_crm_owner(company_id,assigned_user_id,'crm.leads.write')));

DROP POLICY IF EXISTS crm_contacts_insert_role_scoped ON public.crm_contacts;
CREATE POLICY crm_contacts_insert_role_scoped ON public.crm_contacts FOR INSERT TO authenticated
WITH CHECK (created_by=auth.uid() AND public.crm_can_manage_contact(company_id,assigned_user_id)
 AND (assigned_user_id IS NULL OR public.crm_is_eligible_crm_owner(company_id,assigned_user_id,'crm.contacts.write')));
DROP POLICY IF EXISTS crm_contacts_update_owner_or_admin ON public.crm_contacts;
CREATE POLICY crm_contacts_update_owner_or_admin ON public.crm_contacts FOR UPDATE TO authenticated
USING (public.crm_can_manage_contact(company_id,assigned_user_id))
WITH CHECK (public.crm_can_manage_contact(company_id,assigned_user_id)
 AND (assigned_user_id IS NULL OR public.crm_is_eligible_crm_owner(company_id,assigned_user_id,'crm.contacts.write')));

DROP POLICY IF EXISTS crm_deals_insert_roles ON public.crm_deals;
CREATE POLICY crm_deals_insert_roles ON public.crm_deals FOR INSERT TO authenticated
WITH CHECK (created_by=auth.uid() AND public.crm_can_manage_deal(company_id,owner_id)
 AND public.crm_is_eligible_crm_owner(company_id,owner_id,'crm.deals.write')
 AND ((public.crm_is_company_admin(company_id) AND (public.crm_is_eligible_deal_owner(company_id,owner_id) OR EXISTS(SELECT 1 FROM public.user_roles ur WHERE ur.company_id=crm_deals.company_id AND ur.user_id=crm_deals.owner_id AND ur.role IN ('company_admin'::public.app_role,'staff_user'::public.app_role))))
   OR (public.crm_is_staff_user(company_id) AND owner_id=auth.uid())
   OR public.crm_is_eligible_deal_owner(company_id,owner_id))
 AND EXISTS(SELECT 1 FROM public.crm_pipelines p WHERE p.id=crm_deals.pipeline_id AND p.company_id=crm_deals.company_id AND p.is_active)
 AND EXISTS(SELECT 1 FROM public.crm_pipeline_stages s WHERE s.id=crm_deals.stage_id AND s.pipeline_id=crm_deals.pipeline_id AND s.company_id=crm_deals.company_id AND s.is_active AND NOT s.is_won AND NOT s.is_lost)
 AND EXISTS(SELECT 1 FROM public.customers c WHERE c.id=crm_deals.account_id AND c.company_id=crm_deals.company_id)
 AND (crm_deals.contact_id IS NULL OR EXISTS(SELECT 1 FROM public.crm_contacts c WHERE c.id=crm_deals.contact_id AND c.company_id=crm_deals.company_id AND c.customer_id=crm_deals.account_id AND c.is_active)));
DROP POLICY IF EXISTS crm_deals_update_roles ON public.crm_deals;
CREATE POLICY crm_deals_update_roles ON public.crm_deals FOR UPDATE TO authenticated
USING (public.crm_can_manage_deal(company_id,owner_id))
WITH CHECK (public.crm_can_manage_deal(company_id,owner_id)
 AND public.crm_is_eligible_crm_owner(company_id,owner_id,'crm.deals.write')
 AND ((public.crm_is_company_admin(company_id) AND (public.crm_is_eligible_deal_owner(company_id,owner_id) OR EXISTS(SELECT 1 FROM public.user_roles ur WHERE ur.company_id=crm_deals.company_id AND ur.user_id=crm_deals.owner_id AND ur.role IN ('company_admin'::public.app_role,'staff_user'::public.app_role))))
   OR (public.crm_is_staff_user(company_id) AND owner_id=auth.uid())
   OR public.crm_is_eligible_deal_owner(company_id,owner_id))
 AND EXISTS(SELECT 1 FROM public.customers c WHERE c.id=crm_deals.account_id AND c.company_id=crm_deals.company_id)
 AND (crm_deals.contact_id IS NULL OR EXISTS(SELECT 1 FROM public.crm_contacts c WHERE c.id=crm_deals.contact_id AND c.company_id=crm_deals.company_id AND c.customer_id=crm_deals.account_id AND c.is_active)));

-- Activity access always validates its linked record in the same tenant. CRM
-- scopes must pass both the activity permission and linked lead/contact scope.
-- crm_activities_contact_account_fkey validates contact tenant/account linkage
-- without requiring the actor to have SELECT visibility on the contact row.
DROP POLICY IF EXISTS crm_activities_select_role_scoped ON public.crm_activities;
CREATE POLICY crm_activities_select_role_scoped ON public.crm_activities FOR SELECT TO authenticated
 USING (
 (deal_id IS NULL OR EXISTS(SELECT 1 FROM public.crm_deals d WHERE d.id=crm_activities.deal_id AND d.company_id=crm_activities.company_id AND d.account_id=crm_activities.customer_id)) AND
 (
 ((public.crm_is_company_admin(company_id) OR public.crm_is_finance_officer(company_id)) AND (
   (lead_id IS NOT NULL AND EXISTS(SELECT 1 FROM public.crm_leads l WHERE l.id=crm_activities.lead_id AND l.company_id=crm_activities.company_id))
   OR (customer_id IS NOT NULL AND EXISTS(SELECT 1 FROM public.customers c WHERE c.id=crm_activities.customer_id AND c.company_id=crm_activities.company_id))))
 OR (public.crm_is_staff_user(company_id) AND (
   (lead_id IS NOT NULL AND EXISTS(SELECT 1 FROM public.crm_leads l WHERE l.id=crm_activities.lead_id AND l.company_id=crm_activities.company_id AND l.assigned_user_id=auth.uid()))
   OR (deal_id IS NULL AND contact_id IS NOT NULL AND EXISTS(SELECT 1 FROM public.crm_contacts c WHERE c.id=crm_activities.contact_id AND c.company_id=crm_activities.company_id AND c.customer_id=crm_activities.customer_id AND c.assigned_user_id=auth.uid()))))
 OR (deal_id IS NOT NULL AND EXISTS(SELECT 1 FROM public.crm_deals d WHERE d.id=crm_activities.deal_id AND d.company_id=crm_activities.company_id AND d.account_id=crm_activities.customer_id AND public.crm_can_read_deal(d.company_id,d.owner_id)))
 OR (public.crm_has_permission(company_id,'crm.activities.read',assigned_user_id) AND (
   (lead_id IS NOT NULL AND EXISTS(SELECT 1 FROM public.crm_leads l WHERE l.id=crm_activities.lead_id AND l.company_id=crm_activities.company_id AND public.crm_has_permission(l.company_id,'crm.leads.read',l.assigned_user_id)))
   OR (deal_id IS NULL AND contact_id IS NOT NULL AND EXISTS(SELECT 1 FROM public.crm_contacts c WHERE c.id=crm_activities.contact_id AND c.company_id=crm_activities.company_id AND c.customer_id=crm_activities.customer_id AND public.crm_has_permission(c.company_id,'crm.contacts.read',c.assigned_user_id)))
   OR (deal_id IS NOT NULL AND EXISTS(SELECT 1 FROM public.crm_deals d WHERE d.id=crm_activities.deal_id AND d.company_id=crm_activities.company_id AND d.account_id=crm_activities.customer_id AND public.crm_has_permission(d.company_id,'crm.deals.read',d.owner_id)))))
 ));
DROP POLICY IF EXISTS crm_activities_insert_role_scoped ON public.crm_activities;
CREATE POLICY crm_activities_insert_role_scoped ON public.crm_activities FOR INSERT TO authenticated
WITH CHECK (created_by=auth.uid() AND (assigned_user_id IS NULL OR EXISTS(SELECT 1 FROM public.company_members m WHERE m.company_id=crm_activities.company_id AND m.user_id=crm_activities.assigned_user_id AND m.status='Active'))
 AND ((lead_id IS NOT NULL AND customer_id IS NULL AND EXISTS(SELECT 1 FROM public.crm_leads l WHERE l.id=crm_activities.lead_id AND l.company_id=crm_activities.company_id)) OR (lead_id IS NULL AND customer_id IS NOT NULL AND EXISTS(SELECT 1 FROM public.customers c WHERE c.id=crm_activities.customer_id AND c.company_id=crm_activities.company_id)))
 AND (deal_id IS NULL OR EXISTS(SELECT 1 FROM public.crm_deals d WHERE d.id=crm_activities.deal_id AND d.company_id=crm_activities.company_id AND d.account_id=crm_activities.customer_id))
 AND (
 (public.crm_is_company_admin(company_id) AND ((lead_id IS NOT NULL AND customer_id IS NULL AND contact_id IS NULL AND EXISTS(SELECT 1 FROM public.crm_leads l WHERE l.id=crm_activities.lead_id AND l.company_id=crm_activities.company_id)) OR (lead_id IS NULL AND customer_id IS NOT NULL AND EXISTS(SELECT 1 FROM public.customers c WHERE c.id=crm_activities.customer_id AND c.company_id=crm_activities.company_id))))
 OR (public.crm_is_finance_officer(company_id) AND assigned_user_id=auth.uid() AND ((lead_id IS NOT NULL AND customer_id IS NULL AND contact_id IS NULL AND EXISTS(SELECT 1 FROM public.crm_leads l WHERE l.id=crm_activities.lead_id AND l.company_id=crm_activities.company_id)) OR (lead_id IS NULL AND customer_id IS NOT NULL AND EXISTS(SELECT 1 FROM public.customers c WHERE c.id=crm_activities.customer_id AND c.company_id=crm_activities.company_id))))
 OR (public.crm_is_staff_user(company_id) AND assigned_user_id=auth.uid() AND ((lead_id IS NOT NULL AND customer_id IS NULL AND contact_id IS NULL AND EXISTS(SELECT 1 FROM public.crm_leads l WHERE l.id=crm_activities.lead_id AND l.company_id=crm_activities.company_id AND l.assigned_user_id=auth.uid())) OR (deal_id IS NULL AND lead_id IS NULL AND contact_id IS NOT NULL AND customer_id IS NOT NULL AND EXISTS(SELECT 1 FROM public.crm_contacts c WHERE c.id=crm_activities.contact_id AND c.company_id=crm_activities.company_id AND c.customer_id=crm_activities.customer_id AND c.assigned_user_id=auth.uid()))))
 OR (public.crm_is_staff_user(company_id) AND assigned_user_id=auth.uid() AND deal_id IS NOT NULL AND EXISTS(SELECT 1 FROM public.crm_deals d WHERE d.id=crm_activities.deal_id AND d.company_id=crm_activities.company_id AND d.account_id=crm_activities.customer_id AND public.crm_can_read_deal(d.company_id,d.owner_id)))
 OR (public.crm_has_permission(company_id,'crm.activities.write',assigned_user_id) AND ((lead_id IS NOT NULL AND customer_id IS NULL AND contact_id IS NULL AND EXISTS(SELECT 1 FROM public.crm_leads l WHERE l.id=crm_activities.lead_id AND l.company_id=crm_activities.company_id AND public.crm_has_permission(l.company_id,'crm.leads.read',l.assigned_user_id))) OR (deal_id IS NULL AND lead_id IS NULL AND contact_id IS NOT NULL AND customer_id IS NOT NULL AND EXISTS(SELECT 1 FROM public.crm_contacts c WHERE c.id=crm_activities.contact_id AND c.company_id=crm_activities.company_id AND c.customer_id=crm_activities.customer_id AND public.crm_has_permission(c.company_id,'crm.contacts.read',c.assigned_user_id))) OR (deal_id IS NOT NULL AND EXISTS(SELECT 1 FROM public.crm_deals d WHERE d.id=crm_activities.deal_id AND d.company_id=crm_activities.company_id AND d.account_id=crm_activities.customer_id AND public.crm_has_permission(d.company_id,'crm.deals.read',d.owner_id)))))
));
DROP POLICY IF EXISTS crm_activities_update_role_scoped ON public.crm_activities;
CREATE POLICY crm_activities_update_role_scoped ON public.crm_activities FOR UPDATE TO authenticated
USING ((deal_id IS NULL OR EXISTS(SELECT 1 FROM public.crm_deals d WHERE d.id=crm_activities.deal_id AND d.company_id=crm_activities.company_id AND d.account_id=crm_activities.customer_id)) AND (
 (((public.crm_is_company_admin(company_id) OR (public.crm_is_finance_officer(company_id) AND created_by=auth.uid())) AND ((lead_id IS NOT NULL AND EXISTS(SELECT 1 FROM public.crm_leads l WHERE l.id=crm_activities.lead_id AND l.company_id=crm_activities.company_id)) OR (customer_id IS NOT NULL AND EXISTS(SELECT 1 FROM public.customers c WHERE c.id=crm_activities.customer_id AND c.company_id=crm_activities.company_id))))
 OR (public.crm_is_staff_user(company_id) AND assigned_user_id=auth.uid() AND ((lead_id IS NOT NULL AND EXISTS(SELECT 1 FROM public.crm_leads l WHERE l.id=crm_activities.lead_id AND l.company_id=crm_activities.company_id AND l.assigned_user_id=auth.uid())) OR (deal_id IS NULL AND contact_id IS NOT NULL AND EXISTS(SELECT 1 FROM public.crm_contacts c WHERE c.id=crm_activities.contact_id AND c.company_id=crm_activities.company_id AND c.customer_id=crm_activities.customer_id AND c.assigned_user_id=auth.uid()))))
 OR (public.crm_is_staff_user(company_id) AND assigned_user_id=auth.uid() AND deal_id IS NOT NULL AND EXISTS(SELECT 1 FROM public.crm_deals d WHERE d.id=crm_activities.deal_id AND d.company_id=crm_activities.company_id AND d.account_id=crm_activities.customer_id AND public.crm_can_manage_deal(d.company_id,d.owner_id)))
 OR (public.crm_has_permission(company_id,'crm.activities.write',assigned_user_id) AND ((lead_id IS NOT NULL AND customer_id IS NULL AND contact_id IS NULL AND EXISTS(SELECT 1 FROM public.crm_leads l WHERE l.id=crm_activities.lead_id AND l.company_id=crm_activities.company_id AND public.crm_has_permission(l.company_id,'crm.leads.read',l.assigned_user_id))) OR (deal_id IS NULL AND lead_id IS NULL AND contact_id IS NOT NULL AND customer_id IS NOT NULL AND EXISTS(SELECT 1 FROM public.crm_contacts c WHERE c.id=crm_activities.contact_id AND c.company_id=crm_activities.company_id AND c.customer_id=crm_activities.customer_id AND public.crm_has_permission(c.company_id,'crm.contacts.read',c.assigned_user_id))) OR (deal_id IS NOT NULL AND EXISTS(SELECT 1 FROM public.crm_deals d WHERE d.id=crm_activities.deal_id AND d.company_id=crm_activities.company_id AND d.account_id=crm_activities.customer_id AND public.crm_has_permission(d.company_id,'crm.deals.read',d.owner_id))))))
  )
 )
WITH CHECK ((assigned_user_id IS NULL OR EXISTS(SELECT 1 FROM public.company_members m WHERE m.company_id=crm_activities.company_id AND m.user_id=crm_activities.assigned_user_id AND m.status='Active'))
 AND ((lead_id IS NOT NULL AND customer_id IS NULL AND EXISTS(SELECT 1 FROM public.crm_leads l WHERE l.id=crm_activities.lead_id AND l.company_id=crm_activities.company_id)) OR (lead_id IS NULL AND customer_id IS NOT NULL AND EXISTS(SELECT 1 FROM public.customers c WHERE c.id=crm_activities.customer_id AND c.company_id=crm_activities.company_id)))
 AND (deal_id IS NULL OR EXISTS(SELECT 1 FROM public.crm_deals d WHERE d.id=crm_activities.deal_id AND d.company_id=crm_activities.company_id AND d.account_id=crm_activities.customer_id))
 AND (
 public.crm_is_company_admin(company_id)
 OR (public.crm_is_finance_officer(company_id) AND created_by=auth.uid() AND assigned_user_id=auth.uid())
 OR (public.crm_is_staff_user(company_id) AND assigned_user_id=auth.uid() AND ((lead_id IS NOT NULL AND EXISTS(SELECT 1 FROM public.crm_leads l WHERE l.id=crm_activities.lead_id AND l.company_id=crm_activities.company_id AND l.assigned_user_id=auth.uid())) OR (deal_id IS NULL AND contact_id IS NOT NULL AND EXISTS(SELECT 1 FROM public.crm_contacts c WHERE c.id=crm_activities.contact_id AND c.company_id=crm_activities.company_id AND c.customer_id=crm_activities.customer_id AND c.assigned_user_id=auth.uid()))))
 OR (public.crm_is_staff_user(company_id) AND assigned_user_id=auth.uid() AND deal_id IS NOT NULL AND EXISTS(SELECT 1 FROM public.crm_deals d WHERE d.id=crm_activities.deal_id AND d.company_id=crm_activities.company_id AND d.account_id=crm_activities.customer_id AND public.crm_can_manage_deal(d.company_id,d.owner_id)))
 OR (public.crm_has_permission(company_id,'crm.activities.write',assigned_user_id) AND ((lead_id IS NOT NULL AND customer_id IS NULL AND contact_id IS NULL AND EXISTS(SELECT 1 FROM public.crm_leads l WHERE l.id=crm_activities.lead_id AND l.company_id=crm_activities.company_id AND public.crm_has_permission(l.company_id,'crm.leads.read',l.assigned_user_id))) OR (deal_id IS NULL AND lead_id IS NULL AND contact_id IS NOT NULL AND customer_id IS NOT NULL AND EXISTS(SELECT 1 FROM public.crm_contacts c WHERE c.id=crm_activities.contact_id AND c.company_id=crm_activities.company_id AND c.customer_id=crm_activities.customer_id AND public.crm_has_permission(c.company_id,'crm.contacts.read',c.assigned_user_id))) OR (deal_id IS NOT NULL AND EXISTS(SELECT 1 FROM public.crm_deals d WHERE d.id=crm_activities.deal_id AND d.company_id=crm_activities.company_id AND d.account_id=crm_activities.customer_id AND public.crm_has_permission(d.company_id,'crm.deals.read',d.owner_id)))))
));

-- CRM users can log and complete activities attached directly to a customer
-- account. The account must belong to this tenant and the actor's activity
-- scope is still checked against the assigned member.
DROP POLICY IF EXISTS crm_activities_customer_account_crm_read ON public.crm_activities;
CREATE POLICY crm_activities_customer_account_crm_read ON public.crm_activities FOR SELECT TO authenticated
USING (lead_id IS NULL AND deal_id IS NULL AND contact_id IS NULL AND customer_id IS NOT NULL
 AND EXISTS(SELECT 1 FROM public.customers c WHERE c.id=crm_activities.customer_id AND c.company_id=crm_activities.company_id)
 AND public.crm_has_permission(company_id,'crm.activities.read',assigned_user_id));
DROP POLICY IF EXISTS crm_activities_customer_account_crm_insert ON public.crm_activities;
CREATE POLICY crm_activities_customer_account_crm_insert ON public.crm_activities FOR INSERT TO authenticated
WITH CHECK (created_by=auth.uid() AND lead_id IS NULL AND deal_id IS NULL AND contact_id IS NULL AND customer_id IS NOT NULL
 AND EXISTS(SELECT 1 FROM public.customers c WHERE c.id=crm_activities.customer_id AND c.company_id=crm_activities.company_id)
 AND EXISTS(SELECT 1 FROM public.company_members m WHERE m.company_id=crm_activities.company_id AND m.user_id=crm_activities.assigned_user_id AND m.status='Active')
 AND public.crm_has_permission(company_id,'crm.activities.write',assigned_user_id));
DROP POLICY IF EXISTS crm_activities_customer_account_crm_update ON public.crm_activities;
CREATE POLICY crm_activities_customer_account_crm_update ON public.crm_activities FOR UPDATE TO authenticated
USING (lead_id IS NULL AND deal_id IS NULL AND contact_id IS NULL AND customer_id IS NOT NULL
 AND EXISTS(SELECT 1 FROM public.customers c WHERE c.id=crm_activities.customer_id AND c.company_id=crm_activities.company_id)
 AND public.crm_has_permission(company_id,'crm.activities.write',assigned_user_id))
WITH CHECK (lead_id IS NULL AND deal_id IS NULL AND contact_id IS NULL AND customer_id IS NOT NULL
 AND EXISTS(SELECT 1 FROM public.customers c WHERE c.id=crm_activities.customer_id AND c.company_id=crm_activities.company_id)
 AND EXISTS(SELECT 1 FROM public.company_members m WHERE m.company_id=crm_activities.company_id AND m.user_id=crm_activities.assigned_user_id AND m.status='Active')
 AND public.crm_has_permission(company_id,'crm.activities.write',assigned_user_id));

-- Pipeline managers are CRM administrators (or company administrators) and
-- receive no company application role. RLS protects direct table mutations.
DROP POLICY IF EXISTS crm_pipelines_admin_insert ON public.crm_pipelines;
CREATE POLICY crm_pipelines_admin_insert ON public.crm_pipelines FOR INSERT TO authenticated
WITH CHECK (created_by=auth.uid() AND public.crm_has_permission(company_id,'crm.pipelines.manage',NULL));
DROP POLICY IF EXISTS crm_pipelines_admin_update ON public.crm_pipelines;
CREATE POLICY crm_pipelines_admin_update ON public.crm_pipelines FOR UPDATE TO authenticated
USING (public.crm_has_permission(company_id,'crm.pipelines.manage',NULL)) WITH CHECK (public.crm_has_permission(company_id,'crm.pipelines.manage',NULL));
DROP POLICY IF EXISTS crm_pipeline_stages_admin_insert ON public.crm_pipeline_stages;
CREATE POLICY crm_pipeline_stages_admin_insert ON public.crm_pipeline_stages FOR INSERT TO authenticated
WITH CHECK (public.crm_has_permission(company_id,'crm.pipelines.manage',NULL));
DROP POLICY IF EXISTS crm_pipeline_stages_admin_update ON public.crm_pipeline_stages;
CREATE POLICY crm_pipeline_stages_admin_update ON public.crm_pipeline_stages FOR UPDATE TO authenticated
USING (public.crm_has_permission(company_id,'crm.pipelines.manage',NULL)) WITH CHECK (public.crm_has_permission(company_id,'crm.pipelines.manage',NULL));

-- Stage requirements are tenant scoped, and their existing restrictive MFA
-- policy remains active. CRM pipeline managers receive the same configuration
-- access as company administrators; legacy read paths are retained.
DROP POLICY IF EXISTS crm_pipeline_stage_requirements_select_roles ON public.crm_pipeline_stage_requirements;
CREATE POLICY crm_pipeline_stage_requirements_select_roles ON public.crm_pipeline_stage_requirements FOR SELECT TO authenticated
USING (public.crm_is_company_admin(company_id) OR public.crm_is_finance_officer(company_id) OR public.crm_is_staff_user(company_id) OR public.crm_has_permission(company_id,'crm.deals.read',auth.uid()) OR public.crm_has_permission(company_id,'crm.pipelines.manage',NULL));
DROP POLICY IF EXISTS crm_pipeline_stage_requirements_admin_insert ON public.crm_pipeline_stage_requirements;
CREATE POLICY crm_pipeline_stage_requirements_admin_insert ON public.crm_pipeline_stage_requirements FOR INSERT TO authenticated
WITH CHECK (public.crm_is_company_admin(company_id) OR public.crm_has_permission(company_id,'crm.pipelines.manage',NULL));
DROP POLICY IF EXISTS crm_pipeline_stage_requirements_admin_update ON public.crm_pipeline_stage_requirements;
CREATE POLICY crm_pipeline_stage_requirements_admin_update ON public.crm_pipeline_stage_requirements FOR UPDATE TO authenticated
USING (public.crm_is_company_admin(company_id) OR public.crm_has_permission(company_id,'crm.pipelines.manage',NULL))
WITH CHECK (public.crm_is_company_admin(company_id) OR public.crm_has_permission(company_id,'crm.pipelines.manage',NULL));
DROP POLICY IF EXISTS crm_pipeline_stage_requirements_admin_delete ON public.crm_pipeline_stage_requirements;
CREATE POLICY crm_pipeline_stage_requirements_admin_delete ON public.crm_pipeline_stage_requirements FOR DELETE TO authenticated
USING (public.crm_is_company_admin(company_id) OR public.crm_has_permission(company_id,'crm.pipelines.manage',NULL));

-- Definer RPCs also enforce the permission because they bypass RLS internally.
CREATE OR REPLACE FUNCTION public.crm_create_pipeline(p_company_id UUID,p_name TEXT)
RETURNS UUID LANGUAGE plpgsql SECURITY DEFINER SET search_path = ''
AS $$
DECLARE _pipeline_id UUID; _name TEXT:=btrim(COALESCE(p_name,''));
BEGIN
 IF auth.uid() IS NULL OR NOT private.current_authenticated_session_is_active(auth.uid()) OR (private.user_mfa_needs_aal2(auth.uid()) AND COALESCE(auth.jwt()->>'aal','')<>'aal2') THEN RAISE EXCEPTION 'An active MFA-verified session is required' USING ERRCODE='42501'; END IF;
 IF NOT public.crm_has_permission(p_company_id,'crm.pipelines.manage',NULL) THEN RAISE EXCEPTION 'Pipeline management is not permitted' USING ERRCODE='42501'; END IF;
 IF length(_name)<2 OR length(_name)>100 THEN RAISE EXCEPTION 'Pipeline name must contain between 2 and 100 characters' USING ERRCODE='22023'; END IF;
 INSERT INTO public.crm_pipelines(company_id,name,is_default,is_active,created_by) VALUES(p_company_id,_name,false,true,auth.uid()) RETURNING id INTO _pipeline_id;
 INSERT INTO public.crm_pipeline_stages(company_id,pipeline_id,name,position,probability,is_won,is_lost) VALUES
  (p_company_id,_pipeline_id,'Qualification',1,10,false,false),(p_company_id,_pipeline_id,'Needs Analysis',2,30,false,false),(p_company_id,_pipeline_id,'Proposal',3,60,false,false),(p_company_id,_pipeline_id,'Negotiation',4,80,false,false),(p_company_id,_pipeline_id,'Closed Won',5,100,true,false),(p_company_id,_pipeline_id,'Closed Lost',6,0,false,true);
 RETURN _pipeline_id;
END $$;

CREATE OR REPLACE FUNCTION public.crm_set_default_pipeline(p_pipeline_id UUID)
RETURNS VOID LANGUAGE plpgsql SECURITY DEFINER SET search_path = ''
AS $$
DECLARE _company_id UUID;
BEGIN
 IF auth.uid() IS NULL OR NOT private.current_authenticated_session_is_active(auth.uid()) OR (private.user_mfa_needs_aal2(auth.uid()) AND COALESCE(auth.jwt()->>'aal','')<>'aal2') THEN RAISE EXCEPTION 'An active MFA-verified session is required' USING ERRCODE='42501'; END IF;
 SELECT p.company_id INTO _company_id FROM public.crm_pipelines p WHERE p.id=p_pipeline_id AND p.is_active FOR UPDATE;
 IF _company_id IS NULL OR NOT public.crm_has_permission(_company_id,'crm.pipelines.manage',NULL) THEN RAISE EXCEPTION 'Pipeline not found or not authorized' USING ERRCODE='42501'; END IF;
 UPDATE public.crm_pipelines SET is_default=false,updated_at=now() WHERE company_id=_company_id AND is_default AND id<>p_pipeline_id;
 UPDATE public.crm_pipelines SET is_default=true,updated_at=now() WHERE company_id=_company_id AND id=p_pipeline_id;
END $$;

CREATE OR REPLACE FUNCTION public.crm_reorder_pipeline_stages(p_pipeline_id UUID,p_stage_ids UUID[])
RETURNS VOID LANGUAGE plpgsql SECURITY DEFINER SET search_path = ''
AS $$
DECLARE _company_id UUID; _stage_count INTEGER; _offset INTEGER; _item RECORD;
BEGIN
 IF auth.uid() IS NULL OR NOT private.current_authenticated_session_is_active(auth.uid()) OR (private.user_mfa_needs_aal2(auth.uid()) AND COALESCE(auth.jwt()->>'aal','')<>'aal2') THEN RAISE EXCEPTION 'An active MFA-verified session is required' USING ERRCODE='42501'; END IF;
 SELECT p.company_id INTO _company_id FROM public.crm_pipelines p WHERE p.id=p_pipeline_id AND p.is_active FOR UPDATE;
 IF _company_id IS NULL OR NOT public.crm_has_permission(_company_id,'crm.pipelines.manage',NULL) THEN RAISE EXCEPTION 'Pipeline not found or not authorized' USING ERRCODE='42501'; END IF;
 SELECT count(*) INTO _stage_count FROM public.crm_pipeline_stages s WHERE s.company_id=_company_id AND s.pipeline_id=p_pipeline_id AND s.is_active;
 IF COALESCE(array_length(p_stage_ids,1),0)<>_stage_count OR (SELECT count(DISTINCT x.stage_id) FROM unnest(p_stage_ids) AS x(stage_id))<>_stage_count OR EXISTS(SELECT 1 FROM unnest(p_stage_ids) AS x(stage_id) WHERE NOT EXISTS(SELECT 1 FROM public.crm_pipeline_stages s WHERE s.id=x.stage_id AND s.company_id=_company_id AND s.pipeline_id=p_pipeline_id AND s.is_active)) THEN RAISE EXCEPTION 'The submitted order must contain every active stage in this pipeline exactly once' USING ERRCODE='22023'; END IF;
 SELECT COALESCE(max(s.position),0)+_stage_count+1 INTO _offset FROM public.crm_pipeline_stages s WHERE s.company_id=_company_id AND s.pipeline_id=p_pipeline_id;
 FOR _item IN SELECT x.stage_id,x.ordinality FROM unnest(p_stage_ids) WITH ORDINALITY AS x(stage_id,ordinality) LOOP UPDATE public.crm_pipeline_stages SET position=_offset+_item.ordinality WHERE id=_item.stage_id AND company_id=_company_id AND pipeline_id=p_pipeline_id; END LOOP;
 FOR _item IN SELECT x.stage_id,x.ordinality FROM unnest(p_stage_ids) WITH ORDINALITY AS x(stage_id,ordinality) LOOP UPDATE public.crm_pipeline_stages SET position=_item.ordinality WHERE id=_item.stage_id AND company_id=_company_id AND pipeline_id=p_pipeline_id; END LOOP;
END $$;

REVOKE ALL ON FUNCTION public.crm_assert_profile_assignment_allowed(UUID,UUID,TEXT,TEXT,TEXT) FROM PUBLIC,anon,authenticated;
REVOKE ALL ON FUNCTION public.crm_list_members(UUID) FROM PUBLIC,anon;
GRANT EXECUTE ON FUNCTION public.crm_list_members(UUID) TO authenticated;
REVOKE ALL ON FUNCTION public.crm_can_assign_record(UUID,TEXT,UUID,UUID) FROM PUBLIC,anon;
GRANT EXECUTE ON FUNCTION public.crm_can_assign_record(UUID,TEXT,UUID,UUID) TO authenticated;
REVOKE ALL ON FUNCTION public.crm_is_eligible_deal_owner(UUID,UUID) FROM PUBLIC,anon;
GRANT EXECUTE ON FUNCTION public.crm_is_eligible_deal_owner(UUID,UUID) TO authenticated;

-- Per-field access overrides inherit module permissions when no override exists.
CREATE TABLE public.crm_custom_field_permissions (
 company_id UUID NOT NULL REFERENCES public.companies(id) ON DELETE CASCADE,
 module_key TEXT NOT NULL, field_key TEXT NOT NULL,
 profile TEXT NOT NULL CHECK(profile IN ('crm_admin','sales_manager','sales_rep','sales_support','crm_viewer')),
 can_read BOOLEAN NOT NULL DEFAULT false, can_write BOOLEAN NOT NULL DEFAULT false,
 updated_by UUID NOT NULL DEFAULT auth.uid() REFERENCES auth.users(id), updated_at TIMESTAMPTZ NOT NULL DEFAULT now(),
 PRIMARY KEY(company_id,module_key,field_key,profile), CHECK(NOT can_write OR can_read),
 FOREIGN KEY(company_id,module_key,field_key) REFERENCES public.crm_custom_fields(company_id,module_key,field_key) ON DELETE CASCADE
);
CREATE INDEX crm_custom_field_permissions_profile_idx ON public.crm_custom_field_permissions(company_id,profile,module_key,field_key);
ALTER TABLE public.crm_custom_field_permissions ENABLE ROW LEVEL SECURITY;
REVOKE ALL ON public.crm_custom_field_permissions FROM PUBLIC,anon,authenticated;
GRANT SELECT,INSERT(company_id,module_key,field_key,profile,can_read,can_write),UPDATE(can_read,can_write),DELETE ON public.crm_custom_field_permissions TO authenticated;
CREATE POLICY crm_custom_field_permissions_read ON public.crm_custom_field_permissions FOR SELECT TO authenticated USING(public.crm_has_permission(company_id,'crm.customize',NULL));
CREATE POLICY crm_custom_field_permissions_manage ON public.crm_custom_field_permissions FOR ALL TO authenticated USING(public.crm_has_permission(company_id,'crm.customize',NULL)) WITH CHECK(public.crm_has_permission(company_id,'crm.customize',NULL));
CREATE POLICY tsflow_mfa_aal2_gate ON public.crm_custom_field_permissions AS RESTRICTIVE FOR ALL TO authenticated USING(private.current_authenticated_session_is_active((SELECT auth.uid())) AND (NOT private.user_mfa_needs_aal2((SELECT auth.uid())) OR (SELECT auth.jwt()->>'aal')='aal2')) WITH CHECK(private.current_authenticated_session_is_active((SELECT auth.uid())) AND (NOT private.user_mfa_needs_aal2((SELECT auth.uid())) OR (SELECT auth.jwt()->>'aal')='aal2'));

CREATE OR REPLACE FUNCTION public.crm_custom_field_allowed(_company_id UUID,_module_key TEXT,_field_key TEXT,_owner_id UUID,_write BOOLEAN)
RETURNS BOOLEAN LANGUAGE SQL STABLE SECURITY DEFINER SET search_path = '' AS $$
 SELECT public.crm_has_permission(_company_id,'crm.customize',NULL) OR EXISTS(
  SELECT 1 FROM public.crm_profile_assignments a LEFT JOIN public.crm_custom_field_permissions fp
   ON fp.company_id=a.company_id AND fp.module_key=_module_key AND fp.field_key=_field_key AND fp.profile=a.profile
  WHERE a.company_id=_company_id AND a.user_id=auth.uid() AND CASE WHEN fp.profile IS NULL
   THEN public.crm_has_permission(_company_id,CASE WHEN _write THEN 'crm.custom_records.write' ELSE 'crm.custom_records.read' END,_owner_id)
   WHEN _write THEN fp.can_write ELSE fp.can_read END)
$$;

CREATE OR REPLACE FUNCTION public.crm_list_custom_fields(_company_id UUID,_module_key TEXT,_owner_id UUID DEFAULT NULL)
RETURNS TABLE(id UUID,field_key TEXT,label TEXT,field_type TEXT,is_required BOOLEAN,options JSONB,"position" INTEGER,can_read BOOLEAN,can_write BOOLEAN)
LANGUAGE plpgsql STABLE SECURITY DEFINER SET search_path = '' AS $$
BEGIN
 IF auth.uid() IS NULL OR NOT private.current_authenticated_session_is_active(auth.uid()) OR (private.user_mfa_needs_aal2(auth.uid()) AND COALESCE(auth.jwt()->>'aal','')<>'aal2') THEN RAISE EXCEPTION 'An active MFA-verified session is required' USING ERRCODE='42501'; END IF;
 IF NOT public.crm_is_member(_company_id) OR NOT public.crm_has_permission(_company_id,'crm.custom_records.read',COALESCE(_owner_id,auth.uid())) THEN RAISE EXCEPTION 'Custom field read access is not permitted' USING ERRCODE='42501'; END IF;
 RETURN QUERY SELECT f.id,f.field_key,f.label,f.field_type,f.is_required,f.options,f.position,
   public.crm_custom_field_allowed(_company_id,_module_key,f.field_key,COALESCE(_owner_id,auth.uid()),false),
   public.crm_custom_field_allowed(_company_id,_module_key,f.field_key,COALESCE(_owner_id,auth.uid()),true)
 FROM public.crm_custom_fields f WHERE f.company_id=_company_id AND f.module_key=_module_key AND f.is_archived=false AND public.crm_custom_field_allowed(_company_id,_module_key,f.field_key,COALESCE(_owner_id,auth.uid()),false) ORDER BY f.position,f.field_key;
END $$;

CREATE OR REPLACE FUNCTION public.crm_list_custom_layouts(_company_id UUID,_module_key TEXT,_owner_id UUID DEFAULT NULL)
RETURNS TABLE(id UUID,name TEXT,field_order JSONB,updated_at TIMESTAMPTZ)
LANGUAGE plpgsql STABLE SECURITY DEFINER SET search_path = '' AS $$
BEGIN
 IF auth.uid() IS NULL OR NOT private.current_authenticated_session_is_active(auth.uid()) OR (private.user_mfa_needs_aal2(auth.uid()) AND COALESCE(auth.jwt()->>'aal','')<>'aal2') THEN RAISE EXCEPTION 'An active MFA-verified session is required' USING ERRCODE='42501'; END IF;
 IF NOT public.crm_is_member(_company_id) OR NOT public.crm_has_permission(_company_id,'crm.custom_records.read',COALESCE(_owner_id,auth.uid())) THEN RAISE EXCEPTION 'Custom layout read access is not permitted' USING ERRCODE='42501'; END IF;
 RETURN QUERY SELECT l.id,l.name,
  COALESCE((SELECT jsonb_agg(items.field_key ORDER BY items.ordinality) FROM jsonb_array_elements_text(l.field_order) WITH ORDINALITY AS items(field_key,ordinality)
   WHERE EXISTS(SELECT 1 FROM public.crm_custom_fields f WHERE f.company_id=l.company_id AND f.module_key=l.module_key AND f.field_key=items.field_key AND f.is_archived=false AND public.crm_custom_field_allowed(l.company_id,l.module_key,items.field_key,COALESCE(_owner_id,auth.uid()),false))),'[]'::jsonb),
  l.updated_at
 FROM public.crm_layouts l WHERE l.company_id=_company_id AND l.module_key=_module_key ORDER BY (l.name='Default') DESC,l.name;
END $$;

CREATE OR REPLACE FUNCTION public.crm_list_custom_records(_company_id UUID,_module_key TEXT)
RETURNS TABLE(id UUID,"values" JSONB,created_at TIMESTAMPTZ,updated_at TIMESTAMPTZ)
LANGUAGE plpgsql STABLE SECURITY DEFINER SET search_path = '' AS $$
BEGIN
 IF auth.uid() IS NULL OR NOT private.current_authenticated_session_is_active(auth.uid()) OR (private.user_mfa_needs_aal2(auth.uid()) AND COALESCE(auth.jwt()->>'aal','')<>'aal2') THEN RAISE EXCEPTION 'An active MFA-verified session is required' USING ERRCODE='42501'; END IF;
 IF NOT public.crm_has_permission(_company_id,'crm.custom_records.read',auth.uid()) THEN RAISE EXCEPTION 'Custom record read access is not permitted' USING ERRCODE='42501'; END IF;
 RETURN QUERY SELECT r.id,(SELECT jsonb_object_agg(k.key,k.value) FROM jsonb_each(r."values") k WHERE k.key='title' OR EXISTS(SELECT 1 FROM public.crm_custom_fields f WHERE f.company_id=r.company_id AND f.module_key=r.module_key AND f.field_key=k.key AND public.crm_custom_field_allowed(r.company_id,r.module_key,k.key,r.owner_id,false))),r.created_at,r.updated_at
 FROM public.crm_custom_records r WHERE r.company_id=_company_id AND r.module_key=_module_key AND public.crm_has_permission(r.company_id,'crm.custom_records.read',r.owner_id) ORDER BY r.updated_at DESC;
END $$;

CREATE OR REPLACE FUNCTION public.crm_save_custom_record(_company_id UUID,_module_key TEXT,_record_id UUID,_values JSONB)
RETURNS UUID LANGUAGE plpgsql SECURITY DEFINER SET search_path = '' AS $$
DECLARE v_actor UUID:=auth.uid(); v_owner UUID; v_existing JSONB; v_merged JSONB; v_pair RECORD; v_id UUID;
BEGIN
 IF v_actor IS NULL OR NOT private.current_authenticated_session_is_active(v_actor) OR (private.user_mfa_needs_aal2(v_actor) AND COALESCE(auth.jwt()->>'aal','')<>'aal2') THEN RAISE EXCEPTION 'An active MFA-verified session is required' USING ERRCODE='42501'; END IF;
 IF jsonb_typeof(_values)<>'object' OR NOT public.crm_is_member(_company_id) THEN RAISE EXCEPTION 'Invalid custom record request' USING ERRCODE='42501'; END IF;
 IF NOT EXISTS(SELECT 1 FROM public.crm_custom_modules m WHERE m.company_id=_company_id AND m.module_key=_module_key) THEN RAISE EXCEPTION 'Custom module does not exist in this company'; END IF;
 IF _record_id IS NULL THEN v_owner:=v_actor; v_existing:='{}'::jsonb;
 ELSE SELECT r.owner_id,r."values" INTO v_owner,v_existing FROM public.crm_custom_records r WHERE r.id=_record_id AND r.company_id=_company_id AND r.module_key=_module_key; END IF;
 IF v_owner IS NULL OR NOT public.crm_has_permission(_company_id,'crm.custom_records.write',v_owner) THEN RAISE EXCEPTION 'Custom record write access is not permitted' USING ERRCODE='42501'; END IF;
 v_merged:=COALESCE(v_existing,'{}'::jsonb);
 FOR v_pair IN SELECT key,value FROM jsonb_each(_values) LOOP
  IF v_pair.key='title' THEN v_merged:=jsonb_set(v_merged,'{title}',v_pair.value,true);
  ELSIF NOT EXISTS(SELECT 1 FROM public.crm_custom_fields f WHERE f.company_id=_company_id AND f.module_key=_module_key AND f.field_key=v_pair.key AND f.is_archived=false) THEN RAISE EXCEPTION 'Unknown or archived custom field %',v_pair.key;
  ELSIF NOT public.crm_custom_field_allowed(_company_id,_module_key,v_pair.key,v_owner,true) THEN RAISE EXCEPTION 'Write access to custom field % is not permitted',v_pair.key USING ERRCODE='42501';
  ELSE v_merged:=jsonb_set(v_merged,ARRAY[v_pair.key],v_pair.value,true); END IF;
 END LOOP;
 IF _record_id IS NULL THEN INSERT INTO public.crm_custom_records(company_id,module_key,"values",owner_id,created_by) VALUES(_company_id,_module_key,v_merged,v_actor,v_actor) RETURNING id INTO v_id;
 ELSE UPDATE public.crm_custom_records SET "values"=v_merged WHERE id=_record_id AND company_id=_company_id RETURNING id INTO v_id; END IF;
 RETURN v_id;
END $$;

CREATE OR REPLACE FUNCTION public.crm_bulk_update_leads(p_lead_ids UUID[],p_status TEXT,p_update_assignee BOOLEAN,p_assigned_user_id UUID)
RETURNS INTEGER LANGUAGE plpgsql SECURITY INVOKER SET search_path = '' AS $$
DECLARE v_ids UUID[]:=COALESCE(p_lead_ids,ARRAY[]::UUID[]); v_company UUID; v_count INTEGER; v_updated INTEGER;
BEGIN
 IF auth.uid() IS NULL OR NOT private.current_authenticated_session_is_active(auth.uid()) OR (private.user_mfa_needs_aal2(auth.uid()) AND COALESCE(auth.jwt()->>'aal','')<>'aal2') THEN RAISE EXCEPTION 'An active MFA-verified session is required' USING ERRCODE='42501'; END IF;
 IF cardinality(v_ids)<1 OR cardinality(v_ids)>50 OR (SELECT count(DISTINCT id) FROM unnest(v_ids) AS ids(id))<>cardinality(v_ids) THEN RAISE EXCEPTION 'Select between 1 and 50 unique leads'; END IF;
 IF p_status IS NULL AND NOT COALESCE(p_update_assignee,false) THEN RAISE EXCEPTION 'Choose a status or owner change'; END IF;
 IF p_status IS NOT NULL AND p_status NOT IN ('New','Contacted','Qualified','Unqualified') THEN RAISE EXCEPTION 'Requested lead status is not available for bulk updates'; END IF;
 SELECT (array_agg(DISTINCT l.company_id))[1],count(*) INTO v_company,v_count FROM public.crm_leads l WHERE l.id=ANY(v_ids);
 IF v_count<>cardinality(v_ids) OR NOT public.crm_is_member(v_company) OR EXISTS(SELECT 1 FROM public.crm_leads l WHERE l.id=ANY(v_ids) AND l.company_id<>v_company) THEN RAISE EXCEPTION 'One or more selected leads are unavailable or outside this company' USING ERRCODE='42501'; END IF;
 IF EXISTS(SELECT 1 FROM public.crm_leads l WHERE l.id=ANY(v_ids) AND (l.status='Converted' OR NOT public.crm_can_manage_lead(l.company_id,l.assigned_user_id))) THEN RAISE EXCEPTION 'A selected lead is converted or outside the caller write scope' USING ERRCODE='42501'; END IF;
 IF p_update_assignee AND EXISTS(SELECT 1 FROM public.crm_leads l WHERE l.id=ANY(v_ids) AND NOT public.crm_can_assign_record(v_company,'crm.leads.assign',l.assigned_user_id,p_assigned_user_id)) THEN RAISE EXCEPTION 'Lead assignment is not permitted for the complete batch' USING ERRCODE='42501'; END IF;
 UPDATE public.crm_leads l SET status=COALESCE(p_status,l.status),assigned_user_id=CASE WHEN p_update_assignee THEN p_assigned_user_id ELSE l.assigned_user_id END WHERE l.company_id=v_company AND l.id=ANY(v_ids);
 GET DIAGNOSTICS v_updated=ROW_COUNT; IF v_updated<>cardinality(v_ids) THEN RAISE EXCEPTION 'Bulk lead update did not apply to every row' USING ERRCODE='42501'; END IF; RETURN v_updated;
END $$;

CREATE OR REPLACE FUNCTION public.crm_bulk_assign_deals(p_deal_ids UUID[],p_owner_id UUID)
RETURNS INTEGER LANGUAGE plpgsql SECURITY INVOKER SET search_path = '' AS $$
DECLARE v_ids UUID[]:=COALESCE(p_deal_ids,ARRAY[]::UUID[]); v_company UUID; v_count INTEGER; v_updated INTEGER;
BEGIN
 IF auth.uid() IS NULL OR NOT private.current_authenticated_session_is_active(auth.uid()) OR (private.user_mfa_needs_aal2(auth.uid()) AND COALESCE(auth.jwt()->>'aal','')<>'aal2') THEN RAISE EXCEPTION 'An active MFA-verified session is required' USING ERRCODE='42501'; END IF;
 IF cardinality(v_ids)<1 OR cardinality(v_ids)>50 OR (SELECT count(DISTINCT id) FROM unnest(v_ids) AS ids(id))<>cardinality(v_ids) THEN RAISE EXCEPTION 'Select between 1 and 50 unique deals'; END IF;
 SELECT (array_agg(DISTINCT d.company_id))[1],count(*) INTO v_company,v_count FROM public.crm_deals d WHERE d.id=ANY(v_ids);
 IF v_count<>cardinality(v_ids) OR NOT public.crm_is_member(v_company) OR EXISTS(SELECT 1 FROM public.crm_deals d WHERE d.id=ANY(v_ids) AND d.company_id<>v_company) THEN RAISE EXCEPTION 'One or more selected deals are unavailable or outside this company' USING ERRCODE='42501'; END IF;
 IF EXISTS(SELECT 1 FROM public.crm_deals d WHERE d.id=ANY(v_ids) AND (NOT public.crm_can_manage_deal(d.company_id,d.owner_id) OR NOT public.crm_can_assign_record(v_company,'crm.deals.assign',d.owner_id,p_owner_id))) THEN RAISE EXCEPTION 'Deal assignment is not permitted for the complete batch' USING ERRCODE='42501'; END IF;
 UPDATE public.crm_deals d SET owner_id=p_owner_id WHERE d.company_id=v_company AND d.id=ANY(v_ids);
 GET DIAGNOSTICS v_updated=ROW_COUNT; IF v_updated<>cardinality(v_ids) THEN RAISE EXCEPTION 'Bulk deal assignment did not apply to every row' USING ERRCODE='42501'; END IF; RETURN v_updated;
END $$;

CREATE TABLE public.crm_settings_audit (
 id BIGINT GENERATED ALWAYS AS IDENTITY PRIMARY KEY, company_id UUID NOT NULL REFERENCES public.companies(id) ON DELETE CASCADE,
 actor_id UUID REFERENCES auth.users(id), action TEXT NOT NULL, entity_type TEXT NOT NULL, entity_id TEXT NOT NULL,
 before_state JSONB, after_state JSONB, occurred_at TIMESTAMPTZ NOT NULL DEFAULT now()
);
CREATE INDEX crm_settings_audit_company_time_idx ON public.crm_settings_audit(company_id,occurred_at DESC);
ALTER TABLE public.crm_settings_audit ENABLE ROW LEVEL SECURITY;
REVOKE ALL ON public.crm_settings_audit FROM PUBLIC,anon,authenticated;
GRANT SELECT ON public.crm_settings_audit TO authenticated;
CREATE POLICY crm_settings_audit_read ON public.crm_settings_audit FOR SELECT TO authenticated USING(public.crm_has_permission(company_id,'crm.settings.manage',NULL));
CREATE POLICY tsflow_mfa_aal2_gate ON public.crm_settings_audit AS RESTRICTIVE FOR SELECT TO authenticated USING(private.current_authenticated_session_is_active((SELECT auth.uid())) AND (NOT private.user_mfa_needs_aal2((SELECT auth.uid())) OR (SELECT auth.jwt()->>'aal')='aal2'));
CREATE OR REPLACE FUNCTION public.crm_audit_settings_change()
RETURNS TRIGGER LANGUAGE plpgsql SECURITY DEFINER SET search_path = '' AS $$
DECLARE v_before JSONB; v_after JSONB; v_company UUID; v_id TEXT; v_action TEXT;
BEGIN
 IF TG_OP='INSERT' THEN v_after:=to_jsonb(NEW); v_company:=(v_after->>'company_id')::uuid; v_id:=COALESCE(v_after->>'id',v_after->>'user_id',concat_ws(':',v_after->>'profile',v_after->>'module_key',v_after->>'field_key',v_after->>'team_id')); v_action:='created';
 ELSIF TG_OP='UPDATE' THEN v_before:=to_jsonb(OLD); v_after:=to_jsonb(NEW); v_company:=(v_after->>'company_id')::uuid; v_id:=COALESCE(v_after->>'id',v_after->>'user_id',concat_ws(':',v_after->>'profile',v_after->>'module_key',v_after->>'field_key',v_after->>'team_id')); v_action:='updated';
 ELSE v_before:=to_jsonb(OLD); v_company:=(v_before->>'company_id')::uuid; v_id:=COALESCE(v_before->>'id',v_before->>'user_id',concat_ws(':',v_before->>'profile',v_before->>'module_key',v_before->>'field_key',v_before->>'team_id')); v_action:='deleted'; END IF;
 INSERT INTO public.crm_settings_audit(company_id,actor_id,action,entity_type,entity_id,before_state,after_state) VALUES(v_company,auth.uid(),TG_TABLE_NAME||'.'||v_action,TG_TABLE_NAME,v_id,v_before,v_after);
 IF TG_OP='DELETE' THEN RETURN OLD; ELSE RETURN NEW; END IF;
END $$;
CREATE TRIGGER crm_settings_audit_profile_assignments AFTER INSERT OR UPDATE OR DELETE ON public.crm_profile_assignments FOR EACH ROW EXECUTE FUNCTION public.crm_audit_settings_change();
CREATE TRIGGER crm_settings_audit_teams AFTER INSERT OR UPDATE OR DELETE ON public.crm_teams FOR EACH ROW EXECUTE FUNCTION public.crm_audit_settings_change();
CREATE TRIGGER crm_settings_audit_team_members AFTER INSERT OR UPDATE OR DELETE ON public.crm_team_members FOR EACH ROW EXECUTE FUNCTION public.crm_audit_settings_change();
CREATE TRIGGER crm_settings_audit_custom_modules AFTER INSERT OR UPDATE OR DELETE ON public.crm_custom_modules FOR EACH ROW EXECUTE FUNCTION public.crm_audit_settings_change();
CREATE TRIGGER crm_settings_audit_custom_fields AFTER INSERT OR UPDATE OR DELETE ON public.crm_custom_fields FOR EACH ROW EXECUTE FUNCTION public.crm_audit_settings_change();
CREATE TRIGGER crm_settings_audit_layouts AFTER INSERT OR UPDATE OR DELETE ON public.crm_layouts FOR EACH ROW EXECUTE FUNCTION public.crm_audit_settings_change();
CREATE TRIGGER crm_settings_audit_field_permissions AFTER INSERT OR UPDATE OR DELETE ON public.crm_custom_field_permissions FOR EACH ROW EXECUTE FUNCTION public.crm_audit_settings_change();
REVOKE ALL ON public.crm_custom_records FROM authenticated;
REVOKE ALL ON FUNCTION public.crm_validate_custom_field() FROM PUBLIC,anon,authenticated;
REVOKE ALL ON FUNCTION public.crm_custom_field_allowed(UUID,TEXT,TEXT,UUID,BOOLEAN),public.crm_list_custom_fields(UUID,TEXT,UUID),public.crm_list_custom_layouts(UUID,TEXT,UUID),public.crm_list_custom_records(UUID,TEXT),public.crm_save_custom_record(UUID,TEXT,UUID,JSONB),public.crm_audit_settings_change() FROM PUBLIC,anon,authenticated;
GRANT EXECUTE ON FUNCTION public.crm_list_custom_fields(UUID,TEXT,UUID),public.crm_list_custom_layouts(UUID,TEXT,UUID),public.crm_list_custom_records(UUID,TEXT),public.crm_save_custom_record(UUID,TEXT,UUID,JSONB) TO authenticated;
REVOKE ALL ON FUNCTION public.crm_is_eligible_crm_owner(UUID,UUID,TEXT),public.crm_list_assignment_targets(UUID,TEXT,UUID),public.crm_restore_custom_field(UUID,TEXT,TEXT) FROM PUBLIC,anon,authenticated;
GRANT EXECUTE ON FUNCTION public.crm_is_eligible_crm_owner(UUID,UUID,TEXT),public.crm_list_assignment_targets(UUID,TEXT,UUID),public.crm_restore_custom_field(UUID,TEXT,TEXT) TO authenticated;

COMMIT;
