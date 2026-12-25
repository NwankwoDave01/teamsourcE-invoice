-- TS-Flow Enterprise CRM — Phase 6: Account Profiles, Notes, Attachments, Preferences, Reports & Saved Reports
-- NOTE: Do NOT apply directly to live production without independent review and staging/branch RLS verification.
-- Strictly additive. Does NOT alter customers, invoices, NRS, or accounting tables.

-- 1) Additive CRM columns on existing CRM tables
ALTER TABLE public.crm_leads
  ADD COLUMN IF NOT EXISTS score INTEGER NOT NULL DEFAULT 0,
  ADD COLUMN IF NOT EXISTS score_updated_at TIMESTAMPTZ;

ALTER TABLE public.crm_deals
  ADD COLUMN IF NOT EXISTS lost_reason TEXT;

ALTER TABLE public.crm_activities
  ADD COLUMN IF NOT EXISTS priority TEXT NOT NULL DEFAULT 'normal'
    CHECK (priority IN ('low', 'normal', 'high', 'urgent'));

-- 2) Sidecar Account Profile table (keeps invoicing `customers` schema 100% untouched)
CREATE TABLE IF NOT EXISTS public.crm_account_profiles (
  customer_id UUID PRIMARY KEY REFERENCES public.customers(id) ON DELETE CASCADE,
  company_id UUID NOT NULL REFERENCES public.companies(id) ON DELETE CASCADE,
  account_owner_id UUID REFERENCES auth.users(id),
  parent_customer_id UUID REFERENCES public.customers(id) ON DELETE SET NULL,
  classification TEXT NOT NULL DEFAULT 'Standard'
    CHECK (classification IN ('Enterprise', 'Mid-Market', 'SMB', 'Partner', 'Government', 'Standard')),
  industry TEXT,
  website TEXT,
  employee_count INTEGER CHECK (employee_count IS NULL OR employee_count >= 0),
  annual_revenue NUMERIC(18, 2) CHECK (annual_revenue IS NULL OR annual_revenue >= 0),
  crm_notes TEXT,
  updated_by UUID REFERENCES auth.users(id),
  created_at TIMESTAMPTZ NOT NULL DEFAULT now(),
  updated_at TIMESTAMPTZ NOT NULL DEFAULT now()
);

CREATE INDEX IF NOT EXISTS crm_account_profiles_company_owner_idx
  ON public.crm_account_profiles (company_id, account_owner_id);

-- 3) Dedicated CRM Notes (linked to lead, contact, customer/account, or deal)
CREATE TABLE IF NOT EXISTS public.crm_notes (
  id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  company_id UUID NOT NULL REFERENCES public.companies(id) ON DELETE CASCADE,
  lead_id UUID REFERENCES public.crm_leads(id) ON DELETE CASCADE,
  contact_id UUID REFERENCES public.crm_contacts(id) ON DELETE CASCADE,
  customer_id UUID REFERENCES public.customers(id) ON DELETE CASCADE,
  deal_id UUID REFERENCES public.crm_deals(id) ON DELETE CASCADE,
  title TEXT,
  body TEXT NOT NULL CHECK (char_length(btrim(body)) BETWEEN 1 AND 10000),
  is_pinned BOOLEAN NOT NULL DEFAULT false,
  created_by UUID NOT NULL REFERENCES auth.users(id),
  created_at TIMESTAMPTZ NOT NULL DEFAULT now(),
  updated_at TIMESTAMPTZ NOT NULL DEFAULT now(),
  CHECK (num_nonnulls(lead_id, contact_id, customer_id, deal_id) >= 1)
);

CREATE INDEX IF NOT EXISTS crm_notes_company_lead_idx ON public.crm_notes (company_id, lead_id, created_at DESC) WHERE lead_id IS NOT NULL;
CREATE INDEX IF NOT EXISTS crm_notes_company_contact_idx ON public.crm_notes (company_id, contact_id, created_at DESC) WHERE contact_id IS NOT NULL;
CREATE INDEX IF NOT EXISTS crm_notes_company_customer_idx ON public.crm_notes (company_id, customer_id, created_at DESC) WHERE customer_id IS NOT NULL;
CREATE INDEX IF NOT EXISTS crm_notes_company_deal_idx ON public.crm_notes (company_id, deal_id, created_at DESC) WHERE deal_id IS NOT NULL;

-- 4) CRM Attachments / Documents metadata (tenant-prefixed private bucket storage)
CREATE TABLE IF NOT EXISTS public.crm_attachments (
  id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  company_id UUID NOT NULL REFERENCES public.companies(id) ON DELETE CASCADE,
  lead_id UUID REFERENCES public.crm_leads(id) ON DELETE CASCADE,
  contact_id UUID REFERENCES public.crm_contacts(id) ON DELETE CASCADE,
  customer_id UUID REFERENCES public.customers(id) ON DELETE CASCADE,
  deal_id UUID REFERENCES public.crm_deals(id) ON DELETE CASCADE,
  file_name TEXT NOT NULL CHECK (char_length(btrim(file_name)) BETWEEN 1 AND 255),
  storage_path TEXT NOT NULL UNIQUE,
  mime_type TEXT NOT NULL,
  size_bytes BIGINT NOT NULL CHECK (size_bytes > 0 AND size_bytes <= 26214400),
  uploaded_by UUID NOT NULL REFERENCES auth.users(id),
  created_at TIMESTAMPTZ NOT NULL DEFAULT now(),
  CHECK (num_nonnulls(lead_id, contact_id, customer_id, deal_id) >= 1)
);

CREATE INDEX IF NOT EXISTS crm_attachments_company_deal_idx ON public.crm_attachments (company_id, deal_id, created_at DESC) WHERE deal_id IS NOT NULL;
CREATE INDEX IF NOT EXISTS crm_attachments_company_lead_idx ON public.crm_attachments (company_id, lead_id, created_at DESC) WHERE lead_id IS NOT NULL;
CREATE INDEX IF NOT EXISTS crm_attachments_company_contact_idx ON public.crm_attachments (company_id, contact_id, created_at DESC) WHERE contact_id IS NOT NULL;
CREATE INDEX IF NOT EXISTS crm_attachments_company_customer_idx ON public.crm_attachments (company_id, customer_id, created_at DESC) WHERE customer_id IS NOT NULL;

