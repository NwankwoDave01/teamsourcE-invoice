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
  field_key TEXT NOT NULL CHECK (field_key IN ('email', 'phone', 'tin', 'business_name', 'source', 'status')),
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
  -- What was actually put forward for approval; set by the server, never the client.
  requested_amount NUMERIC(18, 2),
  requested_currency TEXT,
  reason TEXT CHECK (reason IS NULL OR char_length(reason) <= 2000),
  status TEXT NOT NULL DEFAULT 'pending' CHECK (status IN ('pending', 'approved', 'rejected')),
  decision_note TEXT,
  decided_by UUID REFERENCES auth.users(id),
  decided_at TIMESTAMPTZ,
  created_at TIMESTAMPTZ NOT NULL DEFAULT now()
);

CREATE UNIQUE INDEX IF NOT EXISTS crm_approval_requests_one_pending_idx
  ON public.crm_approval_requests (company_id, entity_type, entity_id) WHERE status = 'pending';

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
  v_authority TEXT;
  v_host TEXT;
  v_ip INET;
BEGIN
  IF v_url !~ '^https://' OR v_url ~ '[[:space:][:cntrl:]]' OR position('\' IN v_url) > 0 THEN
    RAISE EXCEPTION 'Webhook URL must be a valid https:// URL without whitespace';
  END IF;

  v_authority := split_part(split_part(split_part(substring(v_url FROM 9), '/', 1), '?', 1), '#', 1);
  IF v_authority = '' OR v_authority LIKE '%@%' THEN
    RAISE EXCEPTION 'Webhook URL must not contain embedded credentials or an empty host';
  END IF;

  IF v_authority LIKE '[%' THEN
    -- Parse the address instead of pattern-matching its spelling: the same IPv6
    -- address can be written many ways (::1, 0:0:0:0:0:0:0:1, ::7f00:1 ...).
    BEGIN
      v_ip := substring(v_authority FROM '^\[([0-9A-Fa-f:.]+)\](:[0-9]+)?$')::INET;
    EXCEPTION WHEN OTHERS THEN
      v_ip := NULL;
    END;
    IF v_ip IS NULL OR family(v_ip) <> 6 THEN
      RAISE EXCEPTION 'Invalid IPv6 host in webhook URL';
    END IF;
    -- Only global unicast is public; exclude documentation, Teredo and 6to4 ranges.
    IF NOT v_ip <<= '2000::/3'::INET
       OR v_ip <<= '2001:db8::/32'::INET OR v_ip <<= '2001::/32'::INET OR v_ip <<= '2002::/16'::INET THEN
      RAISE EXCEPTION 'Webhook URL cannot target loopback, private, link-local, or reserved IPv6 addresses' USING ERRCODE = '42501';
    END IF;
  ELSE
    v_host := lower(rtrim(split_part(v_authority, ':', 1), '.'));
    IF v_host = ''
       OR v_host IN ('localhost', 'localhost.localdomain', 'ip6-localhost', 'ip6-loopback', 'metadata', 'metadata.google.internal')
       OR v_host ~ '\.(local|internal|localhost|arpa)$' THEN
      RAISE EXCEPTION 'Webhook URL cannot target localhost or internal hostnames' USING ERRCODE = '42501';
    END IF;

    IF v_host ~ '^((25[0-5]|2[0-4][0-9]|1[0-9][0-9]|[1-9]?[0-9])\.){3}(25[0-5]|2[0-4][0-9]|1[0-9][0-9]|[1-9]?[0-9])$' THEN
      v_ip := v_host::INET;
      IF EXISTS (
        SELECT 1 FROM unnest(ARRAY[
          '0.0.0.0/8', '10.0.0.0/8', '100.64.0.0/10', '127.0.0.0/8', '169.254.0.0/16',
          '172.16.0.0/12', '192.0.0.0/24', '192.0.2.0/24', '192.168.0.0/16', '198.18.0.0/15',
          '198.51.100.0/24', '203.0.113.0/24', '224.0.0.0/3'
        ]) AS blocked(cidr) WHERE v_ip <<= blocked.cidr::INET
      ) THEN
        RAISE EXCEPTION 'Webhook URL cannot target loopback, private, CGNAT, or link-local IPv4 addresses' USING ERRCODE = '42501';
      END IF;
    ELSIF v_host !~ '^([a-z0-9]([a-z0-9-]*[a-z0-9])?\.)+[a-z]([a-z0-9-]*[a-z0-9])$' THEN
      -- Also rejects short, octal and hexadecimal IPv4 spellings (127.1, 0177.0.0.1, 0x7f.1).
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
  default_source TEXT NOT NULL DEFAULT 'Website'
    CHECK (default_source IN ('Website', 'Referral', 'Direct outreach', 'Partner', 'Event', 'Other')),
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
    -- Supabase default privileges grant ALL on new public tables to authenticated.
    -- Without revoking it, every column-level grant below would be meaningless.
    EXECUTE format('REVOKE ALL ON TABLE public.%I FROM PUBLIC, anon, authenticated', t);
  END LOOP;
END $$;

-- Grants (never expose secret_hash / token_hash directly to browser selects via explicit column grants)
GRANT SELECT, INSERT, UPDATE, DELETE ON TABLE
  public.crm_workflows, public.crm_assignment_rules,
  public.crm_scoring_rules, public.crm_approval_processes,
  public.crm_retention_policies, public.crm_org_variables, public.crm_channel_connections
TO authenticated, service_role;

-- Webforms: submissions_count is maintained by the server
GRANT SELECT, DELETE ON TABLE public.crm_webforms TO authenticated;
GRANT INSERT (company_id, name, fields, default_source, assign_to_user_id, require_captcha, is_active, created_by),
      UPDATE (name, fields, default_source, assign_to_user_id, require_captcha, is_active)
  ON TABLE public.crm_webforms TO authenticated;
GRANT ALL ON TABLE public.crm_webforms TO service_role;

-- Import results and recycle-bin snapshots are evidence of what happened: clients can
-- read them, but only crm_import_records and the note-deletion trigger write them.
GRANT SELECT ON TABLE public.crm_import_jobs, public.crm_recycle_bin TO authenticated;
GRANT ALL ON TABLE public.crm_import_jobs, public.crm_recycle_bin TO service_role;

-- In-app notifications: clients can read, mark read, or delete their own; only server/triggers/RPCs insert
GRANT SELECT, DELETE ON TABLE public.crm_in_app_notifications TO authenticated;
GRANT UPDATE (is_read) ON TABLE public.crm_in_app_notifications TO authenticated;
GRANT ALL ON TABLE public.crm_in_app_notifications TO service_role;

-- Approval requests: clients can select and create; decisions must go through crm_decide_approval_request
-- Status, approver, amount and decision columns are deliberately not insertable
GRANT SELECT ON TABLE public.crm_approval_requests TO authenticated;
GRANT INSERT (company_id, process_id, entity_type, entity_id, requested_by, reason)
  ON TABLE public.crm_approval_requests TO authenticated;
GRANT ALL ON TABLE public.crm_approval_requests TO service_role;

GRANT SELECT ON TABLE public.crm_workflow_runs, public.crm_webhook_deliveries TO authenticated;
GRANT ALL ON TABLE public.crm_workflow_runs, public.crm_webhook_deliveries TO service_role;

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
-- Tokens are revoked, never deleted, so their history survives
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

DROP POLICY IF EXISTS crm_recycle_bin_read ON public.crm_recycle_bin;
CREATE POLICY crm_recycle_bin_read ON public.crm_recycle_bin FOR SELECT TO authenticated
  USING (public.crm_can_manage_shared_views(company_id));
DROP POLICY IF EXISTS crm_recycle_bin_write ON public.crm_recycle_bin;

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

-- 7) System-managed columns, approvals and API token RPCs

-- created_by / updated_by identify the real actor, and rows cannot change tenant.
CREATE OR REPLACE FUNCTION public.crm_stamp_config_actor()
RETURNS TRIGGER
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = ''
AS $$
DECLARE
  v_uid UUID := auth.uid();
  v_new JSONB := to_jsonb(NEW);
  v_old JSONB;
  v_patch JSONB := '{}'::JSONB;
