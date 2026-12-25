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
  workflow_id UUID REFERENCES public.crm_workflows(id) ON DELETE CASCADE,
  assignment_rule_id UUID,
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
  target_url TEXT NOT NULL CHECK (char_length(btrim(target_url)) BETWEEN 12 AND 2048),
  event_types TEXT[] NOT NULL DEFAULT ARRAY[]::TEXT[],
  secret_hash TEXT,
  is_active BOOLEAN NOT NULL DEFAULT true,
  created_by UUID NOT NULL REFERENCES auth.users(id),
  created_at TIMESTAMPTZ NOT NULL DEFAULT now()
);

CREATE OR REPLACE FUNCTION public.crm_validate_webhook_target_url()
RETURNS TRIGGER
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = ''
AS $$
DECLARE
  v_url TEXT := btrim(COALESCE(NEW.target_url, ''));
  v_rest TEXT;
  v_authority TEXT;
  v_host TEXT;
  v_octets TEXT[];
  v_a INTEGER;
  v_b INTEGER;
  v_c INTEGER;
  v_d INTEGER;
BEGIN
  IF v_url !~ '^https://' OR v_url ~ '[[:space:]]' THEN
    RAISE EXCEPTION 'Webhook URL must be a valid https:// URL without whitespace';
  END IF;

  v_rest := substring(v_url FROM 9);
  v_authority := split_part(split_part(split_part(v_rest, '/', 1), '?', 1), '#', 1);
  IF v_authority = '' OR v_authority LIKE '%@%' THEN
    RAISE EXCEPTION 'Webhook URL must not contain embedded credentials or an empty host';
  END IF;

  IF v_authority LIKE '[%' THEN
    IF position(']' IN v_authority) = 0 THEN
      RAISE EXCEPTION 'Invalid IPv6 host in webhook URL';
    END IF;
    v_host := lower(substring(v_authority FROM 2 FOR position(']' IN v_authority) - 2));
    IF v_host IN ('::', '::1')
       OR v_host ~ '^fe[89ab][0-9a-f]:'
       OR v_host ~ '^f[cd][0-9a-f]{2}:'
       OR v_host ~ '^ff[0-9a-f]{2}:'
       OR v_host ~ '^::ffff:'
       OR v_host ~ '^2001:db8:' THEN
      RAISE EXCEPTION 'Webhook URL cannot target loopback, private, link-local, or reserved IPv6 addresses' USING ERRCODE = '42501';
    END IF;
  ELSE
    v_host := lower(rtrim(split_part(v_authority, ':', 1), '.'));
    IF v_host = ''
       OR v_host IN ('localhost', 'localhost.localdomain', 'ip6-localhost', 'ip6-loopback', 'metadata', 'metadata.google.internal')
       OR v_host ~ '\.(local|internal|localhost|arpa)$' THEN
      RAISE EXCEPTION 'Webhook URL cannot target localhost or internal hostnames' USING ERRCODE = '42501';
    END IF;

    IF v_host ~ '^[0-9]+\.[0-9]+\.[0-9]+\.[0-9]+$' THEN
      v_octets := string_to_array(v_host, '.');
      v_a := v_octets[1]::INTEGER;
      v_b := v_octets[2]::INTEGER;
      v_c := v_octets[3]::INTEGER;
      v_d := v_octets[4]::INTEGER;
      IF v_a > 255 OR v_b > 255 OR v_c > 255 OR v_d > 255 THEN
        RAISE EXCEPTION 'Invalid IPv4 address in webhook URL';
      END IF;
      IF v_a = 0
         OR v_a = 10
         OR (v_a = 100 AND v_b BETWEEN 64 AND 127)
         OR v_a = 127
         OR (v_a = 169 AND v_b = 254)
         OR (v_a = 172 AND v_b BETWEEN 16 AND 31)
         OR (v_a = 192 AND v_b = 168)
         OR (v_a = 192 AND v_b = 0 AND v_c IN (0, 2))
         OR (v_a = 198 AND v_b IN (18, 19))
         OR (v_a = 198 AND v_b = 51 AND v_c = 100)
         OR (v_a = 203 AND v_b = 0 AND v_c = 113)
         OR v_a >= 224 THEN
        RAISE EXCEPTION 'Webhook URL cannot target loopback, private, CGNAT, or link-local IPv4 addresses' USING ERRCODE = '42501';
      END IF;
    ELSIF position('.' IN v_host) = 0 THEN
      RAISE EXCEPTION 'Webhook URL must use a public fully-qualified domain name';
    END IF;
  END IF;

  NEW.target_url := v_url;
  RETURN NEW;
END $$;

DROP TRIGGER IF EXISTS crm_webhooks_validate_url ON public.crm_webhooks;
CREATE TRIGGER crm_webhooks_validate_url
  BEFORE INSERT OR UPDATE OF target_url ON public.crm_webhooks
  FOR EACH ROW EXECUTE FUNCTION public.crm_validate_webhook_target_url();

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

-- Grants (never expose secret_hash / token_hash directly to browser selects via explicit column grants)
GRANT SELECT, INSERT, UPDATE, DELETE ON TABLE
  public.crm_workflows, public.crm_assignment_rules,
  public.crm_scoring_rules, public.crm_approval_processes,
  public.crm_import_jobs, public.crm_recycle_bin, public.crm_retention_policies,
  public.crm_org_variables, public.crm_webforms, public.crm_channel_connections
TO authenticated, service_role;

-- In-app notifications: clients can read, mark read, or delete their own; only server/triggers/RPCs insert
GRANT SELECT, DELETE ON TABLE public.crm_in_app_notifications TO authenticated;
GRANT UPDATE (is_read) ON TABLE public.crm_in_app_notifications TO authenticated;
GRANT ALL ON TABLE public.crm_in_app_notifications TO service_role;

-- Approval requests: clients can select and create; decisions must go through crm_decide_approval_request
GRANT SELECT, INSERT ON TABLE public.crm_approval_requests TO authenticated;
GRANT ALL ON TABLE public.crm_approval_requests TO service_role;

GRANT SELECT ON TABLE public.crm_workflow_runs, public.crm_webhook_deliveries TO authenticated;
GRANT INSERT ON TABLE public.crm_workflow_runs, public.crm_webhook_deliveries TO service_role;