-- 5) Per-user CRM Preferences (persisted column sets, page sizes, sort, default landing)
CREATE TABLE IF NOT EXISTS public.crm_user_preferences (
  company_id UUID NOT NULL REFERENCES public.companies(id) ON DELETE CASCADE,
  user_id UUID NOT NULL REFERENCES auth.users(id) ON DELETE CASCADE,
  default_module TEXT NOT NULL DEFAULT 'dashboard'
    CHECK (default_module IN ('dashboard', 'leads', 'contacts', 'accounts', 'deals', 'activities')),
  default_page_size INTEGER NOT NULL DEFAULT 25 CHECK (default_page_size IN (10, 25, 50, 100)),
  default_date_range TEXT NOT NULL DEFAULT 'this_month'
    CHECK (default_date_range IN ('this_week', 'this_month', 'last_30_days', 'this_quarter', 'this_year')),
  column_preferences JSONB NOT NULL DEFAULT '{}'::JSONB,
  sort_preferences JSONB NOT NULL DEFAULT '{}'::JSONB,
  dashboard_layout JSONB NOT NULL DEFAULT '{}'::JSONB,
  updated_at TIMESTAMPTZ NOT NULL DEFAULT now(),
  PRIMARY KEY (company_id, user_id)
);

-- 6) Custom Saved Reports
CREATE TABLE IF NOT EXISTS public.crm_saved_reports (
  id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  company_id UUID NOT NULL REFERENCES public.companies(id) ON DELETE CASCADE,
  name TEXT NOT NULL CHECK (char_length(btrim(name)) BETWEEN 1 AND 100),
  description TEXT,
  report_type TEXT NOT NULL CHECK (report_type IN ('sales', 'leads', 'activities', 'performance', 'custom')),
  config JSONB NOT NULL DEFAULT '{}'::JSONB,
  visibility TEXT NOT NULL DEFAULT 'personal' CHECK (visibility IN ('personal', 'shared')),
  created_by UUID NOT NULL REFERENCES auth.users(id),
  created_at TIMESTAMPTZ NOT NULL DEFAULT now(),
  updated_at TIMESTAMPTZ NOT NULL DEFAULT now()
);

CREATE INDEX IF NOT EXISTS crm_saved_reports_company_idx ON public.crm_saved_reports (company_id, visibility, created_at DESC);

-- Enable RLS + restrictive MFA gate on all new Phase 6 tables
DO $$
DECLARE
  t TEXT;
BEGIN
  FOREACH t IN ARRAY ARRAY['crm_account_profiles', 'crm_notes', 'crm_attachments', 'crm_user_preferences', 'crm_saved_reports'] LOOP
    EXECUTE format('ALTER TABLE public.%I ENABLE ROW LEVEL SECURITY', t);
    EXECUTE format('DROP POLICY IF EXISTS tsflow_mfa_aal2_gate ON public.%I', t);
    EXECUTE format(
      'CREATE POLICY tsflow_mfa_aal2_gate ON public.%I AS RESTRICTIVE FOR ALL TO authenticated '
      'USING (private.current_authenticated_session_is_active(auth.uid()) AND (NOT private.user_mfa_needs_aal2(auth.uid()) OR COALESCE(auth.jwt() ->> ''aal'', '''') = ''aal2'')) '
      'WITH CHECK (private.current_authenticated_session_is_active(auth.uid()) AND (NOT private.user_mfa_needs_aal2(auth.uid()) OR COALESCE(auth.jwt() ->> ''aal'', '''') = ''aal2''))',
      t
    );
    -- Supabase default privileges grant ALL on new public tables to authenticated,
    -- so it must be revoked explicitly before the intended privileges are granted.
    EXECUTE format('REVOKE ALL ON TABLE public.%I FROM PUBLIC, anon, authenticated', t);
    EXECUTE format('GRANT SELECT, INSERT, DELETE ON TABLE public.%I TO authenticated', t);
    IF t <> 'crm_attachments' THEN
      EXECUTE format('GRANT UPDATE ON TABLE public.%I TO authenticated', t);
    END IF;
    EXECUTE format('GRANT SELECT, INSERT, UPDATE, DELETE ON TABLE public.%I TO service_role', t);
  END LOOP;
END $$;

-- Notes and attachments inherit the visibility of every record they are linked to.
-- Without this, any CRM member could read notes on leads and deals that the
-- lead/contact/deal policies hide from them.
CREATE OR REPLACE FUNCTION public.crm_can_read_record_link(
  _company_id UUID, _lead_id UUID, _contact_id UUID, _customer_id UUID, _deal_id UUID
)
RETURNS BOOLEAN
LANGUAGE SQL
STABLE
SECURITY DEFINER
SET search_path = ''
AS $$
  SELECT public.crm_is_member(_company_id)
    AND num_nonnulls(_lead_id, _contact_id, _customer_id, _deal_id) >= 1
    AND (_lead_id IS NULL OR EXISTS (
      SELECT 1 FROM public.crm_leads l
      WHERE l.id = _lead_id AND l.company_id = _company_id
        AND public.crm_can_read_lead(l.company_id, l.assigned_user_id)))
    AND (_contact_id IS NULL OR EXISTS (
      SELECT 1 FROM public.crm_contacts c
      WHERE c.id = _contact_id AND c.company_id = _company_id
        AND public.crm_can_read_contact(c.company_id, c.assigned_user_id)))
    AND (_deal_id IS NULL OR EXISTS (
      SELECT 1 FROM public.crm_deals d
      WHERE d.id = _deal_id AND d.company_id = _company_id
        AND public.crm_can_read_deal(d.company_id, d.owner_id)))
    AND (_customer_id IS NULL OR EXISTS (
      SELECT 1 FROM public.customers cu
      WHERE cu.id = _customer_id AND cu.company_id = _company_id));
$$;