BEGIN
  IF TG_OP = 'UPDATE' THEN
    v_old := to_jsonb(OLD);
    IF v_new -> 'company_id' IS DISTINCT FROM v_old -> 'company_id' THEN
      RAISE EXCEPTION 'CRM configuration cannot be moved to another company' USING ERRCODE = '42501';
    END IF;
    IF v_new ? 'created_by' THEN v_patch := v_patch || jsonb_build_object('created_by', v_old -> 'created_by'); END IF;
    IF v_new ? 'created_at' THEN v_patch := v_patch || jsonb_build_object('created_at', v_old -> 'created_at'); END IF;
  ELSIF v_uid IS NOT NULL AND v_new ? 'created_by' THEN
    v_patch := v_patch || jsonb_build_object('created_by', v_uid);
  END IF;
  IF v_uid IS NOT NULL AND v_new ? 'updated_by' THEN v_patch := v_patch || jsonb_build_object('updated_by', v_uid); END IF;
  IF v_new ? 'updated_at' THEN v_patch := v_patch || jsonb_build_object('updated_at', now()); END IF;
  NEW := jsonb_populate_record(NEW, v_patch);
  RETURN NEW;
END $$;

DO $$
DECLARE
  t TEXT;
BEGIN
  FOREACH t IN ARRAY ARRAY[
    'crm_workflows', 'crm_assignment_rules', 'crm_scoring_rules', 'crm_approval_processes',
    'crm_retention_policies', 'crm_webhooks', 'crm_org_variables', 'crm_webforms',
    'crm_channel_connections', 'crm_saved_reports'
  ] LOOP
    EXECUTE format('DROP TRIGGER IF EXISTS crm_a_stamp_actor ON public.%I', t);
    EXECUTE format('CREATE TRIGGER crm_a_stamp_actor BEFORE INSERT OR UPDATE ON public.%I FOR EACH ROW EXECUTE FUNCTION public.crm_stamp_config_actor()', t);
  END LOOP;
END $$;

-- The process that governs a record: the active one with the highest threshold the amount reaches.
CREATE OR REPLACE FUNCTION private.crm_applicable_approval_process(
  _company_id UUID,
  _module_key TEXT,
  _amount NUMERIC
)
RETURNS UUID
LANGUAGE SQL
STABLE
SECURITY DEFINER
SET search_path = ''
AS $$
  SELECT p.id
  FROM public.crm_approval_processes p
  WHERE p.company_id = _company_id AND p.module_key = _module_key AND p.is_active
    AND (_module_key <> 'deals' OR COALESCE(p.threshold_amount, 0) <= COALESCE(_amount, 0))
  ORDER BY COALESCE(p.threshold_amount, 0) DESC, p.created_at ASC, p.id ASC
  LIMIT 1;
$$;
REVOKE ALL ON FUNCTION private.crm_applicable_approval_process(UUID, TEXT, NUMERIC) FROM PUBLIC, anon, authenticated;

CREATE OR REPLACE FUNCTION public.crm_validate_approval_request_insert()
RETURNS TRIGGER
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = ''
AS $$
DECLARE
  v_uid UUID := auth.uid();
  v_owner UUID;
  v_amount NUMERIC;
  v_currency TEXT;
  v_process public.crm_approval_processes%ROWTYPE;
BEGIN
  IF NEW.entity_type = 'deal' THEN
    SELECT d.owner_id, d.amount, d.currency INTO v_owner, v_amount, v_currency
    FROM public.crm_deals d WHERE d.id = NEW.entity_id AND d.company_id = NEW.company_id;
    IF NOT FOUND THEN
      RAISE EXCEPTION 'Approval target deal does not belong to this company' USING ERRCODE = '42501';
    END IF;
    IF v_uid IS NOT NULL AND NOT public.crm_can_manage_deal(NEW.company_id, v_owner) THEN
      RAISE EXCEPTION 'You cannot request approval for this deal' USING ERRCODE = '42501';
    END IF;
  ELSE
    SELECT l.assigned_user_id INTO v_owner
    FROM public.crm_leads l WHERE l.id = NEW.entity_id AND l.company_id = NEW.company_id;
    IF NOT FOUND THEN
      RAISE EXCEPTION 'Approval target lead does not belong to this company' USING ERRCODE = '42501';
    END IF;
    IF v_uid IS NOT NULL AND NOT public.crm_can_manage_lead(NEW.company_id, v_owner) THEN
      RAISE EXCEPTION 'You cannot request approval for this lead' USING ERRCODE = '42501';
    END IF;
  END IF;

  NEW.process_id := COALESCE(
    NEW.process_id,
    private.crm_applicable_approval_process(NEW.company_id, NEW.entity_type || 's', v_amount)
  );
  IF NEW.process_id IS NOT NULL THEN
    SELECT * INTO v_process FROM public.crm_approval_processes p
    WHERE p.id = NEW.process_id AND p.company_id = NEW.company_id
      AND p.module_key = NEW.entity_type || 's' AND p.is_active;
    IF NOT FOUND THEN
      RAISE EXCEPTION 'Approval process does not belong to this company' USING ERRCODE = '42501';
    END IF;
  END IF;

  -- The approver comes from the process, never the requester's choice. If that person
  -- has left or is the requester, the request falls to the company's CRM administrators.
  NEW.approver_user_id := v_process.approver_user_id;
  IF v_uid IS NOT NULL THEN
    NEW.requested_by := v_uid;
  END IF;
  IF NEW.approver_user_id = NEW.requested_by OR NOT EXISTS (
    SELECT 1 FROM public.company_members m
    WHERE m.company_id = NEW.company_id AND m.user_id = NEW.approver_user_id AND m.status = 'Active'
  ) THEN
    NEW.approver_user_id := NULL;
  END IF;

  NEW.requested_amount := v_amount;
  NEW.requested_currency := v_currency;
  NEW.status := 'pending';
  NEW.decision_note := NULL;
  NEW.decided_by := NULL;
  NEW.decided_at := NULL;
  NEW.created_at := now();
  RETURN NEW;
END $$;

DROP TRIGGER IF EXISTS crm_approval_requests_validate_insert ON public.crm_approval_requests;
CREATE TRIGGER crm_approval_requests_validate_insert
  BEFORE INSERT ON public.crm_approval_requests
  FOR EACH ROW EXECUTE FUNCTION public.crm_validate_approval_request_insert();

CREATE OR REPLACE FUNCTION public.crm_notify_approval_requested()
RETURNS TRIGGER
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = ''
AS $$
BEGIN
  INSERT INTO public.crm_in_app_notifications (company_id, recipient_user_id, title, body, route, category)
  SELECT NEW.company_id, m.user_id, 'Approval requested',
         COALESCE(NULLIF(btrim(NEW.reason), ''), 'A ' || NEW.entity_type || ' is waiting for your decision.'),
         '/app/crm', 'approval'
  FROM public.company_members m
  WHERE m.company_id = NEW.company_id AND m.status = 'Active' AND m.user_id <> NEW.requested_by
    AND (
      m.user_id = NEW.approver_user_id
      OR (NEW.approver_user_id IS NULL AND EXISTS (
        SELECT 1 FROM public.user_roles r
        WHERE r.company_id = m.company_id AND r.user_id = m.user_id AND r.role = 'company_admin'::public.app_role))
    );
  RETURN NULL;
END $$;

DROP TRIGGER IF EXISTS crm_approval_requests_notify ON public.crm_approval_requests;
CREATE TRIGGER crm_approval_requests_notify
  AFTER INSERT ON public.crm_approval_requests
  FOR EACH ROW EXECUTE FUNCTION public.crm_notify_approval_requested();

-- An approval process is a rule, not a reminder: the record cannot complete without it.
-- Deals are gated when they are won (or grow after being won); leads when they convert.
CREATE OR REPLACE FUNCTION public.crm_enforce_approval_gate()
RETURNS TRIGGER
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = ''
AS $$
DECLARE
  v_entity TEXT := TG_ARGV[0];
  v_new JSONB := to_jsonb(NEW);
  v_old JSONB := to_jsonb(OLD);
  v_amount NUMERIC;
  v_process UUID;