GRANT SELECT (id, company_id, name, target_url, event_types, is_active, created_by, created_at)
  ON TABLE public.crm_webhooks TO authenticated;
GRANT INSERT (company_id, name, target_url, event_types, is_active, created_by),
      UPDATE (name, target_url, event_types, is_active),
      DELETE
  ON TABLE public.crm_webhooks TO authenticated;
GRANT ALL ON TABLE public.crm_webhooks TO service_role;

-- API tokens: token_hash is never readable or directly writable by authenticated clients; use RPCs
GRANT SELECT (id, company_id, name, token_prefix, scopes, expires_at, revoked_at, created_by, created_at)
  ON TABLE public.crm_api_tokens TO authenticated;
GRANT DELETE ON TABLE public.crm_api_tokens TO authenticated;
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

-- 7) Server-side Approval Validation & Decision RPC + API Token RPCs
CREATE OR REPLACE FUNCTION public.crm_validate_approval_request_insert()
RETURNS TRIGGER
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = ''
AS $$
BEGIN
  IF NEW.entity_type = 'deal' AND NOT EXISTS (
    SELECT 1 FROM public.crm_deals d WHERE d.id = NEW.entity_id AND d.company_id = NEW.company_id
  ) THEN
    RAISE EXCEPTION 'Approval target deal does not belong to this company' USING ERRCODE = '42501';
  ELSIF NEW.entity_type = 'lead' AND NOT EXISTS (
    SELECT 1 FROM public.crm_leads l WHERE l.id = NEW.entity_id AND l.company_id = NEW.company_id
  ) THEN
    RAISE EXCEPTION 'Approval target lead does not belong to this company' USING ERRCODE = '42501';
  END IF;

  IF NEW.approver_user_id IS NOT NULL AND NOT EXISTS (
    SELECT 1 FROM public.company_members m
    WHERE m.company_id = NEW.company_id AND m.user_id = NEW.approver_user_id AND m.status = 'Active'
  ) THEN
    RAISE EXCEPTION 'Approver must be an active member of this company' USING ERRCODE = '42501';
  END IF;

  IF NEW.process_id IS NOT NULL AND NOT EXISTS (
    SELECT 1 FROM public.crm_approval_processes p
    WHERE p.id = NEW.process_id AND p.company_id = NEW.company_id
  ) THEN
    RAISE EXCEPTION 'Approval process does not belong to this company' USING ERRCODE = '42501';
  END IF;

  RETURN NEW;
END $$;

DROP TRIGGER IF EXISTS crm_approval_requests_validate_insert ON public.crm_approval_requests;
CREATE TRIGGER crm_approval_requests_validate_insert
  BEFORE INSERT ON public.crm_approval_requests
  FOR EACH ROW EXECUTE FUNCTION public.crm_validate_approval_request_insert();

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

  IF v_req.requested_by = auth.uid() AND NOT public.crm_is_company_admin(v_req.company_id) THEN
    RAISE EXCEPTION 'Requesters cannot approve or reject their own approval requests' USING ERRCODE = '42501';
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

-- Server-side API Token creation & revocation RPCs (hashes never leave the server)
CREATE OR REPLACE FUNCTION public.crm_create_api_token(
  _company_id UUID,
  _name TEXT,
  _scopes TEXT[] DEFAULT ARRAY['crm.read']::TEXT[],
  _expires_at TIMESTAMPTZ DEFAULT NULL
)
RETURNS TABLE (
  id UUID,
  token_prefix TEXT,
  raw_token TEXT
)
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = ''
AS $$
DECLARE
  v_uid UUID := auth.uid();
  v_raw TEXT;
  v_hash TEXT;
  v_prefix TEXT;
  v_id UUID;
  v_scopes TEXT[];
BEGIN
  IF v_uid IS NULL
     OR NOT private.current_authenticated_session_is_active(v_uid)
     OR (private.user_mfa_needs_aal2(v_uid) AND COALESCE(auth.jwt() ->> 'aal', '') <> 'aal2') THEN
    RAISE EXCEPTION 'An active MFA-verified session is required' USING ERRCODE = '42501';
  END IF;

  IF NOT public.crm_can_manage_shared_views(_company_id) THEN
    RAISE EXCEPTION 'Only CRM administrators can create API tokens' USING ERRCODE = '42501';
  END IF;

  IF char_length(btrim(COALESCE(_name, ''))) < 2 THEN
    RAISE EXCEPTION 'Token name must be at least 2 characters';
  END IF;

  v_scopes := COALESCE(NULLIF(_scopes, ARRAY[]::TEXT[]), ARRAY['crm.read']::TEXT[]);
  v_raw := 'tsf_' || replace(gen_random_uuid()::TEXT, '-', '') || replace(gen_random_uuid()::TEXT, '-', '');
  v_prefix := left(v_raw, 12);
  v_hash := encode(sha256(convert_to(v_raw, 'UTF8')), 'hex');

  INSERT INTO public.crm_api_tokens (company_id, name, token_prefix, token_hash, scopes, expires_at, created_by)
  VALUES (_company_id, btrim(_name), v_prefix, v_hash, v_scopes, _expires_at, v_uid)
  RETURNING crm_api_tokens.id INTO v_id;

  RETURN QUERY SELECT v_id, v_prefix, v_raw;
END $$;

REVOKE ALL ON FUNCTION public.crm_create_api_token(UUID, TEXT, TEXT[], TIMESTAMPTZ) FROM PUBLIC, anon;
GRANT EXECUTE ON FUNCTION public.crm_create_api_token(UUID, TEXT, TEXT[], TIMESTAMPTZ) TO authenticated;

CREATE OR REPLACE FUNCTION public.crm_revoke_api_token(
  _company_id UUID,
  _token_id UUID
)
RETURNS VOID
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = ''
AS $$
DECLARE
  v_uid UUID := auth.uid();
