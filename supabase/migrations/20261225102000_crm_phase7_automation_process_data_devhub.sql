-- TS-Flow Enterprise CRM — Phase 7: Workflow Automation Engine, Process Management, Data Admin & Developer Hub
-- NOTE: Do NOT apply directly to live production without independent review and staging/branch RLS verification.
-- Strictly additive. Zero modifications to invoicing, NRS, accounting, or auth tables.

-- 1) In-App Notifications (replaces hardcoded TopBar bell indicator with real tenant records)
CREATE TABLE IF NOT EXISTS public.crm_in_app_notifications (
  id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  company_id UUID NOT NULL REFERENCES public.companies(id) ON DELETE CASCADE,
  recipient_user_id UUID NOT NULL REFERENCES auth.users(id) ON DELETE CASCADE,
  title TEXT NOT NULL,
  body TEXT,
  route TEXT,
  category TEXT NOT NULL DEFAULT 'crm' CHECK (category IN ('crm', 'workflow', 'approval', 'reminder', 'system')),
  is_read BOOLEAN NOT NULL DEFAULT false,
  created_at TIMESTAMPTZ NOT NULL DEFAULT now()
);
CREATE INDEX IF NOT EXISTS crm_in_app_notifications_recipient_idx
  ON public.crm_in_app_notifications (company_id, recipient_user_id, is_read, created_at DESC);

-- 2) Workflow Automation Rules + Execution History
CREATE TABLE IF NOT EXISTS public.crm_workflows (
  id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  company_id UUID NOT NULL REFERENCES public.companies(id) ON DELETE CASCADE,
  name TEXT NOT NULL CHECK (char_length(btrim(name)) BETWEEN 2 AND 120),
  description TEXT,
  trigger_event TEXT NOT NULL CHECK (trigger_event IN (
    'lead_created', 'lead_status_changed', 'lead_updated',
    'contact_created', 'deal_created', 'deal_stage_changed'
  )),
  conditions JSONB NOT NULL DEFAULT '[]'::JSONB,
  actions JSONB NOT NULL DEFAULT '[]'::JSONB,
  branch_actions JSONB NOT NULL DEFAULT '{"yes":[],"no":[]}'::JSONB,
  is_active BOOLEAN NOT NULL DEFAULT false,
  allow_reentry BOOLEAN NOT NULL DEFAULT false,
  notify_owner BOOLEAN NOT NULL DEFAULT true,
  create_followup_if_no_response BOOLEAN NOT NULL DEFAULT false,
  followup_delay_days INTEGER NOT NULL DEFAULT 3 CHECK (followup_delay_days BETWEEN 1 AND 90),
  created_by UUID NOT NULL REFERENCES auth.users(id),
  updated_by UUID REFERENCES auth.users(id),
  created_at TIMESTAMPTZ NOT NULL DEFAULT now(),
  updated_at TIMESTAMPTZ NOT NULL DEFAULT now()
);
CREATE INDEX IF NOT EXISTS crm_workflows_company_trigger_idx
  ON public.crm_workflows (company_id, trigger_event) WHERE is_active = true;

CREATE TABLE IF NOT EXISTS public.crm_workflow_runs (
  id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  company_id UUID NOT NULL REFERENCES public.companies(id) ON DELETE CASCADE,
  workflow_id UUID NOT NULL REFERENCES public.crm_workflows(id) ON DELETE CASCADE,
  entity_type TEXT NOT NULL,
  entity_id UUID NOT NULL,
  trigger_event TEXT NOT NULL,
  branch_taken TEXT CHECK (branch_taken IN ('yes', 'no', 'default')),
  status TEXT NOT NULL CHECK (status IN ('succeeded', 'skipped', 'failed')),
  actions_executed JSONB NOT NULL DEFAULT '[]'::JSONB,
  error_message TEXT,
  executed_at TIMESTAMPTZ NOT NULL DEFAULT now()
);
CREATE INDEX IF NOT EXISTS crm_workflow_runs_workflow_idx
  ON public.crm_workflow_runs (company_id, workflow_id, executed_at DESC);

-- 3) Assignment Rules & Lead Scoring Rules
CREATE TABLE IF NOT EXISTS public.crm_assignment_rules (
  id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  company_id UUID NOT NULL REFERENCES public.companies(id) ON DELETE CASCADE,
  module_key TEXT NOT NULL CHECK (module_key IN ('leads', 'contacts', 'deals')),
  name TEXT NOT NULL CHECK (char_length(btrim(name)) BETWEEN 2 AND 120),
  conditions JSONB NOT NULL DEFAULT '[]'::JSONB,
  assign_to_user_id UUID REFERENCES auth.users(id),
  priority INTEGER NOT NULL DEFAULT 100,
  is_active BOOLEAN NOT NULL DEFAULT true,
  created_by UUID NOT NULL REFERENCES auth.users(id),
  created_at TIMESTAMPTZ NOT NULL DEFAULT now(),
  updated_at TIMESTAMPTZ NOT NULL DEFAULT now()
);