BEGIN
  IF v_entity = 'deal' THEN
    IF v_new -> 'stage_id' IS NOT DISTINCT FROM v_old -> 'stage_id'
       AND v_new -> 'currency' IS NOT DISTINCT FROM v_old -> 'currency'
       AND (v_new ->> 'amount')::NUMERIC <= (v_old ->> 'amount')::NUMERIC THEN
      RETURN NEW;
    END IF;
    IF NOT EXISTS (SELECT 1 FROM public.crm_pipeline_stages s WHERE s.id = (v_new ->> 'stage_id')::UUID AND s.is_won) THEN
      RETURN NEW;
    END IF;
    v_amount := (v_new ->> 'amount')::NUMERIC;
  ELSIF v_new ->> 'status' <> 'Converted' OR v_old ->> 'status' = 'Converted' THEN
    RETURN NEW;
  END IF;

  v_process := private.crm_applicable_approval_process(NEW.company_id, v_entity || 's', v_amount);
  IF v_process IS NULL OR EXISTS (
    SELECT 1 FROM public.crm_approval_requests r
    WHERE r.company_id = NEW.company_id AND r.entity_type = v_entity AND r.entity_id = NEW.id
      AND r.process_id = v_process AND r.status = 'approved'
      AND (v_entity = 'lead' OR (r.requested_amount >= v_amount AND r.requested_currency = v_new ->> 'currency'))
  ) THEN
    RETURN NEW;
  END IF;

  RAISE EXCEPTION 'Approval is required before this % can be %. Request approval from the record page.',
    v_entity, CASE v_entity WHEN 'deal' THEN 'won' ELSE 'converted' END USING ERRCODE = '42501';
END $$;

DROP TRIGGER IF EXISTS crm_deals_approval_gate ON public.crm_deals;
CREATE TRIGGER crm_deals_approval_gate
  BEFORE UPDATE OF stage_id, amount, currency ON public.crm_deals
  FOR EACH ROW EXECUTE FUNCTION public.crm_enforce_approval_gate('deal');
DROP TRIGGER IF EXISTS crm_leads_approval_gate ON public.crm_leads;
CREATE TRIGGER crm_leads_approval_gate
  BEFORE UPDATE OF status ON public.crm_leads
  FOR EACH ROW EXECUTE FUNCTION public.crm_enforce_approval_gate('lead');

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

  -- COALESCE matters: with no approver, `NULL = auth.uid()` is NULL and the guard would
  -- never fire, letting any signed-in user of any company decide the request.
  IF NOT (
    (COALESCE(v_req.approver_user_id = auth.uid(), false) AND public.crm_is_member(v_req.company_id))
    OR COALESCE(public.crm_can_manage_shared_views(v_req.company_id), false)
  ) THEN
    RAISE EXCEPTION 'You are not authorized to decide this approval request' USING ERRCODE = '42501';
  END IF;

  -- Separation of duties applies to everyone, company administrators included.
  IF v_req.requested_by = auth.uid() THEN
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
  IF array_position(v_scopes, NULL) IS NOT NULL OR NOT v_scopes <@ ARRAY['crm.read', 'crm.write']::TEXT[] THEN
    RAISE EXCEPTION 'API token scopes must be crm.read or crm.write' USING ERRCODE = '22023';
  END IF;
  IF _expires_at IS NOT NULL AND _expires_at <= now() THEN
    RAISE EXCEPTION 'API token expiry must be in the future' USING ERRCODE = '22023';
  END IF;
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

-- Eligibility of the *destination* user only. crm_is_eligible_crm_owner additionally requires a
-- signed-in member as the caller, which would reject valid targets for server-side inserts.
CREATE OR REPLACE FUNCTION private.crm_is_valid_owner(_company_id UUID, _user_id UUID, _module_key TEXT)
RETURNS BOOLEAN
LANGUAGE SQL
STABLE
SECURITY DEFINER
SET search_path = ''
AS $$
  SELECT EXISTS (
    SELECT 1 FROM public.company_members m
    WHERE m.company_id = _company_id AND m.user_id = _user_id AND m.status = 'Active'
  ) AND (
    EXISTS (
      SELECT 1 FROM public.user_roles r
      WHERE r.company_id = _company_id AND r.user_id = _user_id
        AND r.role IN ('company_admin'::public.app_role, 'staff_user'::public.app_role)
    )
    OR EXISTS (
      SELECT 1 FROM public.crm_profile_assignments a
      JOIN public.crm_profile_permissions p
        ON p.profile = a.profile AND p.module_key = a.module_key AND p.scope = a.scope
       AND p.permission_key = 'crm.' || _module_key || '.write'
      WHERE a.company_id = _company_id AND a.user_id = _user_id
        AND (a.scope IN ('own', 'company') OR EXISTS (
          SELECT 1 FROM public.crm_team_members tm WHERE tm.company_id = _company_id AND tm.user_id = _user_id))
    )
  );
$$;
REVOKE ALL ON FUNCTION private.crm_is_valid_owner(UUID, UUID, TEXT) FROM PUBLIC, anon, authenticated;

-- Reject conditions the evaluator could not honour, instead of saving a rule that misfires.
CREATE OR REPLACE FUNCTION private.crm_assert_valid_conditions(_module_key TEXT, _conditions JSONB)
RETURNS VOID
LANGUAGE plpgsql
IMMUTABLE
SET search_path = ''
AS $$
DECLARE
  v_cond JSONB;
  v_fields TEXT[] := CASE _module_key
    WHEN 'leads' THEN ARRAY['full_name', 'business_name', 'email', 'phone', 'tin', 'source', 'status', 'notes', 'score', 'follow_up_at']
    WHEN 'contacts' THEN ARRAY['full_name', 'job_title', 'department', 'email', 'phone', 'notes', 'is_primary', 'is_active', 'customer_id']
    ELSE ARRAY['title', 'amount', 'currency', 'description', 'expected_close_date', 'stage_name', 'stage_id', 'pipeline_id', 'account_id', 'contact_id']
  END;
BEGIN
  IF _conditions IS NULL OR jsonb_typeof(_conditions) <> 'array' THEN
    RAISE EXCEPTION 'Conditions must be a JSON array' USING ERRCODE = '22023';
  END IF;
  IF jsonb_array_length(_conditions) > 20 THEN
    RAISE EXCEPTION 'A rule can have at most 20 conditions' USING ERRCODE = '22023';
  END IF;
  FOR v_cond IN SELECT value FROM jsonb_array_elements(_conditions) LOOP
    IF jsonb_typeof(v_cond) <> 'object' OR NOT COALESCE(v_cond ->> 'field' = ANY (v_fields), false) THEN
      RAISE EXCEPTION 'Unknown % condition field: %', _module_key, COALESCE(v_cond ->> 'field', '(none)') USING ERRCODE = '22023';
    END IF;
    IF NOT COALESCE(v_cond ->> 'operator', 'equals') = ANY (ARRAY[
      'equals', 'not_equals', 'contains', 'not_contains', 'is_empty', 'is_not_empty', 'gt', 'gte', 'lt', 'lte']) THEN
      RAISE EXCEPTION 'Unknown condition operator: %', v_cond ->> 'operator' USING ERRCODE = '22023';
    END IF;
  END LOOP;
END $$;
REVOKE ALL ON FUNCTION private.crm_assert_valid_conditions(TEXT, JSONB) FROM PUBLIC, anon, authenticated;