-- Adding a note or file needs more than read access: finance officers may annotate
-- anything they can read; everyone else must be able to manage each linked record.
CREATE OR REPLACE FUNCTION public.crm_can_annotate_record_link(
  _company_id UUID, _lead_id UUID, _contact_id UUID, _customer_id UUID, _deal_id UUID
)
RETURNS BOOLEAN
LANGUAGE SQL
STABLE
SECURITY DEFINER
SET search_path = ''
AS $$
  SELECT public.crm_can_read_record_link(_company_id, _lead_id, _contact_id, _customer_id, _deal_id)
    AND (
      public.crm_is_company_admin(_company_id)
      OR public.crm_is_finance_officer(_company_id)
      OR (
        (_lead_id IS NULL OR EXISTS (
          SELECT 1 FROM public.crm_leads l
          WHERE l.id = _lead_id AND public.crm_can_manage_lead(l.company_id, l.assigned_user_id)))
        AND (_contact_id IS NULL OR EXISTS (
          SELECT 1 FROM public.crm_contacts c
          WHERE c.id = _contact_id AND public.crm_can_manage_contact(c.company_id, c.assigned_user_id)))
        AND (_deal_id IS NULL OR EXISTS (
          SELECT 1 FROM public.crm_deals d
          WHERE d.id = _deal_id AND public.crm_can_manage_deal(d.company_id, d.owner_id)))
        AND (
          num_nonnulls(_lead_id, _contact_id, _deal_id) >= 1
          OR public.crm_is_staff_user(_company_id)
          OR public.crm_has_permission(_company_id, 'crm.contacts.write', auth.uid())
          OR public.crm_has_permission(_company_id, 'crm.deals.write', auth.uid())
        )
      )
    );
$$;

REVOKE ALL ON FUNCTION public.crm_can_read_record_link(UUID, UUID, UUID, UUID, UUID),
  public.crm_can_annotate_record_link(UUID, UUID, UUID, UUID, UUID) FROM PUBLIC, anon;
GRANT EXECUTE ON FUNCTION public.crm_can_read_record_link(UUID, UUID, UUID, UUID, UUID),
  public.crm_can_annotate_record_link(UUID, UUID, UUID, UUID, UUID) TO authenticated;

-- Policies: crm_account_profiles
DROP POLICY IF EXISTS crm_account_profiles_select ON public.crm_account_profiles;
CREATE POLICY crm_account_profiles_select ON public.crm_account_profiles
  FOR SELECT TO authenticated USING (public.crm_is_member(company_id));
DROP POLICY IF EXISTS crm_account_profiles_write ON public.crm_account_profiles;
CREATE POLICY crm_account_profiles_write ON public.crm_account_profiles
  FOR ALL TO authenticated
  USING (public.crm_is_company_admin(company_id) OR public.crm_is_finance_officer(company_id) OR public.crm_has_permission(company_id, 'crm.contacts.write', account_owner_id) OR public.crm_has_permission(company_id, 'crm.deals.write', account_owner_id))
  WITH CHECK (public.crm_is_company_admin(company_id) OR public.crm_is_finance_officer(company_id) OR public.crm_has_permission(company_id, 'crm.contacts.write', account_owner_id) OR public.crm_has_permission(company_id, 'crm.deals.write', account_owner_id));

-- Policies: crm_notes
-- Authorship immutability & administrator moderation contract:
--   * created_by and company_id are strictly immutable after INSERT (enforced by crm_notes_validate_tenant).
--   * Authors can update/delete their own notes; company admins and CRM profile managers (crm.profiles.manage)
--     may edit content/pin status or delete any note in their company for moderation, without altering created_by.
DROP POLICY IF EXISTS crm_notes_select ON public.crm_notes;
CREATE POLICY crm_notes_select ON public.crm_notes
  FOR SELECT TO authenticated USING (public.crm_can_read_record_link(company_id, lead_id, contact_id, customer_id, deal_id));
DROP POLICY IF EXISTS crm_notes_insert ON public.crm_notes;
CREATE POLICY crm_notes_insert ON public.crm_notes
  FOR INSERT TO authenticated
  WITH CHECK (created_by = (SELECT auth.uid()) AND public.crm_can_annotate_record_link(company_id, lead_id, contact_id, customer_id, deal_id));
DROP POLICY IF EXISTS crm_notes_update ON public.crm_notes;
CREATE POLICY crm_notes_update ON public.crm_notes
  FOR UPDATE TO authenticated
  USING (public.crm_can_read_record_link(company_id, lead_id, contact_id, customer_id, deal_id) AND (created_by = (SELECT auth.uid()) OR public.crm_is_company_admin(company_id) OR public.crm_has_permission(company_id, 'crm.profiles.manage', NULL)))
  WITH CHECK (public.crm_can_read_record_link(company_id, lead_id, contact_id, customer_id, deal_id) AND (created_by = (SELECT auth.uid()) OR public.crm_is_company_admin(company_id) OR public.crm_has_permission(company_id, 'crm.profiles.manage', NULL)));
DROP POLICY IF EXISTS crm_notes_delete ON public.crm_notes;
CREATE POLICY crm_notes_delete ON public.crm_notes
  FOR DELETE TO authenticated
  USING (public.crm_can_read_record_link(company_id, lead_id, contact_id, customer_id, deal_id) AND (created_by = (SELECT auth.uid()) OR public.crm_is_company_admin(company_id) OR public.crm_has_permission(company_id, 'crm.profiles.manage', NULL)));

-- Policies: crm_attachments
DROP POLICY IF EXISTS crm_attachments_select ON public.crm_attachments;
CREATE POLICY crm_attachments_select ON public.crm_attachments
  FOR SELECT TO authenticated USING (public.crm_can_read_record_link(company_id, lead_id, contact_id, customer_id, deal_id) AND storage_path LIKE company_id::TEXT || '/%');
DROP POLICY IF EXISTS crm_attachments_insert ON public.crm_attachments;
CREATE POLICY crm_attachments_insert ON public.crm_attachments
  FOR INSERT TO authenticated
  WITH CHECK (public.crm_can_annotate_record_link(company_id, lead_id, contact_id, customer_id, deal_id) AND uploaded_by = (SELECT auth.uid()) AND storage_path LIKE company_id::TEXT || '/%');
DROP POLICY IF EXISTS crm_attachments_delete ON public.crm_attachments;
CREATE POLICY crm_attachments_delete ON public.crm_attachments
  FOR DELETE TO authenticated
  USING (public.crm_can_read_record_link(company_id, lead_id, contact_id, customer_id, deal_id) AND (uploaded_by = (SELECT auth.uid()) OR public.crm_is_company_admin(company_id) OR public.crm_has_permission(company_id, 'crm.profiles.manage', NULL)));