BEGIN
  IF v_uid IS NULL
     OR NOT private.current_authenticated_session_is_active(v_uid)
     OR (private.user_mfa_needs_aal2(v_uid) AND COALESCE(auth.jwt() ->> 'aal', '') <> 'aal2') THEN
    RAISE EXCEPTION 'An active MFA-verified session is required' USING ERRCODE = '42501';
  END IF;

  IF NOT public.crm_can_manage_shared_views(_company_id) THEN
    RAISE EXCEPTION 'Only CRM administrators can revoke API tokens' USING ERRCODE = '42501';
  END IF;

  UPDATE public.crm_api_tokens
     SET revoked_at = COALESCE(revoked_at, now())
   WHERE id = _token_id AND company_id = _company_id;

  IF NOT FOUND THEN
    RAISE EXCEPTION 'API token not found';
  END IF;
END $$;

REVOKE ALL ON FUNCTION public.crm_revoke_api_token(UUID, UUID) FROM PUBLIC, anon;
GRANT EXECUTE ON FUNCTION public.crm_revoke_api_token(UUID, UUID) TO authenticated;

-- Validation triggers for assignment rules, approval processes, and workflows
CREATE OR REPLACE FUNCTION public.crm_validate_assignment_rule()
RETURNS TRIGGER
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = ''
AS $$
DECLARE
  v_perm TEXT;
BEGIN
  v_perm := CASE NEW.module_key
    WHEN 'leads' THEN 'crm.leads.write'
    WHEN 'contacts' THEN 'crm.contacts.write'
    WHEN 'deals' THEN 'crm.deals.write'
    ELSE NULL
  END;

  IF NEW.assign_to_user_id IS NULL THEN
    RAISE EXCEPTION 'Assignment rule must specify a destination user';
  END IF;

  IF NOT EXISTS (
    SELECT 1 FROM public.company_members m
    WHERE m.company_id = NEW.company_id AND m.user_id = NEW.assign_to_user_id AND m.status = 'Active'
  ) THEN
    RAISE EXCEPTION 'Assignment target user must be an active member of this company' USING ERRCODE = '42501';
  END IF;

  IF NOT public.crm_is_eligible_crm_owner(NEW.company_id, NEW.assign_to_user_id, v_perm) THEN
    RAISE EXCEPTION 'Assignment target user does not have CRM write eligibility for %', NEW.module_key USING ERRCODE = '42501';
  END IF;

  IF NEW.conditions IS NOT NULL AND jsonb_typeof(NEW.conditions) <> 'array' THEN
    RAISE EXCEPTION 'Assignment rule conditions must be a JSON array';
  END IF;

  NEW.updated_at := now();
  RETURN NEW;
END $$;

DROP TRIGGER IF EXISTS crm_assignment_rules_validate ON public.crm_assignment_rules;
CREATE TRIGGER crm_assignment_rules_validate
  BEFORE INSERT OR UPDATE ON public.crm_assignment_rules
  FOR EACH ROW EXECUTE FUNCTION public.crm_validate_assignment_rule();

CREATE OR REPLACE FUNCTION public.crm_validate_approval_process()
RETURNS TRIGGER
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = ''
AS $$
BEGIN
  IF NEW.approver_user_id IS NOT NULL AND NOT EXISTS (
    SELECT 1 FROM public.company_members m
    WHERE m.company_id = NEW.company_id AND m.user_id = NEW.approver_user_id AND m.status = 'Active'
  ) THEN
    RAISE EXCEPTION 'Approval process approver must be an active member of this company' USING ERRCODE = '42501';
  END IF;
  RETURN NEW;
END $$;

DROP TRIGGER IF EXISTS crm_approval_processes_validate ON public.crm_approval_processes;
CREATE TRIGGER crm_approval_processes_validate
  BEFORE INSERT OR UPDATE ON public.crm_approval_processes
  FOR EACH ROW EXECUTE FUNCTION public.crm_validate_approval_process();

CREATE OR REPLACE FUNCTION public.crm_validate_workflow_before_save()
RETURNS TRIGGER
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = ''
AS $$
DECLARE
  v_has_action BOOLEAN := false;
  v_action JSONB;
  v_owner UUID;
BEGIN
  IF NEW.conditions IS NOT NULL AND jsonb_typeof(NEW.conditions) <> 'array' THEN
    RAISE EXCEPTION 'Workflow conditions must be a JSON array';
  END IF;

  IF NEW.actions IS NOT NULL AND jsonb_typeof(NEW.actions) <> 'array' THEN
    RAISE EXCEPTION 'Workflow actions must be a JSON array';
  END IF;

  IF NEW.is_active THEN
    v_has_action :=
      jsonb_array_length(COALESCE(NEW.actions, '[]'::JSONB)) > 0
      OR jsonb_array_length(COALESCE(NEW.branch_actions -> 'yes', '[]'::JSONB)) > 0
      OR jsonb_array_length(COALESCE(NEW.branch_actions -> 'no', '[]'::JSONB)) > 0
      OR COALESCE(NEW.notify_owner, false)
      OR COALESCE(NEW.create_followup_if_no_response, false);

    IF NOT v_has_action THEN
      RAISE EXCEPTION 'Active workflows must configure at least one action or notification';
    END IF;

    FOR v_action IN
      SELECT value FROM jsonb_array_elements(
        COALESCE(NEW.actions, '[]'::JSONB)
        || COALESCE(NEW.branch_actions -> 'yes', '[]'::JSONB)
        || COALESCE(NEW.branch_actions -> 'no', '[]'::JSONB)
      )
    LOOP
      IF (v_action ->> 'type') = 'assign_owner' THEN
        IF NULLIF(btrim(COALESCE(v_action ->> 'user_id', '')), '') IS NULL THEN
          RAISE EXCEPTION 'assign_owner workflow action requires a user_id';
        END IF;
        v_owner := (v_action ->> 'user_id')::UUID;
        IF NOT EXISTS (
          SELECT 1 FROM public.company_members m
          WHERE m.company_id = NEW.company_id AND m.user_id = v_owner AND m.status = 'Active'
        ) THEN
          RAISE EXCEPTION 'Workflow assign_owner user must be an active member of this company' USING ERRCODE = '42501';
        END IF;
      END IF;
    END LOOP;
  END IF;

  NEW.updated_at := now();
  RETURN NEW;
END $$;