-- Validation triggers for assignment rules, approval processes, webforms and workflows
CREATE OR REPLACE FUNCTION public.crm_validate_assignment_rule()
RETURNS TRIGGER
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = ''
AS $$
BEGIN
  IF NEW.assign_to_user_id IS NULL THEN
    RAISE EXCEPTION 'Assignment rule must specify a destination user';
  END IF;
  PERFORM private.crm_assert_valid_conditions(NEW.module_key, NEW.conditions);

  -- A rule whose target has since left must still be pausable and renameable.
  IF TG_OP = 'INSERT' OR NEW.is_active
     OR NEW.assign_to_user_id IS DISTINCT FROM OLD.assign_to_user_id THEN
    IF NOT EXISTS (
      SELECT 1 FROM public.company_members m
      WHERE m.company_id = NEW.company_id AND m.user_id = NEW.assign_to_user_id AND m.status = 'Active'
    ) THEN
      RAISE EXCEPTION 'Assignment target user must be an active member of this company' USING ERRCODE = '42501';
    END IF;
    IF NOT private.crm_is_valid_owner(NEW.company_id, NEW.assign_to_user_id, NEW.module_key) THEN
      RAISE EXCEPTION 'Assignment target user does not have CRM write eligibility for %', NEW.module_key USING ERRCODE = '42501';
    END IF;
  END IF;
  RETURN NEW;
END $$;

DROP TRIGGER IF EXISTS crm_assignment_rules_validate ON public.crm_assignment_rules;
CREATE TRIGGER crm_assignment_rules_validate
  BEFORE INSERT OR UPDATE ON public.crm_assignment_rules
  FOR EACH ROW EXECUTE FUNCTION public.crm_validate_assignment_rule();

CREATE OR REPLACE FUNCTION public.crm_validate_webform()
RETURNS TRIGGER
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = ''
AS $$
BEGIN
  IF NEW.assign_to_user_id IS NOT NULL
     AND NOT private.crm_is_valid_owner(NEW.company_id, NEW.assign_to_user_id, 'leads') THEN
    RAISE EXCEPTION 'Webform owner must be an active CRM lead owner in this company' USING ERRCODE = '42501';
  END IF;
  RETURN NEW;
END $$;
DROP TRIGGER IF EXISTS crm_webforms_validate ON public.crm_webforms;
CREATE TRIGGER crm_webforms_validate
  BEFORE INSERT OR UPDATE OF assign_to_user_id ON public.crm_webforms
  FOR EACH ROW EXECUTE FUNCTION public.crm_validate_webform();