CREATE TABLE IF NOT EXISTS public.crm_scoring_rules (
  id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  company_id UUID NOT NULL REFERENCES public.companies(id) ON DELETE CASCADE,
  name TEXT NOT NULL CHECK (char_length(btrim(name)) BETWEEN 2 AND 120),
  field_key TEXT NOT NULL,
  operator TEXT NOT NULL CHECK (operator IN ('is_not_empty', 'equals', 'contains')),
  match_value TEXT,
  score_delta INTEGER NOT NULL CHECK (score_delta BETWEEN -100 AND 100),
  is_active BOOLEAN NOT NULL DEFAULT true,
  created_by UUID NOT NULL REFERENCES auth.users(id),
  created_at TIMESTAMPTZ NOT NULL DEFAULT now()
);

-- 4) Process Management: Approval Processes & Requests
CREATE TABLE IF NOT EXISTS public.crm_approval_processes (
  id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  company_id UUID NOT NULL REFERENCES public.companies(id) ON DELETE CASCADE,
  module_key TEXT NOT NULL CHECK (module_key IN ('deals', 'leads')),
  name TEXT NOT NULL CHECK (char_length(btrim(name)) BETWEEN 2 AND 120),
  description TEXT,
  threshold_amount NUMERIC(18, 2),
  approver_user_id UUID REFERENCES auth.users(id),
  is_active BOOLEAN NOT NULL DEFAULT true,
  created_by UUID NOT NULL REFERENCES auth.users(id),
  created_at TIMESTAMPTZ NOT NULL DEFAULT now()
);

CREATE TABLE IF NOT EXISTS public.crm_approval_requests (
  id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  company_id UUID NOT NULL REFERENCES public.companies(id) ON DELETE CASCADE,
  process_id UUID REFERENCES public.crm_approval_processes(id) ON DELETE SET NULL,
  entity_type TEXT NOT NULL CHECK (entity_type IN ('deal', 'lead')),
  entity_id UUID NOT NULL,
  requested_by UUID NOT NULL REFERENCES auth.users(id),
  approver_user_id UUID REFERENCES auth.users(id),
  reason TEXT,
  status TEXT NOT NULL DEFAULT 'pending' CHECK (status IN ('pending', 'approved', 'rejected')),
  decision_note TEXT,
  decided_by UUID REFERENCES auth.users(id),
  decided_at TIMESTAMPTZ,
  created_at TIMESTAMPTZ NOT NULL DEFAULT now()
);

-- 5) Data Administration: Import Jobs, Recycle Bin & Retention Policies
CREATE TABLE IF NOT EXISTS public.crm_import_jobs (
  id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  company_id UUID NOT NULL REFERENCES public.companies(id) ON DELETE CASCADE,
  module_key TEXT NOT NULL CHECK (module_key IN ('leads', 'contacts', 'accounts')),
  file_name TEXT NOT NULL,
  total_rows INTEGER NOT NULL DEFAULT 0,
  imported_rows INTEGER NOT NULL DEFAULT 0,
  failed_rows INTEGER NOT NULL DEFAULT 0,
  status TEXT NOT NULL DEFAULT 'completed' CHECK (status IN ('pending', 'processing', 'completed', 'failed')),
  error_log JSONB NOT NULL DEFAULT '[]'::JSONB,
  created_by UUID NOT NULL REFERENCES auth.users(id),
  created_at TIMESTAMPTZ NOT NULL DEFAULT now()
);

CREATE TABLE IF NOT EXISTS public.crm_recycle_bin (
  id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  company_id UUID NOT NULL REFERENCES public.companies(id) ON DELETE CASCADE,
  module_key TEXT NOT NULL CHECK (module_key IN ('leads', 'contacts', 'deals', 'activities', 'notes')),
  original_id UUID NOT NULL,
  label TEXT NOT NULL,
  snapshot JSONB NOT NULL,
  deleted_by UUID REFERENCES auth.users(id),
  deleted_at TIMESTAMPTZ NOT NULL DEFAULT now(),
  restored_at TIMESTAMPTZ
);
CREATE INDEX IF NOT EXISTS crm_recycle_bin_company_idx
  ON public.crm_recycle_bin (company_id, deleted_at DESC) WHERE restored_at IS NULL;

CREATE TABLE IF NOT EXISTS public.crm_retention_policies (
  company_id UUID NOT NULL REFERENCES public.companies(id) ON DELETE CASCADE,
  module_key TEXT NOT NULL CHECK (module_key IN ('leads', 'contacts', 'deals', 'activities', 'recycle_bin', 'workflow_runs')),
  retain_days INTEGER NOT NULL CHECK (retain_days BETWEEN 30 AND 3650),
  auto_archive BOOLEAN NOT NULL DEFAULT false,
  updated_by UUID REFERENCES auth.users(id),
  updated_at TIMESTAMPTZ NOT NULL DEFAULT now(),
  PRIMARY KEY (company_id, module_key)
);