DROP TRIGGER IF EXISTS crm_workflows_validate_before_save ON public.crm_workflows;
CREATE TRIGGER crm_workflows_validate_before_save
  BEFORE INSERT OR UPDATE ON public.crm_workflows
  FOR EACH ROW EXECUTE FUNCTION public.crm_validate_workflow_before_save();

-- 8) Shared Condition Evaluator, Assignment Engine & Trigger-Backed Workflow Automation Engine
CREATE OR REPLACE FUNCTION private.crm_eval_workflow_conditions(
  _conditions JSONB,
  _record JSONB
)
RETURNS BOOLEAN
LANGUAGE plpgsql
STABLE
SECURITY DEFINER
SET search_path = ''
AS $$
DECLARE
  v_cond JSONB;
  v_field TEXT;
  v_op TEXT;
  v_target TEXT;
  v_actual TEXT;
BEGIN
  IF _conditions IS NULL OR jsonb_typeof(_conditions) <> 'array' OR jsonb_array_length(_conditions) = 0 THEN
    RETURN true;
  END IF;

  FOR v_cond IN SELECT * FROM jsonb_array_elements(_conditions) LOOP
    v_field := btrim(COALESCE(v_cond ->> 'field', ''));
    IF v_field = '' THEN
      CONTINUE;
    END IF;
    v_op := COALESCE(NULLIF(v_cond ->> 'operator', ''), 'equals');
    v_target := COALESCE(v_cond ->> 'value', '');
    v_actual := _record ->> v_field;

    IF v_op = 'is_empty' THEN
      IF NULLIF(btrim(COALESCE(v_actual, '')), '') IS NOT NULL THEN RETURN false; END IF;
    ELSIF v_op = 'is_not_empty' THEN
      IF NULLIF(btrim(COALESCE(v_actual, '')), '') IS NULL THEN RETURN false; END IF;
    ELSIF v_op = 'equals' THEN
      IF lower(COALESCE(v_actual, '')) <> lower(v_target) THEN RETURN false; END IF;
    ELSIF v_op = 'not_equals' THEN
      IF lower(COALESCE(v_actual, '')) = lower(v_target) THEN RETURN false; END IF;
    ELSIF v_op = 'contains' THEN
      IF COALESCE(v_actual, '') NOT ILIKE '%' || v_target || '%' THEN RETURN false; END IF;
    ELSIF v_op = 'not_contains' THEN
      IF COALESCE(v_actual, '') ILIKE '%' || v_target || '%' THEN RETURN false; END IF;
    ELSIF v_op IN ('gt', 'gte', 'lt', 'lte') THEN
      IF v_actual IS NULL OR btrim(v_actual) = '' OR btrim(v_target) = '' THEN
        RETURN false;
      END IF;
      IF v_actual ~ '^-?[0-9]+(\.[0-9]+)?$' AND v_target ~ '^-?[0-9]+(\.[0-9]+)?$' THEN
        IF v_op = 'gt' AND NOT (v_actual::NUMERIC > v_target::NUMERIC) THEN RETURN false; END IF;
        IF v_op = 'gte' AND NOT (v_actual::NUMERIC >= v_target::NUMERIC) THEN RETURN false; END IF;
        IF v_op = 'lt' AND NOT (v_actual::NUMERIC < v_target::NUMERIC) THEN RETURN false; END IF;
        IF v_op = 'lte' AND NOT (v_actual::NUMERIC <= v_target::NUMERIC) THEN RETURN false; END IF;
      ELSE
        IF v_op = 'gt' AND NOT (v_actual > v_target) THEN RETURN false; END IF;
        IF v_op = 'gte' AND NOT (v_actual >= v_target) THEN RETURN false; END IF;
        IF v_op = 'lt' AND NOT (v_actual < v_target) THEN RETURN false; END IF;
        IF v_op = 'lte' AND NOT (v_actual <= v_target) THEN RETURN false; END IF;
      END IF;
    END IF;
  END LOOP;

  RETURN true;
END $$;

REVOKE ALL ON FUNCTION private.crm_eval_workflow_conditions(JSONB, JSONB) FROM PUBLIC, anon, authenticated;

CREATE OR REPLACE FUNCTION private.crm_apply_assignment_rule(
  _company_id UUID,
  _module_key TEXT,
  _record_id UUID,
  _record JSONB,
  _actor_id UUID
)
RETURNS UUID
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = ''
AS $$
DECLARE
  v_arule public.crm_assignment_rules%ROWTYPE;
  v_perm TEXT;
  v_entity_type TEXT;
  v_route TEXT;