CREATE OR REPLACE FUNCTION public.crm_validate_approval_process()
RETURNS TRIGGER
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = ''
AS $$
BEGIN
  IF NEW.approver_user_id IS NOT NULL
     AND (TG_OP = 'INSERT' OR NEW.is_active OR NEW.approver_user_id IS DISTINCT FROM OLD.approver_user_id)
     AND NOT EXISTS (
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
  v_module TEXT := split_part(NEW.trigger_event, '_', 1) || 's';
  v_actions JSONB;
  v_action JSONB;
  v_type TEXT;
BEGIN
  PERFORM private.crm_assert_valid_conditions(v_module, NEW.conditions);

  IF jsonb_typeof(NEW.actions) <> 'array' THEN
    RAISE EXCEPTION 'Workflow actions must be a JSON array' USING ERRCODE = '22023';
  END IF;
  IF jsonb_typeof(NEW.branch_actions) <> 'object'
     OR jsonb_typeof(COALESCE(NEW.branch_actions -> 'yes', '[]'::JSONB)) <> 'array'
     OR jsonb_typeof(COALESCE(NEW.branch_actions -> 'no', '[]'::JSONB)) <> 'array' THEN
    RAISE EXCEPTION 'Workflow branch actions must be yes/no arrays' USING ERRCODE = '22023';
  END IF;

  v_actions := NEW.actions
    || COALESCE(NEW.branch_actions -> 'yes', '[]'::JSONB)
    || COALESCE(NEW.branch_actions -> 'no', '[]'::JSONB);

  IF NEW.is_active AND jsonb_array_length(v_actions) = 0
     AND NOT NEW.notify_owner AND NOT NEW.create_followup_if_no_response THEN
    RAISE EXCEPTION 'Active workflows must configure at least one action or notification';
  END IF;

  FOR v_action IN SELECT value FROM jsonb_array_elements(v_actions) LOOP
    v_type := CASE WHEN jsonb_typeof(v_action) = 'object' THEN v_action ->> 'type' END;
    IF v_type = 'assign_owner' THEN
      IF NOT COALESCE(pg_input_is_valid(v_action ->> 'user_id', 'uuid'), false) THEN
        RAISE EXCEPTION 'assign_owner workflow action requires a user_id' USING ERRCODE = '22023';
      END IF;
      -- Paused workflows may keep a target who has left; activating one may not.
      IF (TG_OP = 'INSERT' OR NEW.is_active)
         AND NOT private.crm_is_valid_owner(NEW.company_id, (v_action ->> 'user_id')::UUID, v_module) THEN
        RAISE EXCEPTION 'Workflow assign_owner user must be an active member of this company with CRM write access' USING ERRCODE = '42501';
      END IF;
    ELSIF v_type = 'update_status' AND v_module = 'leads' THEN
      IF NOT COALESCE(v_action ->> 'value' IN ('New', 'Contacted', 'Qualified', 'Unqualified'), false) THEN
        RAISE EXCEPTION 'update_status requires a valid lead status' USING ERRCODE = '22023';
      END IF;
    ELSIF v_type = 'update_stage' AND v_module = 'deals' THEN
      IF NOT COALESCE(pg_input_is_valid(v_action ->> 'stage_id', 'uuid'), false) THEN
        RAISE EXCEPTION 'update_stage requires a stage_id' USING ERRCODE = '22023';
      END IF;
    ELSIF v_type IS NULL OR v_type NOT IN ('create_task', 'notify_owner') THEN
      RAISE EXCEPTION 'Workflow action % is not available for %', COALESCE(v_type, '(none)'), v_module USING ERRCODE = '22023';
    END IF;
  END LOOP;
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
    -- Fail closed: a condition that cannot be evaluated must never count as a match.
    IF v_field = '' OR NOT _record ? v_field THEN
      RETURN false;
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
      IF strpos(lower(COALESCE(v_actual, '')), lower(v_target)) = 0 THEN RETURN false; END IF;
    ELSIF v_op = 'not_contains' THEN
      IF strpos(lower(COALESCE(v_actual, '')), lower(v_target)) > 0 THEN RETURN false; END IF;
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
    ELSE
      RETURN false;
    END IF;
  END LOOP;

  RETURN true;
END $$;

REVOKE ALL ON FUNCTION private.crm_eval_workflow_conditions(JSONB, JSONB) FROM PUBLIC, anon, authenticated;

-- Assignment engine: first matching rule by priority wins. Returns the new owner and
-- records the outcome. It never updates the record itself (see the trigger below).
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
  v_entity_type TEXT := rtrim(_module_key, 's');
  v_error TEXT;
BEGIN
  FOR v_arule IN
    SELECT * FROM public.crm_assignment_rules
    WHERE company_id = _company_id AND module_key = _module_key AND is_active = true
    ORDER BY priority ASC, created_at ASC, id ASC
  LOOP
    BEGIN
      IF NOT private.crm_eval_workflow_conditions(v_arule.conditions, _record) THEN
        CONTINUE;
      END IF;
      v_error := CASE
        WHEN NOT private.crm_is_valid_owner(_company_id, v_arule.assign_to_user_id, _module_key)
        THEN 'Destination user is not an active eligible CRM owner in this company'
      END;
    EXCEPTION WHEN OTHERS THEN
      v_error := SQLERRM;
    END;

    IF v_error IS NULL THEN
      INSERT INTO public.crm_workflow_runs (company_id, assignment_rule_id, entity_type, entity_id, trigger_event, branch_taken, status, actions_executed)
      VALUES (_company_id, v_arule.id, v_entity_type, _record_id, 'assignment_rule', 'yes', 'succeeded',
        jsonb_build_array(jsonb_build_object('type', 'assign_owner', 'user_id', v_arule.assign_to_user_id)));
      RETURN v_arule.assign_to_user_id;
    END IF;

    -- The matching rule is broken. Leave the record unassigned and say so, rather than
    -- quietly routing it to whoever a lower-priority rule names.
    INSERT INTO public.crm_workflow_runs (company_id, assignment_rule_id, entity_type, entity_id, trigger_event, branch_taken, status, error_message)
    VALUES (_company_id, v_arule.id, v_entity_type, _record_id, 'assignment_rule', 'yes', 'failed', v_error);
    INSERT INTO public.crm_in_app_notifications (company_id, recipient_user_id, title, body, route, category)
    VALUES (_company_id, COALESCE(_actor_id, v_arule.created_by), 'Assignment rule failed: ' || v_arule.name, v_error,
      '/app/crm/' || _module_key || '/' || _record_id::TEXT, 'workflow');
    RETURN NULL;
  END LOOP;

  RETURN NULL;
END $$;

REVOKE ALL ON FUNCTION private.crm_apply_assignment_rule(UUID, TEXT, UUID, JSONB, UUID) FROM PUBLIC, anon, authenticated;

-- Ownership is decided BEFORE INSERT, so it is part of the row being written. An AFTER trigger
-- has to issue a second UPDATE, and INSERT ... RETURNING (what the API gives the client) is
-- computed from the original row: callers saw assigned_user_id = NULL for an assigned lead.
-- It also means the INSERT policy's WITH CHECK judges the final owner.
CREATE OR REPLACE FUNCTION public.crm_apply_assignment_before_insert()
RETURNS TRIGGER
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = ''
AS $$
DECLARE
  v_module TEXT := TG_ARGV[0];
  v_owner_column TEXT := TG_ARGV[1];
  v_record JSONB := to_jsonb(NEW);
  v_owner UUID;
BEGIN
  IF v_record ->> v_owner_column IS NOT NULL THEN
    RETURN NEW;
  END IF;
  IF v_module = 'deals' THEN
    v_record := v_record || jsonb_build_object('stage_name', COALESCE((
      SELECT s.name FROM public.crm_pipeline_stages s
      WHERE s.id = NEW.stage_id AND s.company_id = NEW.company_id), ''));
  END IF;

  v_owner := private.crm_apply_assignment_rule(NEW.company_id, v_module, NEW.id, v_record, NEW.created_by);
  IF v_owner IS NOT NULL THEN
    NEW := jsonb_populate_record(NEW, jsonb_build_object(v_owner_column, v_owner));
  END IF;
  RETURN NEW;
END $$;

DROP TRIGGER IF EXISTS crm_leads_apply_assignment ON public.crm_leads;
CREATE TRIGGER crm_leads_apply_assignment BEFORE INSERT ON public.crm_leads
  FOR EACH ROW EXECUTE FUNCTION public.crm_apply_assignment_before_insert('leads', 'assigned_user_id');
DROP TRIGGER IF EXISTS crm_contacts_apply_assignment ON public.crm_contacts;
CREATE TRIGGER crm_contacts_apply_assignment BEFORE INSERT ON public.crm_contacts
  FOR EACH ROW EXECUTE FUNCTION public.crm_apply_assignment_before_insert('contacts', 'assigned_user_id');
-- Deals always need an owner; a rule can supply it, otherwise NOT NULL still rejects the row.
DROP TRIGGER IF EXISTS crm_deals_apply_assignment ON public.crm_deals;
CREATE TRIGGER crm_deals_apply_assignment BEFORE INSERT ON public.crm_deals
  FOR EACH ROW EXECUTE FUNCTION public.crm_apply_assignment_before_insert('deals', 'owner_id');

-- Lead score is likewise computed before the write, so the returned row is accurate.
CREATE OR REPLACE FUNCTION public.crm_score_lead()
RETURNS TRIGGER
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = ''
AS $$
DECLARE
  v_score INTEGER;
BEGIN
  SELECT GREATEST(COALESCE(sum(r.score_delta), 0), 0)::INTEGER INTO v_score
  FROM public.crm_scoring_rules r
  CROSS JOIN LATERAL (SELECT COALESCE(to_jsonb(NEW) ->> r.field_key, '') AS val) f
  WHERE r.company_id = NEW.company_id AND r.is_active
    AND CASE r.operator
      WHEN 'is_not_empty' THEN btrim(f.val) <> ''
      WHEN 'equals' THEN lower(f.val) = lower(COALESCE(r.match_value, ''))
      WHEN 'contains' THEN COALESCE(r.match_value, '') <> '' AND strpos(lower(f.val), lower(r.match_value)) > 0
      ELSE false
    END;
  IF v_score IS DISTINCT FROM NEW.score THEN
    NEW.score := v_score;
    NEW.score_updated_at := now();
  END IF;
  RETURN NEW;
END $$;
DROP TRIGGER IF EXISTS crm_leads_score ON public.crm_leads;
CREATE TRIGGER crm_leads_score BEFORE INSERT OR UPDATE ON public.crm_leads
  FOR EACH ROW EXECUTE FUNCTION public.crm_score_lead();

-- An administrator's workflow must behave the same whoever triggers it. The Phase 4 guard checks
-- the acting user's own assignment rights, so routing failed whenever staff triggered it.
-- The exemption needs both the engine's transaction flag and a nested trigger; a client's own
-- UPDATE always runs at depth 1 and is still checked. The engine validates the new owner itself.
CREATE OR REPLACE FUNCTION public.crm_guard_record_assignment()
RETURNS TRIGGER
LANGUAGE plpgsql
SET search_path = ''
AS $$
DECLARE
  v_owner_key TEXT := TG_ARGV[0];
  v_permission TEXT := TG_ARGV[1];
  v_old_owner UUID;
  v_new_owner UUID;
BEGIN
  IF (to_jsonb(NEW) ->> 'company_id') IS DISTINCT FROM (to_jsonb(OLD) ->> 'company_id') THEN
    RAISE EXCEPTION 'CRM record company cannot be changed';
  END IF;
  IF pg_trigger_depth() > 1 AND current_setting('tsflow.in_crm_workflow', true) = '1' THEN
    RETURN NEW;
  END IF;
  v_old_owner := NULLIF(to_jsonb(OLD) ->> v_owner_key, '')::UUID;
  v_new_owner := NULLIF(to_jsonb(NEW) ->> v_owner_key, '')::UUID;
  IF v_old_owner IS DISTINCT FROM v_new_owner
     AND NOT public.crm_can_assign_record(OLD.company_id, v_permission, v_old_owner, v_new_owner) THEN
    RAISE EXCEPTION 'CRM record assignment is not permitted';
  END IF;
  RETURN NEW;
END $$;
REVOKE ALL ON FUNCTION public.crm_guard_record_assignment() FROM PUBLIC, anon, authenticated;

-- One workflow engine for all three modules. Each workflow runs in its own subtransaction:
-- a failing action undoes that workflow's changes and is logged, never the user's write.
CREATE OR REPLACE FUNCTION private.crm_run_workflows(
  _company_id UUID,
  _module_key TEXT,
  _entity_id UUID,
  _events TEXT[],
  _record JSONB,
  _owner UUID,
  _label TEXT
)
RETURNS VOID
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = ''
AS $$
DECLARE
  v_entity_type TEXT := rtrim(_module_key, 's');
  v_route TEXT := '/app/crm/' || _module_key || '/' || _entity_id::TEXT;
  v_record JSONB := _record;
  v_owner UUID := _owner;
  v_wf public.crm_workflows%ROWTYPE;
  v_matched BOOLEAN;
  v_branch TEXT;
  v_actions JSONB;
  v_action JSONB;
  v_executed JSONB;
  v_next_owner UUID;
  v_next_record JSONB;
  v_assignee UUID;
  v_stage public.crm_pipeline_stages%ROWTYPE;
  v_req public.crm_pipeline_stage_requirements%ROWTYPE;
  v_missing TEXT;
BEGIN
  FOR v_wf IN
    SELECT * FROM public.crm_workflows
    WHERE company_id = _company_id AND is_active = true AND trigger_event = ANY (_events)
    ORDER BY created_at ASC, id ASC
  LOOP
    v_matched := private.crm_eval_workflow_conditions(v_wf.conditions, v_record);
    v_branch := CASE WHEN v_matched THEN 'yes' ELSE 'no' END;

    -- Per branch: a record that did not match yesterday must still run "yes" once it does.
    IF NOT v_wf.allow_reentry AND EXISTS (
      SELECT 1 FROM public.crm_workflow_runs r
      WHERE r.company_id = _company_id AND r.workflow_id = v_wf.id AND r.entity_id = _entity_id
        AND r.branch_taken = v_branch AND r.status IN ('succeeded', 'skipped')
    ) THEN
      CONTINUE;
    END IF;

    v_actions := CASE
      WHEN jsonb_array_length(COALESCE(v_wf.branch_actions -> v_branch, '[]'::JSONB)) > 0 THEN v_wf.branch_actions -> v_branch
      WHEN v_matched THEN v_wf.actions
      ELSE '[]'::JSONB
    END;
    IF NOT v_matched AND jsonb_array_length(v_actions) = 0 THEN
      INSERT INTO public.crm_workflow_runs (company_id, workflow_id, entity_type, entity_id, trigger_event, branch_taken, status)
      VALUES (_company_id, v_wf.id, v_entity_type, _entity_id, v_wf.trigger_event, 'no', 'skipped');
      CONTINUE;
    END IF;

    v_executed := '[]'::JSONB;
    v_next_owner := v_owner;
    v_next_record := v_record;
    BEGIN
      -- The follow-up option is one more task, created the same way as any other.
      IF v_matched AND v_wf.create_followup_if_no_response THEN
        v_actions := v_actions || jsonb_build_array(jsonb_build_object('type', 'create_task', 'subject', 'Follow up: ' || _label));
      END IF;

      FOR v_action IN SELECT value FROM jsonb_array_elements(v_actions) LOOP
        CASE v_action ->> 'type'
          WHEN 'assign_owner' THEN
            v_next_owner := (v_action ->> 'user_id')::UUID;
            IF NOT private.crm_is_valid_owner(_company_id, v_next_owner, _module_key) THEN
              RAISE EXCEPTION 'Target owner is not an active eligible CRM % owner in this company', v_entity_type;
            END IF;
            IF _module_key = 'leads' THEN
              UPDATE public.crm_leads SET assigned_user_id = v_next_owner WHERE id = _entity_id AND company_id = _company_id;
            ELSIF _module_key = 'contacts' THEN
              UPDATE public.crm_contacts SET assigned_user_id = v_next_owner WHERE id = _entity_id AND company_id = _company_id;
            ELSE
              UPDATE public.crm_deals SET owner_id = v_next_owner WHERE id = _entity_id AND company_id = _company_id;
            END IF;

          WHEN 'update_status' THEN
            IF _module_key <> 'leads' OR v_action ->> 'value' NOT IN ('New', 'Contacted', 'Qualified', 'Unqualified') THEN
              RAISE EXCEPTION 'Status update is not valid for this record';
            END IF;
            UPDATE public.crm_leads SET status = v_action ->> 'value'
            WHERE id = _entity_id AND company_id = _company_id AND status <> 'Converted';
            IF NOT FOUND THEN
              RAISE EXCEPTION 'Converted leads cannot change status';
            END IF;
            v_next_record := v_next_record || jsonb_build_object('status', v_action ->> 'value');

          WHEN 'update_stage' THEN
            SELECT * INTO v_stage FROM public.crm_pipeline_stages s
            WHERE _module_key = 'deals' AND s.id = (v_action ->> 'stage_id')::UUID AND s.company_id = _company_id
              AND s.pipeline_id = (v_next_record ->> 'pipeline_id')::UUID AND s.is_active;
            IF NOT FOUND THEN
              RAISE EXCEPTION 'Target deal stage is invalid for this pipeline';
            END IF;
            -- Same rules a person faces in crm_move_deal_stage. Loss reasons and checklists
            -- need a human answer, so automation may not enter those stages.
            IF v_stage.is_lost THEN
              RAISE EXCEPTION 'Workflows cannot mark a deal lost: a loss reason is required';
            END IF;
            SELECT * INTO v_req FROM public.crm_pipeline_stage_requirements r
            WHERE r.company_id = _company_id AND r.stage_id = v_stage.id;
            IF FOUND THEN
              IF jsonb_array_length(v_req.checklist_items) > 0 THEN
                RAISE EXCEPTION 'Stage "%" requires a checklist to be completed by a person', v_stage.name;
              END IF;
              SELECT string_agg(f, ', ') INTO v_missing FROM unnest(v_req.required_fields) AS f
              WHERE NULLIF(btrim(COALESCE(v_next_record ->> f, '')), '') IS NULL;
              IF v_missing IS NOT NULL THEN
                RAISE EXCEPTION 'Stage "%" requires: %', v_stage.name, v_missing;
              END IF;
            END IF;
            UPDATE public.crm_deals SET stage_id = v_stage.id WHERE id = _entity_id AND company_id = _company_id;
            v_next_record := v_next_record || jsonb_build_object('stage_id', v_stage.id, 'stage_name', v_stage.name);

          WHEN 'create_task' THEN
            SELECT m.user_id INTO v_assignee FROM public.company_members m
            WHERE m.company_id = _company_id AND m.status = 'Active' AND m.user_id IN (v_next_owner, v_wf.created_by)
            ORDER BY (m.user_id = v_next_owner) DESC NULLS LAST LIMIT 1;
            INSERT INTO public.crm_activities (
              company_id, lead_id, contact_id, deal_id, customer_id, assigned_user_id,
              activity_type, subject, details, due_at, created_by
            ) VALUES (
              _company_id,
              CASE WHEN _module_key = 'leads' THEN _entity_id END,
              CASE _module_key WHEN 'contacts' THEN _entity_id WHEN 'deals' THEN (v_next_record ->> 'contact_id')::UUID END,
              CASE WHEN _module_key = 'deals' THEN _entity_id END,
              CASE _module_key WHEN 'contacts' THEN (v_next_record ->> 'customer_id')::UUID WHEN 'deals' THEN (v_next_record ->> 'account_id')::UUID END,
              v_assignee, 'Task',
              left(COALESCE(NULLIF(btrim(v_action ->> 'subject'), ''), 'Follow up: ' || _label), 200),
              'Created automatically by workflow: ' || v_wf.name,
              now() + make_interval(days => v_wf.followup_delay_days),
              v_wf.created_by
            );

          WHEN 'notify_owner' THEN
            IF v_next_owner IS NOT NULL THEN
              INSERT INTO public.crm_in_app_notifications (company_id, recipient_user_id, title, body, route, category)
              VALUES (_company_id, v_next_owner, v_wf.name,
                COALESCE(NULLIF(btrim(v_action ->> 'message'), ''), initcap(v_entity_type) || ' updated: ' || _label), v_route, 'workflow');
            END IF;

          ELSE
            RAISE EXCEPTION 'Unsupported workflow action: %', COALESCE(v_action ->> 'type', '(none)');
        END CASE;
        v_executed := v_executed || jsonb_build_array(v_action);
      END LOOP;

      IF v_matched AND v_wf.notify_owner AND v_next_owner IS NOT NULL THEN
        INSERT INTO public.crm_in_app_notifications (company_id, recipient_user_id, title, body, route, category)
        VALUES (_company_id, v_next_owner, 'Workflow triggered: ' || v_wf.name, 'Matched ' || v_entity_type || ' ' || _label, v_route, 'workflow');
      END IF;

      INSERT INTO public.crm_workflow_runs (company_id, workflow_id, entity_type, entity_id, trigger_event, branch_taken, status, actions_executed)
      VALUES (_company_id, v_wf.id, v_entity_type, _entity_id, v_wf.trigger_event, v_branch, 'succeeded', v_executed);
      v_owner := v_next_owner;
      v_record := v_next_record;
    EXCEPTION WHEN OTHERS THEN
      INSERT INTO public.crm_workflow_runs (company_id, workflow_id, entity_type, entity_id, trigger_event, branch_taken, status, error_message)
      VALUES (_company_id, v_wf.id, v_entity_type, _entity_id, v_wf.trigger_event, v_branch, 'failed', SQLERRM);
    END;
  END LOOP;
END $$;
REVOKE ALL ON FUNCTION private.crm_run_workflows(UUID, TEXT, UUID, TEXT[], JSONB, UUID, TEXT) FROM PUBLIC, anon, authenticated;

CREATE OR REPLACE FUNCTION public.crm_run_lead_workflows()
RETURNS TRIGGER
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = ''
AS $$
BEGIN
  -- Changes made by a workflow do not trigger further workflows.
  IF current_setting('tsflow.in_crm_workflow', true) = '1' THEN
    RETURN NULL;
  END IF;
  PERFORM set_config('tsflow.in_crm_workflow', '1', true);
  PERFORM private.crm_run_workflows(
    NEW.company_id, 'leads', NEW.id,
    CASE
      WHEN TG_OP = 'INSERT' THEN ARRAY['lead_created']
      WHEN NEW.status IS DISTINCT FROM OLD.status THEN ARRAY['lead_status_changed', 'lead_updated']
      ELSE ARRAY['lead_updated']
    END,
    to_jsonb(NEW), NEW.assigned_user_id, COALESCE(NULLIF(btrim(NEW.business_name), ''), NEW.full_name));
  PERFORM set_config('tsflow.in_crm_workflow', '0', true);
  RETURN NULL;
END $$;

DROP TRIGGER IF EXISTS crm_leads_run_workflows ON public.crm_leads;
CREATE TRIGGER crm_leads_run_workflows
  AFTER INSERT OR UPDATE ON public.crm_leads
  FOR EACH ROW EXECUTE FUNCTION public.crm_run_lead_workflows();

CREATE OR REPLACE FUNCTION public.crm_run_contact_workflows()
RETURNS TRIGGER
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = ''
AS $$
BEGIN
  IF current_setting('tsflow.in_crm_workflow', true) = '1' THEN
    RETURN NULL;
  END IF;
  PERFORM set_config('tsflow.in_crm_workflow', '1', true);
  PERFORM private.crm_run_workflows(
    NEW.company_id, 'contacts', NEW.id, ARRAY['contact_created'],
    to_jsonb(NEW), NEW.assigned_user_id, NEW.full_name);
  PERFORM set_config('tsflow.in_crm_workflow', '0', true);
  RETURN NULL;
END $$;

DROP TRIGGER IF EXISTS crm_contacts_run_workflows ON public.crm_contacts;
CREATE TRIGGER crm_contacts_run_workflows
  AFTER INSERT ON public.crm_contacts
  FOR EACH ROW EXECUTE FUNCTION public.crm_run_contact_workflows();

CREATE OR REPLACE FUNCTION public.crm_run_deal_workflows()
RETURNS TRIGGER
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = ''
AS $$
DECLARE
  v_record JSONB;
BEGIN
  IF current_setting('tsflow.in_crm_workflow', true) = '1'
     OR (TG_OP = 'UPDATE' AND NEW.stage_id IS NOT DISTINCT FROM OLD.stage_id) THEN
    RETURN NULL;
  END IF;
  v_record := to_jsonb(NEW) || jsonb_build_object('stage_name', COALESCE((
    SELECT s.name FROM public.crm_pipeline_stages s WHERE s.id = NEW.stage_id AND s.company_id = NEW.company_id), ''));
  PERFORM set_config('tsflow.in_crm_workflow', '1', true);
  PERFORM private.crm_run_workflows(
    NEW.company_id, 'deals', NEW.id,
    ARRAY[CASE WHEN TG_OP = 'INSERT' THEN 'deal_created' ELSE 'deal_stage_changed' END],
    v_record, NEW.owner_id, NEW.title);
  PERFORM set_config('tsflow.in_crm_workflow', '0', true);
  RETURN NULL;
END $$;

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

  -- Credential material must not be copied into a table administrators can read.
  v_before := v_before - 'token_hash' - 'secret_hash';
  v_after := v_after - 'token_hash' - 'secret_hash';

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
DROP TRIGGER IF EXISTS crm_settings_audit_scoring_rules ON public.crm_scoring_rules;
CREATE TRIGGER crm_settings_audit_scoring_rules AFTER INSERT OR UPDATE OR DELETE ON public.crm_scoring_rules
  FOR EACH ROW EXECUTE FUNCTION public.crm_audit_settings_change();
DROP TRIGGER IF EXISTS crm_settings_audit_approval_processes ON public.crm_approval_processes;
CREATE TRIGGER crm_settings_audit_approval_processes AFTER INSERT OR UPDATE OR DELETE ON public.crm_approval_processes
  FOR EACH ROW EXECUTE FUNCTION public.crm_audit_settings_change();
DROP TRIGGER IF EXISTS crm_settings_audit_retention_policies ON public.crm_retention_policies;
CREATE TRIGGER crm_settings_audit_retention_policies AFTER INSERT OR UPDATE OR DELETE ON public.crm_retention_policies
  FOR EACH ROW EXECUTE FUNCTION public.crm_audit_settings_change();

-- 10) Recycle bin: notes are the only CRM record type clients can delete
CREATE OR REPLACE FUNCTION public.crm_capture_deleted_note()
RETURNS TRIGGER
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = ''
AS $$
BEGIN
  -- Only a person's own deletion is recoverable; cascades and server maintenance are not captured.
  IF auth.uid() IS NOT NULL AND EXISTS (SELECT 1 FROM public.companies c WHERE c.id = OLD.company_id) THEN
    INSERT INTO public.crm_recycle_bin (company_id, module_key, original_id, label, snapshot, deleted_by)
    VALUES (OLD.company_id, 'notes', OLD.id, left(COALESCE(NULLIF(btrim(OLD.title), ''), OLD.body), 120), to_jsonb(OLD), auth.uid());
  END IF;
  RETURN NULL;