-- 6) Developer Hub & Channels (Webhooks, API Tokens, Variables, Webforms, Channel Status)
CREATE TABLE IF NOT EXISTS public.crm_webhooks (
  id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  company_id UUID NOT NULL REFERENCES public.companies(id) ON DELETE CASCADE,
  name TEXT NOT NULL CHECK (char_length(btrim(name)) BETWEEN 2 AND 100),
  target_url TEXT NOT NULL CHECK (target_url ~ '^https://[A-Za-z0-9.-]+'),
  event_types TEXT[] NOT NULL DEFAULT ARRAY[]::TEXT[],
  secret_hash TEXT,
  is_active BOOLEAN NOT NULL DEFAULT true,
  created_by UUID NOT NULL REFERENCES auth.users(id),
  created_at TIMESTAMPTZ NOT NULL DEFAULT now()
);

CREATE TABLE IF NOT EXISTS public.crm_webhook_deliveries (
  id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  company_id UUID NOT NULL REFERENCES public.companies(id) ON DELETE CASCADE,
  webhook_id UUID NOT NULL REFERENCES public.crm_webhooks(id) ON DELETE CASCADE,
  event_type TEXT NOT NULL,
  response_status INTEGER,
  success BOOLEAN NOT NULL DEFAULT false,
  error_message TEXT,
  delivered_at TIMESTAMPTZ NOT NULL DEFAULT now()
);

CREATE TABLE IF NOT EXISTS public.crm_api_tokens (
  id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  company_id UUID NOT NULL REFERENCES public.companies(id) ON DELETE CASCADE,
  name TEXT NOT NULL CHECK (char_length(btrim(name)) BETWEEN 2 AND 100),
  token_prefix TEXT NOT NULL,
  token_hash TEXT NOT NULL UNIQUE,
  scopes TEXT[] NOT NULL DEFAULT ARRAY['crm.read']::TEXT[],
  expires_at TIMESTAMPTZ,
  revoked_at TIMESTAMPTZ,
  created_by UUID NOT NULL REFERENCES auth.users(id),
  created_at TIMESTAMPTZ NOT NULL DEFAULT now()
);

CREATE TABLE IF NOT EXISTS public.crm_org_variables (
  id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  company_id UUID NOT NULL REFERENCES public.companies(id) ON DELETE CASCADE,
  var_key TEXT NOT NULL CHECK (var_key ~ '^[A-Z][A-Z0-9_]{1,49}$'),
  var_value TEXT NOT NULL,
  description TEXT,
  updated_by UUID REFERENCES auth.users(id),
  updated_at TIMESTAMPTZ NOT NULL DEFAULT now(),
  UNIQUE (company_id, var_key)
);

CREATE TABLE IF NOT EXISTS public.crm_webforms (
  id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  company_id UUID NOT NULL REFERENCES public.companies(id) ON DELETE CASCADE,
  name TEXT NOT NULL CHECK (char_length(btrim(name)) BETWEEN 2 AND 100),
  fields JSONB NOT NULL DEFAULT '["full_name","business_name","email","phone"]'::JSONB,
  default_source TEXT NOT NULL DEFAULT 'Webform',
  assign_to_user_id UUID REFERENCES auth.users(id),
  require_captcha BOOLEAN NOT NULL DEFAULT true,
  is_active BOOLEAN NOT NULL DEFAULT false,
  submissions_count INTEGER NOT NULL DEFAULT 0,
  created_by UUID NOT NULL REFERENCES auth.users(id),
  created_at TIMESTAMPTZ NOT NULL DEFAULT now()
);

CREATE TABLE IF NOT EXISTS public.crm_channel_connections (
  company_id UUID NOT NULL REFERENCES public.companies(id) ON DELETE CASCADE,
  channel_key TEXT NOT NULL CHECK (channel_key IN ('email', 'telephony', 'sms', 'messaging', 'social', 'chat', 'portals')),
  provider_name TEXT,
  status TEXT NOT NULL DEFAULT 'not_configured' CHECK (status IN ('not_configured', 'pending_setup', 'connected')),
  updated_by UUID REFERENCES auth.users(id),
  updated_at TIMESTAMPTZ NOT NULL DEFAULT now(),
  PRIMARY KEY (company_id, channel_key)
);

-- Enable RLS + restrictive MFA gate on all Phase 7 tables
DO $$
DECLARE
  t TEXT;