BEGIN
  v_perm := CASE _module_key
    WHEN 'leads' THEN 'crm.leads.write'
    WHEN 'contacts' THEN 'crm.contacts.write'
    WHEN 'deals' THEN 'crm.deals.write'
    ELSE 'crm.leads.write'
  END;
  v_entity_type := CASE _module_key
    WHEN 'leads' THEN 'lead'
    WHEN 'contacts' THEN 'contact'
    ELSE 'deal'
  END;
  v_route := '/app/crm/' || _module_key || '/' || _record_id::TEXT;

  FOR v_arule IN
    SELECT * FROM public.crm_assignment_rules
    WHERE company_id = _company_id AND module_key = _module_key AND is_active = true
    ORDER BY priority ASC, created_at ASC, id ASC
  LOOP
    IF NOT private.crm_eval_workflow_conditions(v_arule.conditions, _record) THEN
      CONTINUE;
    END IF;

    IF v_arule.assign_to_user_id IS NULL
       OR NOT EXISTS (
         SELECT 1 FROM public.company_members m
         WHERE m.company_id = _company_id AND m.user_id = v_arule.assign_to_user_id AND m.status = 'Active'
       )
       OR NOT public.crm_is_eligible_crm_owner(_company_id, v_arule.assign_to_user_id, v_perm) THEN
      INSERT INTO public.crm_workflow_runs (company_id, assignment_rule_id, entity_type, entity_id, trigger_event, branch_taken, status, error_message)
      VALUES (_company_id, v_arule.id, v_entity_type, _record_id, 'assignment_rule', 'default', 'failed', 'Destination user is not an active eligible CRM owner in this company');

      IF COALESCE(_actor_id, v_arule.created_by) IS NOT NULL THEN
        INSERT INTO public.crm_in_app_notifications (company_id, recipient_user_id, title, body, route, category)
        VALUES (_company_id, COALESCE(_actor_id, v_arule.created_by), 'Assignment rule failed: ' || v_arule.name, 'Destination user is inactive or ineligible for ' || _module_key || '.', v_route, 'workflow');
      END IF;
      RETURN NULL;
    END IF;

    BEGIN
      IF _module_key = 'leads' THEN
        UPDATE public.crm_leads SET assigned_user_id = v_arule.assign_to_user_id WHERE id = _record_id AND company_id = _company_id;
      ELSIF _module_key = 'contacts' THEN
        UPDATE public.crm_contacts SET assigned_user_id = v_arule.assign_to_user_id WHERE id = _record_id AND company_id = _company_id;
      ELSIF _module_key = 'deals' THEN
        UPDATE public.crm_deals SET owner_id = v_arule.assign_to_user_id WHERE id = _record_id AND company_id = _company_id;
      END IF;

      INSERT INTO public.crm_workflow_runs (company_id, assignment_rule_id, entity_type, entity_id, trigger_event, branch_taken, status, actions_executed)
      VALUES (_company_id, v_arule.id, v_entity_type, _record_id, 'assignment_rule', 'yes', 'succeeded', jsonb_build_array(jsonb_build_object('type', 'assign_owner', 'user_id', v_arule.assign_to_user_id)));

      RETURN v_arule.assign_to_user_id;
    EXCEPTION WHEN OTHERS THEN
      INSERT INTO public.crm_workflow_runs (company_id, assignment_rule_id, entity_type, entity_id, trigger_event, branch_taken, status, error_message)
      VALUES (_company_id, v_arule.id, v_entity_type, _record_id, 'assignment_rule', 'yes', 'failed', SQLERRM);

      IF COALESCE(_actor_id, v_arule.created_by) IS NOT NULL THEN
        INSERT INTO public.crm_in_app_notifications (company_id, recipient_user_id, title, body, route, category)
        VALUES (_company_id, COALESCE(_actor_id, v_arule.created_by), 'Assignment rule failed: ' || v_arule.name, SQLERRM, v_route, 'workflow');
      END IF;
      RETURN NULL;
    END;
  END LOOP;

  RETURN NULL;
END $$;

REVOKE ALL ON FUNCTION private.crm_apply_assignment_rule(UUID, TEXT, UUID, JSONB, UUID) FROM PUBLIC, anon, authenticated;

-- Lead workflow trigger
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
  v_assigned UUID;
  v_field_val TEXT;
  v_score INTEGER := 0;
  v_srule public.crm_scoring_rules%ROWTYPE;
BEGIN
  IF current_setting('tsflow.in_crm_workflow', true) = '1' THEN
    RETURN NEW;
  END IF;
  PERFORM set_config('tsflow.in_crm_workflow', '1', true);

  BEGIN
    IF TG_OP = 'INSERT' THEN
      v_event := 'lead_created';
      IF NEW.assigned_user_id IS NULL THEN
        v_assigned := private.crm_apply_assignment_rule(NEW.company_id, 'leads', NEW.id, to_jsonb(NEW), NEW.created_by);
        IF v_assigned IS NOT NULL THEN
          NEW.assigned_user_id := v_assigned;
        END IF;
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
    IF GREATEST(v_score, 0) IS DISTINCT FROM NEW.score THEN
      UPDATE public.crm_leads SET score = GREATEST(v_score, 0), score_updated_at = now() WHERE id = NEW.id;
      NEW.score := GREATEST(v_score, 0);
    END IF;

    FOR v_wf IN
      SELECT * FROM public.crm_workflows
      WHERE company_id = NEW.company_id AND is_active = true
        AND (trigger_event = v_event OR (TG_OP = 'UPDATE' AND trigger_event = 'lead_updated'))
      ORDER BY created_at ASC, id ASC
    LOOP
      IF NOT v_wf.allow_reentry AND EXISTS (
        SELECT 1 FROM public.crm_workflow_runs
        WHERE company_id = NEW.company_id AND workflow_id = v_wf.id AND entity_id = NEW.id AND status = 'succeeded'
      ) THEN
        CONTINUE;
      END IF;

      v_matched := private.crm_eval_workflow_conditions(v_wf.conditions, to_jsonb(NEW));
      v_executed := '[]'::JSONB;
      v_branch := CASE WHEN v_matched THEN 'yes' ELSE 'no' END;
      v_actions := CASE
        WHEN jsonb_array_length(COALESCE(v_wf.branch_actions -> v_branch, '[]'::JSONB)) > 0 THEN v_wf.branch_actions -> v_branch
        WHEN v_matched THEN COALESCE(v_wf.actions, '[]'::JSONB)
        ELSE '[]'::JSONB
      END;

      BEGIN
        FOR v_action IN SELECT * FROM jsonb_array_elements(v_actions) LOOP
          IF (v_action ->> 'type') = 'assign_owner' AND NULLIF(btrim(COALESCE(v_action ->> 'user_id', '')), '') IS NOT NULL THEN
            v_owner := (v_action ->> 'user_id')::UUID;
            IF NOT EXISTS (SELECT 1 FROM public.company_members m WHERE m.company_id = NEW.company_id AND m.user_id = v_owner AND m.status = 'Active')
               OR NOT public.crm_is_eligible_crm_owner(NEW.company_id, v_owner, 'crm.leads.write') THEN
              RAISE EXCEPTION 'Target owner is not an active eligible CRM lead owner in this company';
            END IF;
            UPDATE public.crm_leads SET assigned_user_id = v_owner WHERE id = NEW.id;
            NEW.assigned_user_id := v_owner;
            v_executed := v_executed || jsonb_build_array(jsonb_build_object('type', 'assign_owner', 'user_id', v_owner));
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
  EXCEPTION WHEN OTHERS THEN
    PERFORM set_config('tsflow.in_crm_workflow', '0', true);
    RAISE;
  END;

  PERFORM set_config('tsflow.in_crm_workflow', '0', true);
  RETURN NEW;
END $$;