END $$;
DROP TRIGGER IF EXISTS crm_notes_capture_delete ON public.crm_notes;
CREATE TRIGGER crm_notes_capture_delete AFTER DELETE ON public.crm_notes
  FOR EACH ROW EXECUTE FUNCTION public.crm_capture_deleted_note();

CREATE OR REPLACE FUNCTION public.crm_restore_recycle_bin_item(_item_id UUID)
RETURNS UUID
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = ''
AS $$
DECLARE
  v_item public.crm_recycle_bin%ROWTYPE;
BEGIN
  IF auth.uid() IS NULL
     OR NOT private.current_authenticated_session_is_active(auth.uid())
     OR (private.user_mfa_needs_aal2(auth.uid()) AND COALESCE(auth.jwt() ->> 'aal', '') <> 'aal2') THEN
    RAISE EXCEPTION 'An active MFA-verified session is required' USING ERRCODE = '42501';
  END IF;

  SELECT * INTO v_item FROM public.crm_recycle_bin WHERE id = _item_id FOR UPDATE;
  IF NOT FOUND OR NOT COALESCE(public.crm_can_manage_shared_views(v_item.company_id), false) THEN
    RAISE EXCEPTION 'Recycle bin item not found or not permitted' USING ERRCODE = '42501';
  END IF;
  IF v_item.restored_at IS NOT NULL THEN
    RAISE EXCEPTION 'This item has already been restored';
  END IF;
  IF v_item.module_key <> 'notes' THEN
    RAISE EXCEPTION 'Only notes can be restored';
  END IF;

  -- crm_notes_validate_tenant re-checks that every linked record still exists in this company.
  INSERT INTO public.crm_notes
  SELECT * FROM jsonb_populate_record(NULL::public.crm_notes, v_item.snapshot || jsonb_build_object('company_id', v_item.company_id));
  UPDATE public.crm_recycle_bin SET restored_at = now() WHERE id = _item_id;
  RETURN v_item.original_id;