BEGIN
  FOREACH t IN ARRAY ARRAY[
    'crm_in_app_notifications', 'crm_workflows', 'crm_workflow_runs',
    'crm_assignment_rules', 'crm_scoring_rules',
    'crm_approval_processes', 'crm_approval_requests',
    'crm_import_jobs', 'crm_recycle_bin', 'crm_retention_policies',
    'crm_webhooks', 'crm_webhook_deliveries', 'crm_api_tokens',
    'crm_org_variables', 'crm_webforms', 'crm_channel_connections'
  ] LOOP
    EXECUTE format('ALTER TABLE public.%I ENABLE ROW LEVEL SECURITY', t);
    EXECUTE format('DROP POLICY IF EXISTS tsflow_mfa_aal2_gate ON public.%I', t);
    EXECUTE format(
      'CREATE POLICY tsflow_mfa_aal2_gate ON public.%I AS RESTRICTIVE FOR ALL TO authenticated '
      'USING (private.current_authenticated_session_is_active(auth.uid()) AND (NOT private.user_mfa_needs_aal2(auth.uid()) OR COALESCE(auth.jwt() ->> ''aal'', '''') = ''aal2'')) '
      'WITH CHECK (private.current_authenticated_session_is_active(auth.uid()) AND (NOT private.user_mfa_needs_aal2(auth.uid()) OR COALESCE(auth.jwt() ->> ''aal'', '''') = ''aal2''))',
      t
    );
    EXECUTE format('REVOKE ALL ON TABLE public.%I FROM PUBLIC, anon', t);
  END LOOP;
END $$;

-- Grants (never expose secret_hash / token_hash directly to browser selects via explicit column grants where applicable)
GRANT SELECT, INSERT, UPDATE, DELETE ON TABLE
  public.crm_in_app_notifications, public.crm_workflows, public.crm_assignment_rules,
  public.crm_scoring_rules, public.crm_approval_processes, public.crm_approval_requests,
  public.crm_import_jobs, public.crm_recycle_bin, public.crm_retention_policies,
  public.crm_org_variables, public.crm_webforms, public.crm_channel_connections
TO authenticated, service_role;

GRANT SELECT ON TABLE public.crm_workflow_runs, public.crm_webhook_deliveries TO authenticated;
GRANT INSERT ON TABLE public.crm_workflow_runs, public.crm_webhook_deliveries TO service_role;

GRANT SELECT (id, company_id, name, target_url, event_types, is_active, created_by, created_at)
  ON TABLE public.crm_webhooks TO authenticated;
GRANT INSERT, UPDATE, DELETE ON TABLE public.crm_webhooks TO authenticated;
GRANT ALL ON TABLE public.crm_webhooks TO service_role;

GRANT SELECT (id, company_id, name, token_prefix, scopes, expires_at, revoked_at, created_by, created_at)
  ON TABLE public.crm_api_tokens TO authenticated;
GRANT INSERT, UPDATE, DELETE ON TABLE public.crm_api_tokens TO authenticated;
GRANT ALL ON TABLE public.crm_api_tokens TO service_role;

-- Admin-gated helper policies for setup tables
DO $$
DECLARE
  t TEXT;
BEGIN
  FOREACH t IN ARRAY ARRAY[
    'crm_workflows', 'crm_assignment_rules', 'crm_scoring_rules',
    'crm_approval_processes', 'crm_retention_policies',
    'crm_webhooks', 'crm_api_tokens', 'crm_org_variables',
    'crm_webforms', 'crm_channel_connections'
  ] LOOP
    EXECUTE format('DROP POLICY IF EXISTS %I_read ON public.%I', t, t);
    EXECUTE format('CREATE POLICY %I_read ON public.%I FOR SELECT TO authenticated USING (public.crm_is_member(company_id) AND (public.crm_is_company_admin(company_id) OR public.crm_has_permission(company_id, ''crm.customize'', NULL) OR public.crm_has_permission(company_id, ''crm.profiles.manage'', NULL)))', t, t);
    EXECUTE format('DROP POLICY IF EXISTS %I_write ON public.%I', t, t);
    EXECUTE format('CREATE POLICY %I_write ON public.%I FOR ALL TO authenticated USING (public.crm_can_manage_shared_views(company_id)) WITH CHECK (public.crm_can_manage_shared_views(company_id))', t, t);
  END LOOP;
END $$;

-- Read policies for execution logs & imports & recycle bin
DROP POLICY IF EXISTS crm_workflow_runs_read ON public.crm_workflow_runs;
CREATE POLICY crm_workflow_runs_read ON public.crm_workflow_runs FOR SELECT TO authenticated
  USING (public.crm_can_manage_shared_views(company_id));

DROP POLICY IF EXISTS crm_webhook_deliveries_read ON public.crm_webhook_deliveries;
CREATE POLICY crm_webhook_deliveries_read ON public.crm_webhook_deliveries FOR SELECT TO authenticated
  USING (public.crm_can_manage_shared_views(company_id));

DROP POLICY IF EXISTS crm_import_jobs_read ON public.crm_import_jobs;
CREATE POLICY crm_import_jobs_read ON public.crm_import_jobs FOR SELECT TO authenticated
  USING (public.crm_is_member(company_id) AND (created_by = (SELECT auth.uid()) OR public.crm_can_manage_shared_views(company_id)));