REVOKE ALL ON FUNCTION public.crm_run_lead_workflows() FROM PUBLIC, anon, authenticated;

DROP TRIGGER IF EXISTS crm_leads_run_workflows ON public.crm_leads;
CREATE TRIGGER crm_leads_run_workflows
  AFTER INSERT OR UPDATE ON public.crm_leads
  FOR EACH ROW EXECUTE FUNCTION public.crm_run_lead_workflows();

-- Contact workflow trigger (supports contact_created and contact assignment rules)
CREATE OR REPLACE FUNCTION public.crm_run_contact_workflows()
RETURNS TRIGGER
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = ''
AS $$
DECLARE
  v_wf public.crm_workflows%ROWTYPE;
  v_matched BOOLEAN;
  v_branch TEXT;
  v_actions JSONB;
  v_action JSONB;
  v_executed JSONB;
  v_owner UUID;
  v_assigned UUID;
BEGIN
  IF current_setting('tsflow.in_crm_workflow', true) = '1' THEN
    RETURN NEW;
  END IF;
  PERFORM set_config('tsflow.in_crm_workflow', '1', true);

  BEGIN
    IF NEW.assigned_user_id IS NULL THEN
      v_assigned := private.crm_apply_assignment_rule(NEW.company_id, 'contacts', NEW.id, to_jsonb(NEW), NEW.created_by);
      IF v_assigned IS NOT NULL THEN
        NEW.assigned_user_id := v_assigned;
      END IF;
    END IF;

    FOR v_wf IN
      SELECT * FROM public.crm_workflows
      WHERE company_id = NEW.company_id AND is_active = true AND trigger_event = 'contact_created'
      ORDER BY created_at ASC, id ASC
    LOOP
      IF NOT v_wf.allow_reentry AND EXISTS (
        SELECT 1 FROM public.crm_workflow_runs
        WHERE company_id = NEW.company_id AND workflow_id = v_wf.id AND entity_id = NEW.id AND status = 'succeeded'
      ) THEN
        CONTINUE;
      END IF;

      v_matched := private.crm_eval_workflow_conditions(v_wf.conditions, to_jsonb(NEW));
      v_executed := '[]'::JSONB;
      v_branch := CASE WHEN v_matched THEN 'yes' ELSE 'no' END;
      v_actions := CASE
        WHEN jsonb_array_length(COALESCE(v_wf.branch_actions -> v_branch, '[]'::JSONB)) > 0 THEN v_wf.branch_actions -> v_branch
        WHEN v_matched THEN COALESCE(v_wf.actions, '[]'::JSONB)
        ELSE '[]'::JSONB
      END;

      BEGIN
        FOR v_action IN SELECT * FROM jsonb_array_elements(v_actions) LOOP
          IF (v_action ->> 'type') = 'assign_owner' AND NULLIF(btrim(COALESCE(v_action ->> 'user_id', '')), '') IS NOT NULL THEN
            v_owner := (v_action ->> 'user_id')::UUID;
            IF NOT EXISTS (SELECT 1 FROM public.company_members m WHERE m.company_id = NEW.company_id AND m.user_id = v_owner AND m.status = 'Active')
               OR NOT public.crm_is_eligible_crm_owner(NEW.company_id, v_owner, 'crm.contacts.write') THEN
              RAISE EXCEPTION 'Target owner is not an active eligible CRM contact owner in this company';
            END IF;
            UPDATE public.crm_contacts SET assigned_user_id = v_owner WHERE id = NEW.id;
            NEW.assigned_user_id := v_owner;
            v_executed := v_executed || jsonb_build_array(jsonb_build_object('type', 'assign_owner', 'user_id', v_owner));
          ELSIF (v_action ->> 'type') = 'create_task' THEN
            INSERT INTO public.crm_activities (company_id, contact_id, customer_id, assigned_user_id, activity_type, subject, details, due_at, created_by)
            VALUES (
              NEW.company_id, NEW.id, NEW.customer_id, COALESCE(NEW.assigned_user_id, v_wf.created_by),
              'Task', COALESCE(NULLIF(v_action ->> 'subject', ''), 'Follow up with contact: ' || NEW.full_name),
              'Created automatically by workflow: ' || v_wf.name,
              now() + make_interval(days => COALESCE(v_wf.followup_delay_days, 3)),
              v_wf.created_by
            );
            v_executed := v_executed || jsonb_build_array(jsonb_build_object('type', 'create_task'));
          ELSIF (v_action ->> 'type') = 'notify_owner' AND NEW.assigned_user_id IS NOT NULL THEN
            INSERT INTO public.crm_in_app_notifications (company_id, recipient_user_id, title, body, route, category)
            VALUES (NEW.company_id, NEW.assigned_user_id, v_wf.name, COALESCE(NULLIF(v_action ->> 'message', ''), 'New contact: ' || NEW.full_name), '/app/crm/contacts/' || NEW.id::TEXT, 'workflow');
            v_executed := v_executed || jsonb_build_array(jsonb_build_object('type', 'notify_owner'));
          END IF;
        END LOOP;

        IF v_wf.notify_owner AND NEW.assigned_user_id IS NOT NULL AND v_matched THEN
          INSERT INTO public.crm_in_app_notifications (company_id, recipient_user_id, title, body, route, category)
          VALUES (NEW.company_id, NEW.assigned_user_id, 'Workflow triggered: ' || v_wf.name, 'New contact ' || NEW.full_name, '/app/crm/contacts/' || NEW.id::TEXT, 'workflow');
        END IF;

        IF v_wf.create_followup_if_no_response AND v_matched THEN
          INSERT INTO public.crm_activities (company_id, contact_id, customer_id, assigned_user_id, activity_type, subject, details, due_at, created_by)
          VALUES (NEW.company_id, NEW.id, NEW.customer_id, COALESCE(NEW.assigned_user_id, v_wf.created_by), 'Task', 'Follow up with contact: ' || NEW.full_name, 'Scheduled by workflow: ' || v_wf.name, now() + make_interval(days => v_wf.followup_delay_days), v_wf.created_by);
        END IF;

        INSERT INTO public.crm_workflow_runs (company_id, workflow_id, entity_type, entity_id, trigger_event, branch_taken, status, actions_executed)
        VALUES (NEW.company_id, v_wf.id, 'contact', NEW.id, 'contact_created', v_branch, 'succeeded', v_executed);
      EXCEPTION WHEN OTHERS THEN
        INSERT INTO public.crm_workflow_runs (company_id, workflow_id, entity_type, entity_id, trigger_event, branch_taken, status, error_message)
        VALUES (NEW.company_id, v_wf.id, 'contact', NEW.id, 'contact_created', v_branch, 'failed', SQLERRM);
      END;
    END LOOP;
  EXCEPTION WHEN OTHERS THEN
    PERFORM set_config('tsflow.in_crm_workflow', '0', true);
    RAISE;
  END;

  PERFORM set_config('tsflow.in_crm_workflow', '0', true);
  RETURN NEW;