END $$;
REVOKE ALL ON FUNCTION public.crm_restore_recycle_bin_item(UUID) FROM PUBLIC, anon;
GRANT EXECUTE ON FUNCTION public.crm_restore_recycle_bin_item(UUID) TO authenticated;

-- 11) CSV import. SECURITY INVOKER: every row is inserted with the caller's own grants, RLS,
-- assignment rules and workflows, so an import can do nothing the user could not do by hand.
CREATE OR REPLACE FUNCTION private.crm_log_import_job(
  _company_id UUID, _module_key TEXT, _file_name TEXT, _total INTEGER, _imported INTEGER, _errors JSONB
)
RETURNS UUID
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = ''
AS $$
DECLARE
  v_id UUID;
BEGIN
  IF NOT COALESCE(public.crm_is_member(_company_id), false) THEN
    RAISE EXCEPTION 'Company access denied' USING ERRCODE = '42501';
  END IF;
  INSERT INTO public.crm_import_jobs (company_id, module_key, file_name, total_rows, imported_rows, failed_rows, status, error_log, created_by)
  VALUES (_company_id, _module_key, left(COALESCE(NULLIF(btrim(_file_name), ''), 'upload.csv'), 255), _total, _imported, _total - _imported,
    CASE WHEN _imported = 0 THEN 'failed' ELSE 'completed' END, _errors, auth.uid())
  RETURNING id INTO v_id;
  RETURN v_id;