DROP POLICY IF EXISTS crm_import_jobs_insert ON public.crm_import_jobs;
CREATE POLICY crm_import_jobs_insert ON public.crm_import_jobs FOR INSERT TO authenticated
  WITH CHECK (public.crm_is_member(company_id) AND created_by = (SELECT auth.uid()));

DROP POLICY IF EXISTS crm_recycle_bin_read ON public.crm_recycle_bin;
CREATE POLICY crm_recycle_bin_read ON public.crm_recycle_bin FOR SELECT TO authenticated
  USING (public.crm_can_manage_shared_views(company_id));
DROP POLICY IF EXISTS crm_recycle_bin_write ON public.crm_recycle_bin;
CREATE POLICY crm_recycle_bin_write ON public.crm_recycle_bin FOR ALL TO authenticated
  USING (public.crm_can_manage_shared_views(company_id))
  WITH CHECK (public.crm_can_manage_shared_views(company_id));

DROP POLICY IF EXISTS crm_in_app_notifications_own ON public.crm_in_app_notifications;
CREATE POLICY crm_in_app_notifications_own ON public.crm_in_app_notifications FOR ALL TO authenticated
  USING (public.crm_is_member(company_id) AND recipient_user_id = (SELECT auth.uid()))
  WITH CHECK (public.crm_is_member(company_id) AND recipient_user_id = (SELECT auth.uid()));

DROP POLICY IF EXISTS crm_approval_requests_select ON public.crm_approval_requests;
CREATE POLICY crm_approval_requests_select ON public.crm_approval_requests FOR SELECT TO authenticated
  USING (public.crm_is_member(company_id) AND (requested_by = (SELECT auth.uid()) OR approver_user_id = (SELECT auth.uid()) OR public.crm_can_manage_shared_views(company_id)));
DROP POLICY IF EXISTS crm_approval_requests_insert ON public.crm_approval_requests;
CREATE POLICY crm_approval_requests_insert ON public.crm_approval_requests FOR INSERT TO authenticated
  WITH CHECK (public.crm_is_member(company_id) AND requested_by = (SELECT auth.uid()));

-- 7) Server-side Approval Decision RPC
CREATE OR REPLACE FUNCTION public.crm_decide_approval_request(
  _request_id UUID,
  _decision TEXT,
  _note TEXT DEFAULT NULL
)
RETURNS VOID
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = ''
AS $$
DECLARE
  v_req public.crm_approval_requests%ROWTYPE;
BEGIN
  IF auth.uid() IS NULL
     OR NOT private.current_authenticated_session_is_active(auth.uid())
     OR (private.user_mfa_needs_aal2(auth.uid()) AND COALESCE(auth.jwt() ->> 'aal', '') <> 'aal2') THEN
    RAISE EXCEPTION 'An active MFA-verified session is required' USING ERRCODE = '42501';
  END IF;

  IF _decision NOT IN ('approved', 'rejected') THEN
    RAISE EXCEPTION 'Invalid approval decision';
  END IF;

  SELECT * INTO v_req FROM public.crm_approval_requests WHERE id = _request_id FOR UPDATE;
  IF NOT FOUND OR v_req.status <> 'pending' THEN
    RAISE EXCEPTION 'Pending approval request not found';
  END IF;

  IF NOT (v_req.approver_user_id = auth.uid() OR public.crm_can_manage_shared_views(v_req.company_id)) THEN
    RAISE EXCEPTION 'You are not authorized to decide this approval request' USING ERRCODE = '42501';
  END IF;

  UPDATE public.crm_approval_requests
     SET status = _decision,
         decision_note = _note,
         decided_by = auth.uid(),
         decided_at = now()
   WHERE id = _request_id;

  INSERT INTO public.crm_in_app_notifications (company_id, recipient_user_id, title, body, route, category)
  VALUES (
    v_req.company_id,
    v_req.requested_by,
    'Approval ' || _decision,
    COALESCE(_note, 'Your CRM approval request was ' || _decision || '.'),
    CASE WHEN v_req.entity_type = 'deal' THEN '/app/crm/deals/' || v_req.entity_id::TEXT ELSE '/app/crm/leads/' || v_req.entity_id::TEXT END,
    'approval'
  );
END $$;

REVOKE ALL ON FUNCTION public.crm_decide_approval_request(UUID, TEXT, TEXT) FROM PUBLIC, anon;
GRANT EXECUTE ON FUNCTION public.crm_decide_approval_request(UUID, TEXT, TEXT) TO authenticated;