END $$;

REVOKE ALL ON FUNCTION public.crm_run_contact_workflows() FROM PUBLIC, anon, authenticated;

DROP TRIGGER IF EXISTS crm_contacts_run_workflows ON public.crm_contacts;
CREATE TRIGGER crm_contacts_run_workflows
  AFTER INSERT ON public.crm_contacts
  FOR EACH ROW EXECUTE FUNCTION public.crm_run_contact_workflows();

-- Deal workflow trigger (with condition evaluation, yes/no branches, reentry guard & stage requirements)
CREATE OR REPLACE FUNCTION public.crm_run_deal_workflows()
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
  v_stage_name TEXT;
  v_record JSONB;
  v_target_stage_id UUID;
  v_req RECORD;
BEGIN
  IF current_setting('tsflow.in_crm_workflow', true) = '1' THEN
    RETURN NEW;
  END IF;
  PERFORM set_config('tsflow.in_crm_workflow', '1', true);

  BEGIN
    v_event := CASE WHEN TG_OP = 'INSERT' THEN 'deal_created' ELSE 'deal_stage_changed' END;
    IF TG_OP = 'UPDATE' AND NEW.stage_id IS NOT DISTINCT FROM OLD.stage_id THEN
      PERFORM set_config('tsflow.in_crm_workflow', '0', true);
      RETURN NEW;
    END IF;

    SELECT s.name INTO v_stage_name FROM public.crm_pipeline_stages s WHERE s.id = NEW.stage_id AND s.company_id = NEW.company_id;
    v_record := to_jsonb(NEW) || jsonb_build_object('stage_name', COALESCE(v_stage_name, ''));

    FOR v_wf IN
      SELECT * FROM public.crm_workflows
      WHERE company_id = NEW.company_id AND is_active = true AND trigger_event = v_event
      ORDER BY created_at ASC, id ASC
    LOOP
      IF NOT v_wf.allow_reentry AND EXISTS (
        SELECT 1 FROM public.crm_workflow_runs
        WHERE company_id = NEW.company_id AND workflow_id = v_wf.id AND entity_id = NEW.id AND status = 'succeeded'
      ) THEN
        CONTINUE;
      END IF;

      v_matched := private.crm_eval_workflow_conditions(v_wf.conditions, v_record);
      v_executed := '[]'::JSONB;
      v_branch := CASE WHEN v_matched THEN 'yes' ELSE 'no' END;
      v_actions := CASE
        WHEN jsonb_array_length(COALESCE(v_wf.branch_actions -> v_branch, '[]'::JSONB)) > 0 THEN v_wf.branch_actions -> v_branch
        WHEN v_matched THEN COALESCE(v_wf.actions, '[]'::JSONB)
        ELSE '[]'::JSONB
      END;

      BEGIN
        FOR v_action IN SELECT * FROM jsonb_array_elements(v_actions) LOOP
          IF (v_action ->> 'type') = 'assign_owner' AND NULLIF(btrim(COALESCE(v_action ->> 'user_id', '')), '') IS NOT NULL THEN
            v_owner := (v_action ->> 'user_id')::UUID;
            IF NOT EXISTS (SELECT 1 FROM public.company_members m WHERE m.company_id = NEW.company_id AND m.user_id = v_owner AND m.status = 'Active')
               OR NOT public.crm_is_eligible_crm_owner(NEW.company_id, v_owner, 'crm.deals.write') THEN
              RAISE EXCEPTION 'Target owner is not an active eligible CRM deal owner in this company';
            END IF;
            UPDATE public.crm_deals SET owner_id = v_owner WHERE id = NEW.id;
            NEW.owner_id := v_owner;
            v_executed := v_executed || jsonb_build_array(jsonb_build_object('type', 'assign_owner', 'user_id', v_owner));
          ELSIF (v_action ->> 'type') = 'update_stage' AND NULLIF(btrim(COALESCE(v_action ->> 'stage_id', '')), '') IS NOT NULL THEN
            v_target_stage_id := (v_action ->> 'stage_id')::UUID;
            IF NOT EXISTS (
              SELECT 1 FROM public.crm_pipeline_stages s
              WHERE s.id = v_target_stage_id AND s.company_id = NEW.company_id AND s.pipeline_id = NEW.pipeline_id AND s.is_active = true
            ) THEN
              RAISE EXCEPTION 'Target deal stage is invalid for this pipeline';
            END IF;
            SELECT * INTO v_req FROM public.crm_pipeline_stage_requirements r WHERE r.company_id = NEW.company_id AND r.stage_id = v_target_stage_id;
            IF FOUND THEN
              IF v_req.require_amount_gt_zero AND COALESCE(NEW.amount, 0) <= 0 THEN
                RAISE EXCEPTION 'Stage transition requires deal amount greater than zero';
              END IF;
              IF v_req.require_expected_close_date AND NEW.expected_close_date IS NULL THEN
                RAISE EXCEPTION 'Stage transition requires an expected close date';
              END IF;
              IF v_req.require_contact AND NEW.contact_id IS NULL THEN
                RAISE EXCEPTION 'Stage transition requires a linked contact';
              END IF;
            END IF;
            UPDATE public.crm_deals SET stage_id = v_target_stage_id WHERE id = NEW.id;
            NEW.stage_id := v_target_stage_id;
            v_executed := v_executed || jsonb_build_array(jsonb_build_object('type', 'update_stage', 'stage_id', v_target_stage_id));
          ELSIF (v_action ->> 'type') = 'create_task' THEN
            INSERT INTO public.crm_activities (company_id, deal_id, customer_id, contact_id, assigned_user_id, activity_type, subject, details, due_at, created_by)
            VALUES (
              NEW.company_id, NEW.id, NEW.account_id, NEW.contact_id, NEW.owner_id,
              'Task', COALESCE(NULLIF(v_action ->> 'subject', ''), 'Follow up on deal: ' || NEW.title),
              'Created automatically by workflow: ' || v_wf.name,
              now() + make_interval(days => COALESCE(v_wf.followup_delay_days, 3)),
              v_wf.created_by
            );
            v_executed := v_executed || jsonb_build_array(jsonb_build_object('type', 'create_task'));
          ELSIF (v_action ->> 'type') = 'notify_owner' THEN
            INSERT INTO public.crm_in_app_notifications (company_id, recipient_user_id, title, body, route, category)
            VALUES (NEW.company_id, NEW.owner_id, v_wf.name, COALESCE(NULLIF(v_action ->> 'message', ''), 'Deal updated: ' || NEW.title), '/app/crm/deals/' || NEW.id::TEXT, 'workflow');
            v_executed := v_executed || jsonb_build_array(jsonb_build_object('type', 'notify_owner'));
          END IF;
        END LOOP;

        IF v_wf.notify_owner AND v_matched THEN
          INSERT INTO public.crm_in_app_notifications (company_id, recipient_user_id, title, body, route, category)
          VALUES (NEW.company_id, NEW.owner_id, 'Workflow: ' || v_wf.name, 'Deal triggered: ' || NEW.title, '/app/crm/deals/' || NEW.id::TEXT, 'workflow');
        END IF;

        IF v_wf.create_followup_if_no_response AND v_matched THEN
          INSERT INTO public.crm_activities (company_id, deal_id, customer_id, contact_id, assigned_user_id, activity_type, subject, details, due_at, created_by)
          VALUES (NEW.company_id, NEW.id, NEW.account_id, NEW.contact_id, NEW.owner_id, 'Task', 'Follow up on deal: ' || NEW.title, 'Scheduled by workflow: ' || v_wf.name, now() + make_interval(days => v_wf.followup_delay_days), v_wf.created_by);
        END IF;

        INSERT INTO public.crm_workflow_runs (company_id, workflow_id, entity_type, entity_id, trigger_event, branch_taken, status, actions_executed)
        VALUES (NEW.company_id, v_wf.id, 'deal', NEW.id, v_event, v_branch, 'succeeded', v_executed);
      EXCEPTION WHEN OTHERS THEN
        INSERT INTO public.crm_workflow_runs (company_id, workflow_id, entity_type, entity_id, trigger_event, branch_taken, status, error_message)
        VALUES (NEW.company_id, v_wf.id, 'deal', NEW.id, v_event, v_branch, 'failed', SQLERRM);
      END;
    END LOOP;
  EXCEPTION WHEN OTHERS THEN
    PERFORM set_config('tsflow.in_crm_workflow', '0', true);
    RAISE;
  END;

  PERFORM set_config('tsflow.in_crm_workflow', '0', true);
  RETURN NEW;