-- Policies: crm_user_preferences
DROP POLICY IF EXISTS crm_user_preferences_own ON public.crm_user_preferences;
CREATE POLICY crm_user_preferences_own ON public.crm_user_preferences
  FOR ALL TO authenticated
  USING (public.crm_is_member(company_id) AND user_id = (SELECT auth.uid()))
  WITH CHECK (public.crm_is_member(company_id) AND user_id = (SELECT auth.uid()));

-- Policies: crm_saved_reports
DROP POLICY IF EXISTS crm_saved_reports_select ON public.crm_saved_reports;
CREATE POLICY crm_saved_reports_select ON public.crm_saved_reports
  FOR SELECT TO authenticated
  USING (public.crm_is_member(company_id) AND (visibility = 'shared' OR created_by = (SELECT auth.uid())));
DROP POLICY IF EXISTS crm_saved_reports_insert ON public.crm_saved_reports;
CREATE POLICY crm_saved_reports_insert ON public.crm_saved_reports
  FOR INSERT TO authenticated
  WITH CHECK (public.crm_is_member(company_id) AND created_by = (SELECT auth.uid()) AND (visibility = 'personal' OR public.crm_can_manage_shared_views(company_id)));
DROP POLICY IF EXISTS crm_saved_reports_update ON public.crm_saved_reports;
CREATE POLICY crm_saved_reports_update ON public.crm_saved_reports
  FOR UPDATE TO authenticated
  USING (public.crm_is_member(company_id) AND ((visibility = 'personal' AND created_by = (SELECT auth.uid())) OR (visibility = 'shared' AND public.crm_can_manage_shared_views(company_id))))
  WITH CHECK (public.crm_is_member(company_id) AND ((visibility = 'personal' AND created_by = (SELECT auth.uid())) OR (visibility = 'shared' AND public.crm_can_manage_shared_views(company_id))));
DROP POLICY IF EXISTS crm_saved_reports_delete ON public.crm_saved_reports;
CREATE POLICY crm_saved_reports_delete ON public.crm_saved_reports
  FOR DELETE TO authenticated
  USING (public.crm_is_member(company_id) AND ((visibility = 'personal' AND created_by = (SELECT auth.uid())) OR (visibility = 'shared' AND public.crm_can_manage_shared_views(company_id))));

-- 7) Server-side Dashboard Summary RPC (SECURITY INVOKER, respects RLS)
CREATE OR REPLACE FUNCTION public.crm_dashboard_summary(
  _company_id UUID,
  _from TIMESTAMPTZ,
  _to TIMESTAMPTZ,
  _owner_id UUID DEFAULT NULL
)
RETURNS JSONB
LANGUAGE plpgsql
STABLE
SECURITY INVOKER
SET search_path = ''
AS $$
DECLARE
  v_span INTERVAL := GREATEST(_to - _from, INTERVAL '1 day');
  v_prev_from TIMESTAMPTZ := _from - v_span;
  v_prev_to TIMESTAMPTZ := _from;
  v_res JSONB;