-- 8) Real Trigger-Backed Workflow Automation Engine (executes inside DB with recursion guard & run logging)
CREATE OR REPLACE FUNCTION public.crm_run_lead_workflows()
RETURNS TRIGGER
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = ''
AS $$
DECLARE
  v_event TEXT;
  v_wf public.crm_workflows%ROWTYPE;
  v_matched BOOLEAN;
  v_branch TEXT;
  v_actions JSONB;
  v_action JSONB;
  v_executed JSONB;
  v_owner UUID;
  v_cond JSONB;
  v_field_val TEXT;
  v_score INTEGER := 0;
  v_srule public.crm_scoring_rules%ROWTYPE;
  v_arule public.crm_assignment_rules%ROWTYPE;
BEGIN
  -- Guard against recursive trigger loops
  IF current_setting('tsflow.in_crm_workflow', true) = '1' THEN
    RETURN NEW;
  END IF;
  PERFORM set_config('tsflow.in_crm_workflow', '1', true);

  IF TG_OP = 'INSERT' THEN
    v_event := 'lead_created';
    -- Apply active assignment rules when no owner explicitly set
    IF NEW.assigned_user_id IS NULL THEN
      FOR v_arule IN
        SELECT * FROM public.crm_assignment_rules
        WHERE company_id = NEW.company_id AND module_key = 'leads' AND is_active = true
        ORDER BY priority ASC, created_at ASC
      LOOP
        IF v_arule.assign_to_user_id IS NOT NULL AND EXISTS (
          SELECT 1 FROM public.company_members m
          WHERE m.company_id = NEW.company_id AND m.user_id = v_arule.assign_to_user_id AND m.status = 'Active'
        ) THEN
          UPDATE public.crm_leads SET assigned_user_id = v_arule.assign_to_user_id WHERE id = NEW.id;
          NEW.assigned_user_id := v_arule.assign_to_user_id;
          EXIT;
        END IF;
      END LOOP;
    END IF;
  ELSIF NEW.status IS DISTINCT FROM OLD.status THEN
    v_event := 'lead_status_changed';
  ELSE
    v_event := 'lead_updated';
  END IF;

  -- Calculate deterministic lead score from active scoring rules
  FOR v_srule IN
    SELECT * FROM public.crm_scoring_rules
    WHERE company_id = NEW.company_id AND is_active = true
  LOOP
    v_field_val := CASE v_srule.field_key
      WHEN 'email' THEN NEW.email
      WHEN 'phone' THEN NEW.phone
      WHEN 'tin' THEN NEW.tin
      WHEN 'business_name' THEN NEW.business_name
      WHEN 'source' THEN NEW.source
      WHEN 'status' THEN NEW.status
      ELSE NULL
    END;
    IF (v_srule.operator = 'is_not_empty' AND NULLIF(btrim(COALESCE(v_field_val, '')), '') IS NOT NULL)
       OR (v_srule.operator = 'equals' AND lower(COALESCE(v_field_val, '')) = lower(COALESCE(v_srule.match_value, '')))
       OR (v_srule.operator = 'contains' AND COALESCE(v_field_val, '') ILIKE '%' || COALESCE(v_srule.match_value, '') || '%') THEN
      v_score := v_score + v_srule.score_delta;
    END IF;
  END LOOP;
  IF v_score IS DISTINCT FROM NEW.score THEN
    UPDATE public.crm_leads SET score = GREATEST(v_score, 0), score_updated_at = now() WHERE id = NEW.id;
  END IF;

  -- Execute matching active workflow rules
  FOR v_wf IN
    SELECT * FROM public.crm_workflows
    WHERE company_id = NEW.company_id AND is_active = true
      AND (trigger_event = v_event OR (TG_OP = 'UPDATE' AND trigger_event = 'lead_updated'))
  LOOP
    IF NOT v_wf.allow_reentry AND EXISTS (
      SELECT 1 FROM public.crm_workflow_runs
      WHERE workflow_id = v_wf.id AND entity_id = NEW.id AND status = 'succeeded'
    ) THEN
      CONTINUE;
    END IF;

    v_matched := true;
    v_executed := '[]'::JSONB;
    FOR v_cond IN SELECT * FROM jsonb_array_elements(COALESCE(v_wf.conditions, '[]'::JSONB)) LOOP
      v_field_val := CASE v_cond ->> 'field'
        WHEN 'source' THEN NEW.source
        WHEN 'status' THEN NEW.status
        WHEN 'email' THEN NEW.email
        WHEN 'business_name' THEN NEW.business_name
        ELSE NULL
      END;
      IF COALESCE(v_cond ->> 'operator', 'equals') = 'equals'
         AND lower(COALESCE(v_field_val, '')) <> lower(COALESCE(v_cond ->> 'value', '')) THEN
        v_matched := false;
      ELSIF (v_cond ->> 'operator') = 'contains'
         AND COALESCE(v_field_val, '') NOT ILIKE '%' || COALESCE(v_cond ->> 'value', '') || '%' THEN
        v_matched := false;
      END IF;
    END LOOP;

    v_branch := CASE WHEN v_matched THEN 'yes' ELSE 'no' END;
    v_actions := CASE
      WHEN jsonb_array_length(COALESCE(v_wf.branch_actions -> v_branch, '[]'::JSONB)) > 0 THEN v_wf.branch_actions -> v_branch
      WHEN v_matched THEN COALESCE(v_wf.actions, '[]'::JSONB)
      ELSE '[]'::JSONB
    END;

    BEGIN
      FOR v_action IN SELECT * FROM jsonb_array_elements(v_actions) LOOP
        IF (v_action ->> 'type') = 'assign_owner' AND (v_action ->> 'user_id') IS NOT NULL THEN
          v_owner := (v_action ->> 'user_id')::UUID;
          IF EXISTS (SELECT 1 FROM public.company_members m WHERE m.company_id = NEW.company_id AND m.user_id = v_owner AND m.status = 'Active') THEN
            UPDATE public.crm_leads SET assigned_user_id = v_owner WHERE id = NEW.id;
            NEW.assigned_user_id := v_owner;
            v_executed := v_executed || jsonb_build_array(jsonb_build_object('type', 'assign_owner', 'user_id', v_owner));
          END IF;
        ELSIF (v_action ->> 'type') = 'update_status' AND (v_action ->> 'value') IN ('New', 'Contacted', 'Qualified', 'Unqualified') THEN
          UPDATE public.crm_leads SET status = v_action ->> 'value' WHERE id = NEW.id AND status <> 'Converted';
          v_executed := v_executed || jsonb_build_array(jsonb_build_object('type', 'update_status', 'value', v_action ->> 'value'));
        ELSIF (v_action ->> 'type') = 'create_task' THEN
          INSERT INTO public.crm_activities (company_id, lead_id, assigned_user_id, activity_type, subject, details, due_at, created_by)
          VALUES (
            NEW.company_id, NEW.id, COALESCE(NEW.assigned_user_id, v_wf.created_by),
            'Task', COALESCE(NULLIF(v_action ->> 'subject', ''), 'Follow up: ' || COALESCE(NEW.business_name, NEW.full_name)),
            'Created automatically by workflow: ' || v_wf.name,
            now() + make_interval(days => COALESCE(v_wf.followup_delay_days, 3)),
            v_wf.created_by
          );
          v_executed := v_executed || jsonb_build_array(jsonb_build_object('type', 'create_task'));
        ELSIF (v_action ->> 'type') = 'notify_owner' AND NEW.assigned_user_id IS NOT NULL THEN
          INSERT INTO public.crm_in_app_notifications (company_id, recipient_user_id, title, body, route, category)
          VALUES (NEW.company_id, NEW.assigned_user_id, v_wf.name, COALESCE(NULLIF(v_action ->> 'message', ''), 'Lead updated: ' || NEW.full_name), '/app/crm/leads/' || NEW.id::TEXT, 'workflow');
          v_executed := v_executed || jsonb_build_array(jsonb_build_object('type', 'notify_owner'));
        END IF;
      END LOOP;

      IF v_wf.notify_owner AND NEW.assigned_user_id IS NOT NULL AND v_matched THEN
        INSERT INTO public.crm_in_app_notifications (company_id, recipient_user_id, title, body, route, category)
        VALUES (NEW.company_id, NEW.assigned_user_id, 'Workflow triggered: ' || v_wf.name, 'Matched lead ' || COALESCE(NEW.business_name, NEW.full_name), '/app/crm/leads/' || NEW.id::TEXT, 'workflow');
      END IF;

      IF v_wf.create_followup_if_no_response AND v_matched THEN
        INSERT INTO public.crm_activities (company_id, lead_id, assigned_user_id, activity_type, subject, details, due_at, created_by)
        VALUES (NEW.company_id, NEW.id, COALESCE(NEW.assigned_user_id, v_wf.created_by), 'Task', 'Follow up if no response: ' || COALESCE(NEW.business_name, NEW.full_name), 'Scheduled by workflow: ' || v_wf.name, now() + make_interval(days => v_wf.followup_delay_days), v_wf.created_by);
      END IF;

      INSERT INTO public.crm_workflow_runs (company_id, workflow_id, entity_type, entity_id, trigger_event, branch_taken, status, actions_executed)
      VALUES (NEW.company_id, v_wf.id, 'lead', NEW.id, v_event, v_branch, 'succeeded', v_executed);
    EXCEPTION WHEN OTHERS THEN
      INSERT INTO public.crm_workflow_runs (company_id, workflow_id, entity_type, entity_id, trigger_event, branch_taken, status, error_message)
      VALUES (NEW.company_id, v_wf.id, 'lead', NEW.id, v_event, v_branch, 'failed', SQLERRM);
    END;
  END LOOP;

  PERFORM set_config('tsflow.in_crm_workflow', '0', true);
  RETURN NEW;