END $$;

REVOKE ALL ON FUNCTION public.crm_run_deal_workflows() FROM PUBLIC, anon, authenticated;

DROP TRIGGER IF EXISTS crm_deals_run_workflows ON public.crm_deals;
CREATE TRIGGER crm_deals_run_workflows
  AFTER INSERT OR UPDATE OF stage_id ON public.crm_deals
  FOR EACH ROW EXECUTE FUNCTION public.crm_run_deal_workflows();

-- Replace the Phase 4 audit function with a version that safely
-- handles cascading company deletion without creating orphaned audit rows.
CREATE OR REPLACE FUNCTION public.crm_audit_settings_change()
RETURNS TRIGGER
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = ''
AS $$
DECLARE
  v_before JSONB;
  v_after JSONB;
  v_company UUID;
  v_id TEXT;
  v_action TEXT;
BEGIN
  IF TG_OP = 'INSERT' THEN
    v_after := to_jsonb(NEW);
    v_company := (v_after ->> 'company_id')::UUID;
    v_id := COALESCE(
      v_after ->> 'id',
      v_after ->> 'user_id',
      concat_ws(
        ':',
        v_after ->> 'profile',
        v_after ->> 'module_key',
        v_after ->> 'field_key',
        v_after ->> 'team_id'
      )
    );
    v_action := 'created';

  ELSIF TG_OP = 'UPDATE' THEN
    v_before := to_jsonb(OLD);
    v_after := to_jsonb(NEW);
    v_company := (v_after ->> 'company_id')::UUID;
    v_id := COALESCE(
      v_after ->> 'id',
      v_after ->> 'user_id',
      concat_ws(
        ':',
        v_after ->> 'profile',
        v_after ->> 'module_key',
        v_after ->> 'field_key',
        v_after ->> 'team_id'
      )
    );
    v_action := 'updated';

  ELSE
    v_before := to_jsonb(OLD);
    v_company := (v_before ->> 'company_id')::UUID;
    v_id := COALESCE(
      v_before ->> 'id',
      v_before ->> 'user_id',
      concat_ws(
        ':',
        v_before ->> 'profile',
        v_before ->> 'module_key',
        v_before ->> 'field_key',
        v_before ->> 'team_id'
      )
    );
    v_action := 'deleted';
  END IF;

  -- Do not create audit rows while the owning company is being deleted.
  IF v_company IS NOT NULL
     AND EXISTS (
       SELECT 1
       FROM public.companies
       WHERE id = v_company
     )
  THEN
    INSERT INTO public.crm_settings_audit (
      company_id,
      actor_id,
      action,
      entity_type,
      entity_id,
      before_state,
      after_state
    )
    VALUES (
      v_company,
      auth.uid(),
      TG_TABLE_NAME || '.' || v_action,
      TG_TABLE_NAME,
      v_id,
      v_before,
      v_after
    );
  END IF;

  IF TG_OP = 'DELETE' THEN
    RETURN OLD;
  END IF;

  RETURN NEW;
END;
$$;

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