BEGIN
  IF auth.uid() IS NULL
     OR NOT private.current_authenticated_session_is_active(auth.uid())
     OR (private.user_mfa_needs_aal2(auth.uid()) AND COALESCE(auth.jwt() ->> 'aal', '') <> 'aal2') THEN
    RAISE EXCEPTION 'An active MFA-verified session is required' USING ERRCODE = '42501';
  END IF;
  IF NOT public.crm_is_member(_company_id) THEN
    RAISE EXCEPTION 'Company access denied' USING ERRCODE = '42501';
  END IF;

  SELECT jsonb_build_object(
    'kpis', jsonb_build_object(
      'total_leads', (SELECT count(*) FROM public.crm_leads l WHERE l.company_id = _company_id AND (_owner_id IS NULL OR l.assigned_user_id = _owner_id)),
      'new_leads', (SELECT count(*) FROM public.crm_leads l WHERE l.company_id = _company_id AND l.created_at >= _from AND l.created_at <= _to AND (_owner_id IS NULL OR l.assigned_user_id = _owner_id)),
      'prev_new_leads', (SELECT count(*) FROM public.crm_leads l WHERE l.company_id = _company_id AND l.created_at >= v_prev_from AND l.created_at < v_prev_to AND (_owner_id IS NULL OR l.assigned_user_id = _owner_id)),
      'qualified_leads', (SELECT count(*) FROM public.crm_leads l WHERE l.company_id = _company_id AND l.status = 'Qualified' AND (_owner_id IS NULL OR l.assigned_user_id = _owner_id)),
      'converted_leads', (SELECT count(*) FROM public.crm_leads l WHERE l.company_id = _company_id AND l.status = 'Converted' AND (_owner_id IS NULL OR l.assigned_user_id = _owner_id)),
      'total_contacts', (SELECT count(*) FROM public.crm_contacts c WHERE c.company_id = _company_id AND (_owner_id IS NULL OR c.assigned_user_id = _owner_id)),
      'total_accounts', (SELECT count(*) FROM public.customers cu WHERE cu.company_id = _company_id),
      'open_deals_count', (SELECT count(*) FROM public.crm_deals d JOIN public.crm_pipeline_stages s ON s.id = d.stage_id WHERE d.company_id = _company_id AND NOT s.is_won AND NOT s.is_lost AND (_owner_id IS NULL OR d.owner_id = _owner_id)),
      'open_deals_value', COALESCE((SELECT sum(d.amount) FROM public.crm_deals d JOIN public.crm_pipeline_stages s ON s.id = d.stage_id WHERE d.company_id = _company_id AND NOT s.is_won AND NOT s.is_lost AND (_owner_id IS NULL OR d.owner_id = _owner_id)), 0),
      'won_deals_count', (SELECT count(*) FROM public.crm_deals d JOIN public.crm_pipeline_stages s ON s.id = d.stage_id WHERE d.company_id = _company_id AND s.is_won AND d.updated_at >= _from AND d.updated_at <= _to AND (_owner_id IS NULL OR d.owner_id = _owner_id)),
      'won_deals_value', COALESCE((SELECT sum(d.amount) FROM public.crm_deals d JOIN public.crm_pipeline_stages s ON s.id = d.stage_id WHERE d.company_id = _company_id AND s.is_won AND d.updated_at >= _from AND d.updated_at <= _to AND (_owner_id IS NULL OR d.owner_id = _owner_id)), 0),
      'prev_won_deals_value', COALESCE((SELECT sum(d.amount) FROM public.crm_deals d JOIN public.crm_pipeline_stages s ON s.id = d.stage_id WHERE d.company_id = _company_id AND s.is_won AND d.updated_at >= v_prev_from AND d.updated_at < v_prev_to AND (_owner_id IS NULL OR d.owner_id = _owner_id)), 0),
      'lost_deals_count', (SELECT count(*) FROM public.crm_deals d JOIN public.crm_pipeline_stages s ON s.id = d.stage_id WHERE d.company_id = _company_id AND s.is_lost AND (_owner_id IS NULL OR d.owner_id = _owner_id)),
      'activities_due', (SELECT count(*) FROM public.crm_activities a WHERE a.company_id = _company_id AND a.completed_at IS NULL AND a.due_at IS NOT NULL AND a.due_at <= now() + INTERVAL '7 days' AND (_owner_id IS NULL OR a.assigned_user_id = _owner_id)),
      'overdue_activities', (SELECT count(*) FROM public.crm_activities a WHERE a.company_id = _company_id AND a.completed_at IS NULL AND a.due_at IS NOT NULL AND a.due_at < now() AND (_owner_id IS NULL OR a.assigned_user_id = _owner_id))
    ),
    'lead_status_counts', COALESCE((
      SELECT jsonb_object_agg(x.status, x.cnt)
      FROM (SELECT l.status, count(*)::INT AS cnt FROM public.crm_leads l WHERE l.company_id = _company_id AND (_owner_id IS NULL OR l.assigned_user_id = _owner_id) GROUP BY l.status) x
    ), '{}'::JSONB),
    'pipeline_funnel', COALESCE((
      SELECT jsonb_agg(jsonb_build_object(
        'stage_id', f.stage_id,
        'stage_name', f.stage_name,
        'position', f.position,
        'is_won', f.is_won,
        'is_lost', f.is_lost,
        'count', f.cnt,
        'total_amount', f.total_amount
      ) ORDER BY f.position)
      FROM (
        SELECT s.id AS stage_id, s.name AS stage_name, s.position, s.is_won, s.is_lost,
               count(d.id)::INT AS cnt, COALESCE(sum(d.amount), 0) AS total_amount
        FROM public.crm_pipeline_stages s
        LEFT JOIN public.crm_deals d ON d.stage_id = s.id AND d.company_id = _company_id AND (_owner_id IS NULL OR d.owner_id = _owner_id)
        WHERE s.company_id = _company_id AND s.is_active AND NOT s.is_lost
        GROUP BY s.id, s.name, s.position, s.is_won, s.is_lost
      ) f
    ), '[]'::JSONB),
    'deal_trend', COALESCE((
      SELECT jsonb_agg(jsonb_build_object(
        'bucket', 'Week ' || (g.n + 1),
        'current_value', COALESCE((SELECT sum(d.amount) FROM public.crm_deals d WHERE d.company_id = _company_id
          AND d.created_at >= _from + g.n * INTERVAL '7 days' AND d.created_at < _from + (g.n + 1) * INTERVAL '7 days' AND d.created_at <= _to
          AND (_owner_id IS NULL OR d.owner_id = _owner_id)), 0),
        'previous_value', COALESCE((SELECT sum(d.amount) FROM public.crm_deals d WHERE d.company_id = _company_id
          AND d.created_at >= v_prev_from + g.n * INTERVAL '7 days' AND d.created_at < v_prev_from + (g.n + 1) * INTERVAL '7 days' AND d.created_at < v_prev_to
          AND (_owner_id IS NULL OR d.owner_id = _owner_id)), 0)
      ) ORDER BY g.n)
      FROM generate_series(0, LEAST(CEIL(EXTRACT(EPOCH FROM v_span) / 604800.0)::INTEGER, 53) - 1) AS g(n)
    ), '[]'::JSONB),
    'upcoming_activities', COALESCE((
      SELECT jsonb_agg(jsonb_build_object('id', u.id, 'subject', u.subject, 'activity_type', u.activity_type, 'due_at', u.due_at, 'priority', u.priority, 'deal_id', u.deal_id, 'lead_id', u.lead_id, 'contact_id', u.contact_id))
      FROM (
        SELECT a.id, a.subject, a.activity_type, a.due_at, a.priority, a.deal_id, a.lead_id, a.contact_id
        FROM public.crm_activities a
        WHERE a.company_id = _company_id AND a.completed_at IS NULL AND a.due_at IS NOT NULL
          AND (_owner_id IS NULL OR a.assigned_user_id = _owner_id)
        ORDER BY a.due_at ASC
        LIMIT 6
      ) u
    ), '[]'::JSONB),
    'recent_records', COALESCE((
      SELECT jsonb_agg(row_to_json(rr))
      FROM (
        (SELECT 'deal' AS module_key, d.id, d.title AS label, d.currency || ' ' || d.amount::TEXT AS meta, d.updated_at, '/app/crm/deals/' || d.id::TEXT AS route FROM public.crm_deals d WHERE d.company_id = _company_id AND (_owner_id IS NULL OR d.owner_id = _owner_id) ORDER BY d.updated_at DESC LIMIT 3)
        UNION ALL
        (SELECT 'lead' AS module_key, l.id, COALESCE(NULLIF(l.business_name, ''), l.full_name) AS label, l.status AS meta, l.updated_at, '/app/crm/leads/' || l.id::TEXT AS route FROM public.crm_leads l WHERE l.company_id = _company_id AND (_owner_id IS NULL OR l.assigned_user_id = _owner_id) ORDER BY l.updated_at DESC LIMIT 3)
        UNION ALL
        (SELECT 'contact' AS module_key, c.id, c.full_name AS label, COALESCE(c.job_title, 'Contact') AS meta, c.updated_at, '/app/crm/contacts/' || c.id::TEXT AS route FROM public.crm_contacts c WHERE c.company_id = _company_id AND (_owner_id IS NULL OR c.assigned_user_id = _owner_id) ORDER BY c.updated_at DESC LIMIT 2)
        ORDER BY updated_at DESC LIMIT 6
      ) rr
    ), '[]'::JSONB)
  ) INTO v_res;

  RETURN v_res;