END $$;

REVOKE ALL ON FUNCTION public.crm_run_lead_workflows() FROM PUBLIC, anon, authenticated;

DROP TRIGGER IF EXISTS crm_leads_run_workflows ON public.crm_leads;
CREATE TRIGGER crm_leads_run_workflows
  AFTER INSERT OR UPDATE ON public.crm_leads
  FOR EACH ROW EXECUTE FUNCTION public.crm_run_lead_workflows();

-- Deal workflow trigger
CREATE OR REPLACE FUNCTION public.crm_run_deal_workflows()
RETURNS TRIGGER
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = ''
AS $$
DECLARE
  v_event TEXT;
  v_wf public.crm_workflows%ROWTYPE;
BEGIN
  IF current_setting('tsflow.in_crm_workflow', true) = '1' THEN
    RETURN NEW;
  END IF;
  PERFORM set_config('tsflow.in_crm_workflow', '1', true);
  v_event := CASE WHEN TG_OP = 'INSERT' THEN 'deal_created' ELSE 'deal_stage_changed' END;
  IF TG_OP = 'UPDATE' AND NEW.stage_id IS NOT DISTINCT FROM OLD.stage_id THEN
    PERFORM set_config('tsflow.in_crm_workflow', '0', true);
    RETURN NEW;
  END IF;

  FOR v_wf IN
    SELECT * FROM public.crm_workflows
    WHERE company_id = NEW.company_id AND is_active = true AND trigger_event = v_event
  LOOP
    BEGIN
      IF v_wf.notify_owner THEN
        INSERT INTO public.crm_in_app_notifications (company_id, recipient_user_id, title, body, route, category)
        VALUES (NEW.company_id, NEW.owner_id, 'Workflow: ' || v_wf.name, 'Deal triggered: ' || NEW.title, '/app/crm/deals/' || NEW.id::TEXT, 'workflow');
      END IF;
      IF v_wf.create_followup_if_no_response THEN
        INSERT INTO public.crm_activities (company_id, deal_id, customer_id, contact_id, assigned_user_id, activity_type, subject, details, due_at, created_by)
        VALUES (NEW.company_id, NEW.id, NEW.account_id, NEW.contact_id, NEW.owner_id, 'Task', 'Follow up on deal: ' || NEW.title, 'Scheduled by workflow: ' || v_wf.name, now() + make_interval(days => v_wf.followup_delay_days), v_wf.created_by);
      END IF;
      INSERT INTO public.crm_workflow_runs (company_id, workflow_id, entity_type, entity_id, trigger_event, branch_taken, status, actions_executed)
      VALUES (NEW.company_id, v_wf.id, 'deal', NEW.id, v_event, 'yes', 'succeeded', '[]'::JSONB);
    EXCEPTION WHEN OTHERS THEN
      INSERT INTO public.crm_workflow_runs (company_id, workflow_id, entity_type, entity_id, trigger_event, branch_taken, status, error_message)
      VALUES (NEW.company_id, v_wf.id, 'deal', NEW.id, v_event, 'yes', 'failed', SQLERRM);
    END;
  END LOOP;

  PERFORM set_config('tsflow.in_crm_workflow', '0', true);
  RETURN NEW;