END $$;
-- Callable only from inside crm_import_records: the private schema is not exposed by the API.
REVOKE ALL ON FUNCTION private.crm_log_import_job(UUID, TEXT, TEXT, INTEGER, INTEGER, JSONB) FROM PUBLIC, anon;
GRANT EXECUTE ON FUNCTION private.crm_log_import_job(UUID, TEXT, TEXT, INTEGER, INTEGER, JSONB) TO authenticated;

CREATE OR REPLACE FUNCTION public.crm_import_records(
  _company_id UUID,
  _module_key TEXT,
  _file_name TEXT,
  _rows JSONB
)
RETURNS JSONB
LANGUAGE plpgsql
SECURITY INVOKER
SET search_path = ''
AS $$
DECLARE
  v_uid UUID := auth.uid();
  v_total INTEGER;
  v_imported INTEGER := 0;
  v_errors JSONB := '[]'::JSONB;
  v_row JSONB;
  v_n INTEGER := 0;
  v_owner UUID;
  v_source TEXT;
  v_accounts UUID[];
  v_job UUID;
BEGIN
  IF v_uid IS NULL
     OR NOT private.current_authenticated_session_is_active(v_uid)
     OR (private.user_mfa_needs_aal2(v_uid) AND COALESCE(auth.jwt() ->> 'aal', '') <> 'aal2') THEN
    RAISE EXCEPTION 'An active MFA-verified session is required' USING ERRCODE = '42501';
  END IF;
  IF NOT COALESCE(public.crm_is_member(_company_id), false) THEN
    RAISE EXCEPTION 'Company access denied' USING ERRCODE = '42501';
  END IF;
  IF _module_key IS NULL OR _module_key NOT IN ('leads', 'contacts') THEN
    RAISE EXCEPTION 'Only leads and contacts can be imported' USING ERRCODE = '22023';
  END IF;
  IF _rows IS NULL OR jsonb_typeof(_rows) <> 'array' OR jsonb_array_length(_rows) NOT BETWEEN 1 AND 500 THEN
    RAISE EXCEPTION 'Import between 1 and 500 rows at a time' USING ERRCODE = '22023';
  END IF;
  v_total := jsonb_array_length(_rows);

  -- Users who may hold unassigned records leave ownership to the assignment rules;
  -- everyone else imports records they own.
  v_owner := CASE
    WHEN _module_key = 'leads' AND public.crm_can_manage_lead(_company_id, NULL) THEN NULL
    WHEN _module_key = 'contacts' AND public.crm_can_manage_contact(_company_id, NULL) THEN NULL
    ELSE v_uid
  END;

  FOR v_row IN SELECT value FROM jsonb_array_elements(_rows) LOOP
    v_n := v_n + 1;
    BEGIN
      IF jsonb_typeof(v_row) <> 'object' OR NULLIF(btrim(v_row ->> 'full_name'), '') IS NULL THEN
        RAISE EXCEPTION 'Full name is required';
      END IF;
      IF _module_key = 'leads' THEN
        SELECT s INTO v_source
        FROM unnest(ARRAY['Website', 'Referral', 'Direct outreach', 'Partner', 'Event', 'Other']) AS s
        WHERE lower(s) = lower(COALESCE(NULLIF(btrim(v_row ->> 'source'), ''), 'Other'));
        IF v_source IS NULL THEN
          RAISE EXCEPTION 'Unknown source "%"', left(v_row ->> 'source', 60);
        END IF;
        INSERT INTO public.crm_leads (company_id, full_name, business_name, email, phone, tin, source, status, notes, assigned_user_id)
        VALUES (_company_id, btrim(v_row ->> 'full_name'), NULLIF(btrim(v_row ->> 'business_name'), ''), NULLIF(btrim(v_row ->> 'email'), ''),
          NULLIF(btrim(v_row ->> 'phone'), ''), NULLIF(btrim(v_row ->> 'tin'), ''), v_source, 'New', NULLIF(btrim(v_row ->> 'notes'), ''), v_owner);
      ELSE
        SELECT array_agg(cu.id) INTO v_accounts FROM public.customers cu
        WHERE cu.company_id = _company_id AND lower(btrim(cu.name)) = lower(btrim(v_row ->> 'business_name'));
        IF COALESCE(cardinality(v_accounts), 0) <> 1 THEN
          RAISE EXCEPTION '% account named "%"', CASE WHEN v_accounts IS NULL THEN 'No' ELSE 'More than one' END, left(COALESCE(v_row ->> 'business_name', ''), 60);
        END IF;
        INSERT INTO public.crm_contacts (company_id, customer_id, full_name, job_title, email, phone, notes, assigned_user_id)
        VALUES (_company_id, v_accounts[1], btrim(v_row ->> 'full_name'), NULLIF(btrim(v_row ->> 'job_title'), ''), NULLIF(btrim(v_row ->> 'email'), ''),
          NULLIF(btrim(v_row ->> 'phone'), ''), NULLIF(btrim(v_row ->> 'notes'), ''), v_owner);
      END IF;
      v_imported := v_imported + 1;
    EXCEPTION
      WHEN unique_violation THEN
        v_errors := v_errors || jsonb_build_array(jsonb_build_object('row', v_n, 'error', 'A record with this email already exists'));
      WHEN insufficient_privilege THEN
        v_errors := v_errors || jsonb_build_array(jsonb_build_object('row', v_n, 'error', 'You do not have permission to create this record'));
      WHEN OTHERS THEN
        v_errors := v_errors || jsonb_build_array(jsonb_build_object('row', v_n, 'error', SQLERRM));
    END;
  END LOOP;

  v_job := private.crm_log_import_job(_company_id, _module_key, _file_name, v_total, v_imported, v_errors);
  RETURN jsonb_build_object('job_id', v_job, 'total', v_total, 'imported', v_imported, 'failed', v_total - v_imported, 'errors', v_errors);
END $$;
REVOKE ALL ON FUNCTION public.crm_import_records(UUID, TEXT, TEXT, JSONB) FROM PUBLIC, anon;
GRANT EXECUTE ON FUNCTION public.crm_import_records(UUID, TEXT, TEXT, JSONB) TO authenticated;

-- 12) Trigger functions are never called directly
REVOKE ALL ON FUNCTION
  public.crm_validate_webhook_target_url(), public.crm_stamp_config_actor(),
  public.crm_validate_approval_request_insert(), public.crm_notify_approval_requested(),
  public.crm_enforce_approval_gate(), public.crm_validate_assignment_rule(), public.crm_validate_webform(),
  public.crm_validate_approval_process(), public.crm_validate_workflow_before_save(),
  public.crm_apply_assignment_before_insert(), public.crm_score_lead(),
  public.crm_run_lead_workflows(), public.crm_run_contact_workflows(), public.crm_run_deal_workflows(),
  public.crm_audit_settings_change(), public.crm_capture_deleted_note()
FROM PUBLIC, anon, authenticated;

NOTIFY pgrst, 'reload schema';