END $$;

REVOKE ALL ON FUNCTION public.crm_dashboard_summary(UUID, TIMESTAMPTZ, TIMESTAMPTZ, UUID) FROM PUBLIC, anon;
GRANT EXECUTE ON FUNCTION public.crm_dashboard_summary(UUID, TIMESTAMPTZ, TIMESTAMPTZ, UUID) TO authenticated;

-- 8) Server-side CRM Analytics Report RPC (SECURITY INVOKER)
CREATE OR REPLACE FUNCTION public.crm_analytics_report(
  _company_id UUID,
  _report_type TEXT,
  _from TIMESTAMPTZ,
  _to TIMESTAMPTZ,
  _pipeline_id UUID DEFAULT NULL,
  _owner_id UUID DEFAULT NULL
)
RETURNS JSONB
LANGUAGE plpgsql
STABLE
SECURITY INVOKER
SET search_path = ''
AS $$
DECLARE
  v_res JSONB := '{}'::JSONB;
BEGIN
  IF auth.uid() IS NULL
     OR NOT private.current_authenticated_session_is_active(auth.uid())
     OR (private.user_mfa_needs_aal2(auth.uid()) AND COALESCE(auth.jwt() ->> 'aal', '') <> 'aal2') THEN
    RAISE EXCEPTION 'An active MFA-verified session is required' USING ERRCODE = '42501';
  END IF;
  IF NOT public.crm_is_member(_company_id) THEN
    RAISE EXCEPTION 'Company access denied' USING ERRCODE = '42501';
  END IF;

  -- "All time" is sent as NULL bounds; comparing with NULL silently returned zeros.
  _from := COALESCE(_from, '-infinity'::TIMESTAMPTZ);
  _to := COALESCE(_to, 'infinity'::TIMESTAMPTZ);

  IF _report_type IN ('sales', 'performance') THEN
    SELECT jsonb_build_object(
      'kpis', jsonb_build_object(
        'total_revenue', COALESCE(sum(d.amount) FILTER (WHERE s.is_won), 0),
        'won_deals', count(*) FILTER (WHERE s.is_won),
        'lost_deals', count(*) FILTER (WHERE s.is_lost),
        'open_deals', count(*) FILTER (WHERE NOT s.is_won AND NOT s.is_lost),
        'pipeline_value', COALESCE(sum(d.amount) FILTER (WHERE NOT s.is_won AND NOT s.is_lost), 0),
        'weighted_forecast', COALESCE(sum(d.amount * s.probability / 100.0) FILTER (WHERE NOT s.is_won AND NOT s.is_lost), 0),
        'avg_deal_size', COALESCE(avg(d.amount) FILTER (WHERE s.is_won), 0),
        'win_rate', CASE WHEN count(*) FILTER (WHERE s.is_won OR s.is_lost) > 0
          THEN round((count(*) FILTER (WHERE s.is_won))::NUMERIC / (count(*) FILTER (WHERE s.is_won OR s.is_lost)) * 100, 1)
          ELSE 0 END
      ),
      'by_stage', COALESCE((
        SELECT jsonb_agg(jsonb_build_object('name', x.name, 'count', x.cnt, 'amount', x.amt, 'is_won', x.is_won, 'is_lost', x.is_lost) ORDER BY x.position)
        FROM (
          SELECT s2.name, s2.position, s2.is_won, s2.is_lost, count(d2.id)::INT AS cnt, COALESCE(sum(d2.amount), 0) AS amt
          FROM public.crm_pipeline_stages s2
          LEFT JOIN public.crm_deals d2
            ON d2.stage_id = s2.id AND d2.company_id = _company_id
           AND d2.created_at >= _from AND d2.created_at <= _to
           AND (_owner_id IS NULL OR d2.owner_id = _owner_id)
          WHERE s2.company_id = _company_id AND (_pipeline_id IS NULL OR s2.pipeline_id = _pipeline_id)
          GROUP BY s2.name, s2.position, s2.is_won, s2.is_lost
        ) x
      ), '[]'::JSONB),
      'by_owner', COALESCE((
        SELECT jsonb_agg(jsonb_build_object('owner_id', o.owner_id, 'won_amount', o.won_amt, 'open_amount', o.open_amt, 'count', o.cnt, 'won_count', o.won_cnt) ORDER BY o.won_amt DESC)
        FROM (
          SELECT d3.owner_id, count(*)::INT AS cnt,
                 (count(*) FILTER (WHERE s3.is_won))::INT AS won_cnt,
                 COALESCE(sum(d3.amount) FILTER (WHERE s3.is_won), 0) AS won_amt,
                 COALESCE(sum(d3.amount) FILTER (WHERE NOT s3.is_won AND NOT s3.is_lost), 0) AS open_amt
          FROM public.crm_deals d3
          JOIN public.crm_pipeline_stages s3 ON s3.id = d3.stage_id
          WHERE d3.company_id = _company_id AND d3.created_at >= _from AND d3.created_at <= _to
            AND (_pipeline_id IS NULL OR d3.pipeline_id = _pipeline_id)
            AND (_owner_id IS NULL OR d3.owner_id = _owner_id)
          GROUP BY d3.owner_id
        ) o
      ), '[]'::JSONB),
      'trend', COALESCE((
        SELECT jsonb_agg(jsonb_build_object('period', t.period, 'created_amount', t.created_amt, 'won_amount', t.won_amt, 'count', t.cnt) ORDER BY t.period)
        FROM (
          SELECT to_char(date_trunc('week', d4.created_at), 'YYYY-MM-DD') AS period,
                 count(*)::INT AS cnt,
                 COALESCE(sum(d4.amount), 0) AS created_amt,
                 COALESCE(sum(d4.amount) FILTER (WHERE s4.is_won), 0) AS won_amt
          FROM public.crm_deals d4
          JOIN public.crm_pipeline_stages s4 ON s4.id = d4.stage_id
          WHERE d4.company_id = _company_id AND d4.created_at >= _from AND d4.created_at <= _to
            AND (_pipeline_id IS NULL OR d4.pipeline_id = _pipeline_id)
            AND (_owner_id IS NULL OR d4.owner_id = _owner_id)
          GROUP BY 1
        ) t
      ), '[]'::JSONB)
    ) INTO v_res
    FROM public.crm_deals d
    JOIN public.crm_pipeline_stages s ON s.id = d.stage_id
    WHERE d.company_id = _company_id
      AND d.created_at >= _from AND d.created_at <= _to
      AND (_pipeline_id IS NULL OR d.pipeline_id = _pipeline_id)
      AND (_owner_id IS NULL OR d.owner_id = _owner_id);

  ELSIF _report_type = 'leads' THEN
    SELECT jsonb_build_object(
      'kpis', jsonb_build_object(
        'total', count(*),
        'qualified', count(*) FILTER (WHERE status = 'Qualified'),
        'converted', count(*) FILTER (WHERE status = 'Converted'),
        'unqualified', count(*) FILTER (WHERE status = 'Unqualified'),
        'conversion_rate', CASE WHEN count(*) > 0 THEN round((count(*) FILTER (WHERE status = 'Converted'))::NUMERIC / count(*) * 100, 1) ELSE 0 END,
        'avg_score', COALESCE(round(avg(score), 1), 0)
      ),
      'by_status', COALESCE((SELECT jsonb_agg(jsonb_build_object('name', s.status, 'count', s.cnt)) FROM (SELECT status, count(*)::INT AS cnt FROM public.crm_leads WHERE company_id = _company_id AND created_at >= _from AND created_at <= _to AND (_owner_id IS NULL OR assigned_user_id = _owner_id) GROUP BY status) s), '[]'::JSONB),
      'by_source', COALESCE((SELECT jsonb_agg(jsonb_build_object('name', s.source, 'count', s.cnt, 'converted', s.conv) ORDER BY s.cnt DESC) FROM (SELECT source, count(*)::INT AS cnt, (count(*) FILTER (WHERE status = 'Converted'))::INT AS conv FROM public.crm_leads WHERE company_id = _company_id AND created_at >= _from AND created_at <= _to AND (_owner_id IS NULL OR assigned_user_id = _owner_id) GROUP BY source) s), '[]'::JSONB)
    ) INTO v_res
    FROM public.crm_leads
    WHERE company_id = _company_id AND created_at >= _from AND created_at <= _to
      AND (_owner_id IS NULL OR assigned_user_id = _owner_id);

  ELSIF _report_type = 'activities' THEN
    SELECT jsonb_build_object(
      'kpis', jsonb_build_object(
        'total', count(*),
        'completed', count(*) FILTER (WHERE completed_at IS NOT NULL),
        'open', count(*) FILTER (WHERE completed_at IS NULL),
        'overdue', count(*) FILTER (WHERE completed_at IS NULL AND due_at IS NOT NULL AND due_at < now()),
        'completion_rate', CASE WHEN count(*) > 0 THEN round((count(*) FILTER (WHERE completed_at IS NOT NULL))::NUMERIC / count(*) * 100, 1) ELSE 0 END
      ),
      'by_type', COALESCE((SELECT jsonb_agg(jsonb_build_object('name', x.activity_type, 'count', x.cnt, 'completed', x.done, 'overdue', x.late)) FROM (SELECT activity_type, count(*)::INT AS cnt, (count(*) FILTER (WHERE completed_at IS NULL AND due_at < now()))::INT AS late, count(*) FILTER (WHERE completed_at IS NOT NULL)::INT AS done FROM public.crm_activities WHERE company_id = _company_id AND created_at >= _from AND created_at <= _to AND (_owner_id IS NULL OR assigned_user_id = _owner_id) GROUP BY activity_type) x), '[]'::JSONB),
      'by_owner', COALESCE((SELECT jsonb_agg(jsonb_build_object('owner_id', x.assigned_user_id, 'count', x.cnt, 'completed', x.done) ORDER BY x.cnt DESC) FROM (SELECT assigned_user_id, count(*)::INT AS cnt, count(*) FILTER (WHERE completed_at IS NOT NULL)::INT AS done FROM public.crm_activities WHERE company_id = _company_id AND created_at >= _from AND created_at <= _to AND (_owner_id IS NULL OR assigned_user_id = _owner_id) GROUP BY assigned_user_id) x), '[]'::JSONB)
    ) INTO v_res
    FROM public.crm_activities
    WHERE company_id = _company_id AND created_at >= _from AND created_at <= _to
      AND (_owner_id IS NULL OR assigned_user_id = _owner_id);
  ELSE
    RAISE EXCEPTION 'Unsupported report type: %', _report_type;
  END IF;

  RETURN COALESCE(v_res, '{}'::JSONB);