END $$;

REVOKE ALL ON FUNCTION public.crm_run_deal_workflows() FROM PUBLIC, anon, authenticated;

DROP TRIGGER IF EXISTS crm_deals_run_workflows ON public.crm_deals;
CREATE TRIGGER crm_deals_run_workflows
  AFTER INSERT OR UPDATE OF stage_id ON public.crm_deals
  FOR EACH ROW EXECUTE FUNCTION public.crm_run_deal_workflows();

-- 9) Settings audit triggers on new config tables
DROP TRIGGER IF EXISTS crm_settings_audit_workflows ON public.crm_workflows;
CREATE TRIGGER crm_settings_audit_workflows AFTER INSERT OR UPDATE OR DELETE ON public.crm_workflows
  FOR EACH ROW EXECUTE FUNCTION public.crm_audit_settings_change();
DROP TRIGGER IF EXISTS crm_settings_audit_assignment_rules ON public.crm_assignment_rules;
CREATE TRIGGER crm_settings_audit_assignment_rules AFTER INSERT OR UPDATE OR DELETE ON public.crm_assignment_rules
  FOR EACH ROW EXECUTE FUNCTION public.crm_audit_settings_change();
DROP TRIGGER IF EXISTS crm_settings_audit_webhooks ON public.crm_webhooks;
CREATE TRIGGER crm_settings_audit_webhooks AFTER INSERT OR UPDATE OR DELETE ON public.crm_webhooks
  FOR EACH ROW EXECUTE FUNCTION public.crm_audit_settings_change();
DROP TRIGGER IF EXISTS crm_settings_audit_api_tokens ON public.crm_api_tokens;
CREATE TRIGGER crm_settings_audit_api_tokens AFTER INSERT OR UPDATE OR DELETE ON public.crm_api_tokens
  FOR EACH ROW EXECUTE FUNCTION public.crm_audit_settings_change();