END $$;

REVOKE ALL ON FUNCTION public.crm_analytics_report(UUID, TEXT, TIMESTAMPTZ, TIMESTAMPTZ, UUID, UUID) FROM PUBLIC, anon;
GRANT EXECUTE ON FUNCTION public.crm_analytics_report(UUID, TEXT, TIMESTAMPTZ, TIMESTAMPTZ, UUID, UUID) TO authenticated;

-- 9) Cross-tenant entity reference & immutability guards for Phase 6 tables
CREATE OR REPLACE FUNCTION public.crm_validate_account_profile_tenant()
RETURNS TRIGGER
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = ''
AS $$
BEGIN
  IF TG_OP = 'UPDATE' THEN
    NEW.company_id := OLD.company_id;
    NEW.customer_id := OLD.customer_id;
    NEW.created_at := OLD.created_at;
  END IF;
  IF auth.uid() IS NOT NULL THEN
    NEW.updated_by := auth.uid();
  END IF;

  IF NOT EXISTS (
    SELECT 1 FROM public.customers cu
    WHERE cu.id = NEW.customer_id AND cu.company_id = NEW.company_id
  ) THEN
    RAISE EXCEPTION 'Account profile customer must belong to the same company' USING ERRCODE = '42501';
  END IF;

  IF NEW.parent_customer_id IS NOT NULL AND NOT EXISTS (
    SELECT 1 FROM public.customers cu
    WHERE cu.id = NEW.parent_customer_id AND cu.company_id = NEW.company_id
  ) THEN
    RAISE EXCEPTION 'Parent customer must belong to the same company' USING ERRCODE = '42501';
  END IF;

  IF NEW.account_owner_id IS NOT NULL AND NOT EXISTS (
    SELECT 1 FROM public.company_members m
    WHERE m.company_id = NEW.company_id AND m.user_id = NEW.account_owner_id AND m.status = 'Active'
  ) THEN
    RAISE EXCEPTION 'Account owner must be an active member of this company' USING ERRCODE = '42501';
  END IF;

  NEW.updated_at := now();
  RETURN NEW;
END $$;

DROP TRIGGER IF EXISTS crm_account_profiles_validate_tenant ON public.crm_account_profiles;
CREATE TRIGGER crm_account_profiles_validate_tenant
  BEFORE INSERT OR UPDATE ON public.crm_account_profiles
  FOR EACH ROW EXECUTE FUNCTION public.crm_validate_account_profile_tenant();

CREATE OR REPLACE FUNCTION public.crm_validate_record_link_tenant()
RETURNS TRIGGER
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = ''
AS $$
BEGIN
  IF TG_OP = 'UPDATE' THEN
    NEW.company_id := OLD.company_id;
    NEW.lead_id := OLD.lead_id;
    NEW.contact_id := OLD.contact_id;
    NEW.customer_id := OLD.customer_id;
    NEW.deal_id := OLD.deal_id;
    NEW.created_at := OLD.created_at;
    IF TG_TABLE_NAME = 'crm_notes' THEN
      NEW.created_by := OLD.created_by;
      NEW.updated_at := now();
    END IF;
  END IF;

  IF NEW.lead_id IS NOT NULL AND NOT EXISTS (
    SELECT 1 FROM public.crm_leads l WHERE l.id = NEW.lead_id AND l.company_id = NEW.company_id
  ) THEN
    RAISE EXCEPTION 'Linked lead does not belong to this company' USING ERRCODE = '42501';
  END IF;

  IF NEW.contact_id IS NOT NULL AND NOT EXISTS (
    SELECT 1 FROM public.crm_contacts c WHERE c.id = NEW.contact_id AND c.company_id = NEW.company_id
  ) THEN
    RAISE EXCEPTION 'Linked contact does not belong to this company' USING ERRCODE = '42501';
  END IF;

  IF NEW.customer_id IS NOT NULL AND NOT EXISTS (
    SELECT 1 FROM public.customers cu WHERE cu.id = NEW.customer_id AND cu.company_id = NEW.company_id
  ) THEN
    RAISE EXCEPTION 'Linked account does not belong to this company' USING ERRCODE = '42501';
  END IF;

  IF NEW.deal_id IS NOT NULL AND NOT EXISTS (
    SELECT 1 FROM public.crm_deals d WHERE d.id = NEW.deal_id AND d.company_id = NEW.company_id
  ) THEN
    RAISE EXCEPTION 'Linked deal does not belong to this company' USING ERRCODE = '42501';
  END IF;

  RETURN NEW;
END $$;

DROP TRIGGER IF EXISTS crm_notes_validate_tenant ON public.crm_notes;
CREATE TRIGGER crm_notes_validate_tenant
  BEFORE INSERT OR UPDATE ON public.crm_notes
  FOR EACH ROW EXECUTE FUNCTION public.crm_validate_record_link_tenant();

DROP TRIGGER IF EXISTS crm_attachments_validate_tenant ON public.crm_attachments;
CREATE TRIGGER crm_attachments_validate_tenant
  BEFORE INSERT OR UPDATE ON public.crm_attachments
  FOR EACH ROW EXECUTE FUNCTION public.crm_validate_record_link_tenant();

REVOKE ALL ON FUNCTION public.crm_validate_account_profile_tenant(), public.crm_validate_record_link_tenant()
  FROM PUBLIC, anon, authenticated;

-- 10) Private Supabase Storage bucket and tenant-scoped RLS for CRM attachments
INSERT INTO storage.buckets (id, name, public, file_size_limit)
VALUES ('crm-attachments', 'crm-attachments', false, 26214400)
ON CONFLICT (id) DO NOTHING;

DROP POLICY IF EXISTS crm_attachments_storage_select ON storage.objects;
CREATE POLICY crm_attachments_storage_select ON storage.objects
  FOR SELECT TO authenticated
  USING (
    bucket_id = 'crm-attachments'
    AND private.current_authenticated_session_is_active(auth.uid())
    AND (NOT private.user_mfa_needs_aal2(auth.uid()) OR COALESCE(auth.jwt() ->> 'aal', '') = 'aal2')
    AND (storage.foldername(name))[1] ~* '^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$'
    AND public.crm_is_member(((storage.foldername(name))[1])::UUID)
    -- Only the uploader, or someone who can see the attachment row (and therefore
    -- the CRM record it belongs to), may list, download or sign the object.
    AND (
      owner = (SELECT auth.uid())
      OR EXISTS (SELECT 1 FROM public.crm_attachments a WHERE a.storage_path = objects.name)
    )
  );

DROP POLICY IF EXISTS crm_attachments_storage_insert ON storage.objects;
CREATE POLICY crm_attachments_storage_insert ON storage.objects
  FOR INSERT TO authenticated
  WITH CHECK (
    bucket_id = 'crm-attachments'
    AND private.current_authenticated_session_is_active(auth.uid())
    AND (NOT private.user_mfa_needs_aal2(auth.uid()) OR COALESCE(auth.jwt() ->> 'aal', '') = 'aal2')
    AND (storage.foldername(name))[1] ~* '^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$'
    AND public.crm_is_member(((storage.foldername(name))[1])::UUID)
    AND owner = (SELECT auth.uid())
  );

DROP POLICY IF EXISTS crm_attachments_storage_delete ON storage.objects;
CREATE POLICY crm_attachments_storage_delete ON storage.objects
  FOR DELETE TO authenticated
  USING (
    bucket_id = 'crm-attachments'
    AND private.current_authenticated_session_is_active(auth.uid())
    AND (NOT private.user_mfa_needs_aal2(auth.uid()) OR COALESCE(auth.jwt() ->> 'aal', '') = 'aal2')
    AND (storage.foldername(name))[1] ~* '^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$'
    AND public.crm_is_member(((storage.foldername(name))[1])::UUID)
    AND (
      owner = (SELECT auth.uid())
      OR public.crm_can_manage_shared_views(((storage.foldername(name))[1])::UUID)
    )
  );
