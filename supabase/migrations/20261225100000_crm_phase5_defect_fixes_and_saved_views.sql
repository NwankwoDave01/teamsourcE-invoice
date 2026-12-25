-- TS-Flow Enterprise CRM — Phase 5: Defect Fixes, Shared Saved Views, Bulk Contacts/Activities & Search/Facet RPCs
-- NOTE: Do NOT apply directly to live production without independent review and staging/branch RLS verification.
-- Strictly additive/corrective CRM migration. Zero modifications to invoicing, NRS, accounting, or auth tables.

-- 1) Fix D2 (team-scope _current_owner check) and D3 (permit authorized unassign for leads/contacts)
CREATE OR REPLACE FUNCTION public.crm_can_assign_record(
  _company_id UUID,
  _permission TEXT,
  _current_owner UUID,
  _new_owner UUID
)
RETURNS BOOLEAN
LANGUAGE SQL
STABLE
SECURITY DEFINER
SET search_path = ''
AS $$
  WITH actor_team_check AS (
    SELECT EXISTS (
      SELECT 1
      FROM public.crm_team_members mine
      JOIN public.crm_team_members cur
        ON cur.company_id = mine.company_id
       AND cur.team_id = mine.team_id
      WHERE mine.company_id = _company_id
        AND mine.user_id = auth.uid()
        AND cur.user_id = _current_owner
    ) AS current_in_team,
    EXISTS (
      SELECT 1
      FROM public.crm_team_members mine
      JOIN public.crm_team_members tgt
        ON tgt.company_id = mine.company_id
       AND tgt.team_id = mine.team_id
      WHERE mine.company_id = _company_id
        AND mine.user_id = auth.uid()
        AND tgt.user_id = _new_owner
    ) AS new_in_team
  )
  SELECT (
    -- Deals require a non-null owner_id; leads/contacts may be unassigned (_new_owner IS NULL)
    (
      _new_owner IS NULL
      AND _permission IN ('crm.leads.assign', 'crm.contacts.assign')
    )
    OR (
      _new_owner IS NOT NULL
      AND EXISTS (
        SELECT 1
        FROM public.company_members target
        WHERE target.company_id = _company_id
          AND target.user_id = _new_owner
          AND target.status = 'Active'
      )
      AND public.crm_is_eligible_crm_owner(
        _company_id,
        _new_owner,
        CASE _permission
          WHEN 'crm.leads.assign' THEN 'crm.leads.write'
          WHEN 'crm.contacts.assign' THEN 'crm.contacts.write'
          WHEN 'crm.deals.assign' THEN 'crm.deals.write'
          ELSE _permission
        END
      )
    )
  )
  AND (
    public.crm_is_company_admin(_company_id)
    OR (
      _new_owner IS NOT NULL
      AND public.crm_is_staff_user(_company_id)
      AND (_current_owner IS NULL OR _current_owner = auth.uid())
      AND _new_owner = auth.uid()
    )
    OR EXISTS (
      SELECT 1
      FROM public.crm_profile_assignments a
      JOIN public.crm_profile_permissions p
        ON p.profile = a.profile
       AND p.module_key = a.module_key
       AND p.permission_key = _permission
       AND p.scope = a.scope
      CROSS JOIN actor_team_check tc
      WHERE a.company_id = _company_id
        AND a.user_id = auth.uid()
        AND (
          a.scope = 'company'
          OR (
            a.scope = 'own'
            AND _new_owner IS NOT NULL
            AND (_current_owner IS NULL OR _current_owner = auth.uid())
            AND _new_owner = auth.uid()
          )
          OR (
            a.scope = 'team'
            AND (_current_owner IS NULL OR tc.current_in_team)
            AND (_new_owner IS NULL OR tc.new_in_team)
          )
        )
    )
  )
$$;

REVOKE ALL ON FUNCTION public.crm_can_assign_record(UUID, TEXT, UUID, UUID) FROM PUBLIC, anon;
GRANT EXECUTE ON FUNCTION public.crm_can_assign_record(UUID, TEXT, UUID, UUID) TO authenticated;

-- Helper: can the signed-in user manage shared CRM saved views/reports? (Fix D4)
CREATE OR REPLACE FUNCTION public.crm_can_manage_shared_views(_company_id UUID)
RETURNS BOOLEAN
LANGUAGE SQL
STABLE
SECURITY DEFINER
SET search_path = ''
AS $$
  SELECT public.crm_is_company_admin(_company_id)
    OR public.crm_has_permission(_company_id, 'crm.profiles.manage', NULL)
    OR public.crm_has_permission(_company_id, 'crm.customize', NULL);
$$;

REVOKE ALL ON FUNCTION public.crm_can_manage_shared_views(UUID) FROM PUBLIC, anon;
GRANT EXECUTE ON FUNCTION public.crm_can_manage_shared_views(UUID) TO authenticated;

-- 2) Update crm_saved_views RLS policies to allow crm_admin alongside company_admin (Fix D4)
DROP POLICY IF EXISTS crm_saved_views_insert_scoped ON public.crm_saved_views;
CREATE POLICY crm_saved_views_insert_scoped ON public.crm_saved_views
  FOR INSERT TO authenticated
  WITH CHECK (
    public.crm_is_member(company_id)
    AND created_by = (SELECT auth.uid())
    AND (
      visibility = 'personal'
      OR (visibility = 'shared' AND public.crm_can_manage_shared_views(company_id))
    )
  );

DROP POLICY IF EXISTS crm_saved_views_update_scoped ON public.crm_saved_views;
CREATE POLICY crm_saved_views_update_scoped ON public.crm_saved_views
  FOR UPDATE TO authenticated
  USING (
    public.crm_is_member(company_id)
    AND (
      (visibility = 'personal' AND created_by = (SELECT auth.uid()))
      OR (visibility = 'shared' AND public.crm_can_manage_shared_views(company_id))
    )
  )
  WITH CHECK (
    public.crm_is_member(company_id)
    AND (
      (visibility = 'personal' AND created_by = (SELECT auth.uid()))
      OR (visibility = 'shared' AND public.crm_can_manage_shared_views(company_id))
    )
  );

DROP POLICY IF EXISTS crm_saved_views_delete_scoped ON public.crm_saved_views;
CREATE POLICY crm_saved_views_delete_scoped ON public.crm_saved_views
  FOR DELETE TO authenticated
  USING (
    public.crm_is_member(company_id)
    AND (
      (visibility = 'personal' AND created_by = (SELECT auth.uid()))
      OR (visibility = 'shared' AND public.crm_can_manage_shared_views(company_id))
    )
  );

-- 3) Bulk Contacts RPC (SECURITY INVOKER, MFA-gated, 1..50 unique IDs, atomic)
CREATE OR REPLACE FUNCTION public.crm_bulk_update_contacts(
  p_contact_ids UUID[],
  p_is_active BOOLEAN DEFAULT NULL,
  p_update_assignee BOOLEAN DEFAULT false,
  p_assigned_user_id UUID DEFAULT NULL
)
RETURNS INTEGER
LANGUAGE plpgsql
SECURITY INVOKER
SET search_path = ''
AS $$
DECLARE
  v_ids UUID[] := COALESCE(p_contact_ids, ARRAY[]::UUID[]);
  v_company UUID;
  v_count INTEGER;
  v_updated INTEGER;
BEGIN
  IF auth.uid() IS NULL
     OR NOT private.current_authenticated_session_is_active(auth.uid())
     OR (private.user_mfa_needs_aal2(auth.uid()) AND COALESCE(auth.jwt() ->> 'aal', '') <> 'aal2') THEN
    RAISE EXCEPTION 'An active MFA-verified session is required' USING ERRCODE = '42501';
  END IF;

  IF cardinality(v_ids) < 1 OR cardinality(v_ids) > 50
     OR (SELECT count(DISTINCT id) FROM unnest(v_ids) AS ids(id)) <> cardinality(v_ids) THEN
    RAISE EXCEPTION 'Select between 1 and 50 unique contacts';
  END IF;

  IF p_is_active IS NULL AND NOT COALESCE(p_update_assignee, false) THEN
    RAISE EXCEPTION 'Choose an active status or owner change';
  END IF;

  SELECT (array_agg(DISTINCT c.company_id))[1], count(*)
    INTO v_company, v_count
  FROM public.crm_contacts c
  WHERE c.id = ANY(v_ids);

  IF v_count <> cardinality(v_ids)
     OR v_company IS NULL
     OR NOT public.crm_is_member(v_company)
     OR EXISTS (SELECT 1 FROM public.crm_contacts c WHERE c.id = ANY(v_ids) AND c.company_id <> v_company) THEN
    RAISE EXCEPTION 'One or more selected contacts are unavailable or outside this company' USING ERRCODE = '42501';
  END IF;

  IF EXISTS (
    SELECT 1 FROM public.crm_contacts c
    WHERE c.id = ANY(v_ids)
      AND NOT public.crm_can_manage_contact(c.company_id, c.assigned_user_id)
  ) THEN
    RAISE EXCEPTION 'One or more selected contacts are outside your write scope' USING ERRCODE = '42501';
  END IF;

  IF COALESCE(p_update_assignee, false) AND EXISTS (
    SELECT 1 FROM public.crm_contacts c
    WHERE c.id = ANY(v_ids)
      AND NOT public.crm_can_assign_record(v_company, 'crm.contacts.assign', c.assigned_user_id, p_assigned_user_id)
  ) THEN
    RAISE EXCEPTION 'Contact assignment is not permitted for the complete batch' USING ERRCODE = '42501';
  END IF;

  UPDATE public.crm_contacts c
     SET is_active = COALESCE(p_is_active, c.is_active),
         assigned_user_id = CASE WHEN COALESCE(p_update_assignee, false) THEN p_assigned_user_id ELSE c.assigned_user_id END
   WHERE c.company_id = v_company
     AND c.id = ANY(v_ids);

  GET DIAGNOSTICS v_updated = ROW_COUNT;
  IF v_updated <> cardinality(v_ids) THEN
    RAISE EXCEPTION 'Bulk contact update did not apply to every row' USING ERRCODE = '42501';
  END IF;

  RETURN v_updated;
END $$;

REVOKE ALL ON FUNCTION public.crm_bulk_update_contacts(UUID[], BOOLEAN, BOOLEAN, UUID) FROM PUBLIC, anon;
GRANT EXECUTE ON FUNCTION public.crm_bulk_update_contacts(UUID[], BOOLEAN, BOOLEAN, UUID) TO authenticated;

-- 4) Bulk Activities RPC (SECURITY INVOKER, MFA-gated, 1..50 unique IDs, atomic)
CREATE OR REPLACE FUNCTION public.crm_bulk_update_activities(
  p_activity_ids UUID[],
  p_mark_complete BOOLEAN DEFAULT NULL,
  p_update_assignee BOOLEAN DEFAULT false,
  p_assigned_user_id UUID DEFAULT NULL,
  p_due_at TIMESTAMPTZ DEFAULT NULL
)
RETURNS INTEGER
LANGUAGE plpgsql
SECURITY INVOKER
SET search_path = ''
AS $$
DECLARE
  v_ids UUID[] := COALESCE(p_activity_ids, ARRAY[]::UUID[]);
  v_company UUID;
  v_count INTEGER;
  v_updated INTEGER;
BEGIN
  IF auth.uid() IS NULL
     OR NOT private.current_authenticated_session_is_active(auth.uid())
     OR (private.user_mfa_needs_aal2(auth.uid()) AND COALESCE(auth.jwt() ->> 'aal', '') <> 'aal2') THEN
    RAISE EXCEPTION 'An active MFA-verified session is required' USING ERRCODE = '42501';
  END IF;

  IF cardinality(v_ids) < 1 OR cardinality(v_ids) > 50
     OR (SELECT count(DISTINCT id) FROM unnest(v_ids) AS ids(id)) <> cardinality(v_ids) THEN
    RAISE EXCEPTION 'Select between 1 and 50 unique activities';
  END IF;

  IF p_mark_complete IS NULL AND NOT COALESCE(p_update_assignee, false) AND p_due_at IS NULL THEN
    RAISE EXCEPTION 'Choose a completion status, owner, or due date update';
  END IF;

  IF COALESCE(p_update_assignee, false) AND p_assigned_user_id IS NOT NULL THEN
    SELECT (array_agg(DISTINCT a.company_id))[1], count(*)
      INTO v_company, v_count
    FROM public.crm_activities a
    WHERE a.id = ANY(v_ids);

    IF v_company IS NULL OR NOT EXISTS (
      SELECT 1 FROM public.company_members m
      WHERE m.company_id = v_company AND m.user_id = p_assigned_user_id AND m.status = 'Active'
    ) THEN
      RAISE EXCEPTION 'Activity assignee must be an active member of this company' USING ERRCODE = '42501';
    END IF;
  ELSE
    SELECT (array_agg(DISTINCT a.company_id))[1], count(*)
      INTO v_company, v_count
    FROM public.crm_activities a
    WHERE a.id = ANY(v_ids);
  END IF;

  IF v_count <> cardinality(v_ids)
     OR v_company IS NULL
     OR NOT public.crm_is_member(v_company)
     OR EXISTS (SELECT 1 FROM public.crm_activities a WHERE a.id = ANY(v_ids) AND a.company_id <> v_company) THEN
    RAISE EXCEPTION 'One or more selected activities are unavailable or outside this company' USING ERRCODE = '42501';
  END IF;

  UPDATE public.crm_activities a
     SET completed_at = CASE
           WHEN p_mark_complete IS TRUE THEN COALESCE(a.completed_at, now())
           WHEN p_mark_complete IS FALSE THEN NULL
           ELSE a.completed_at
         END,
         assigned_user_id = CASE WHEN COALESCE(p_update_assignee, false) THEN p_assigned_user_id ELSE a.assigned_user_id END,
         due_at = COALESCE(p_due_at, a.due_at)
   WHERE a.company_id = v_company
     AND a.id = ANY(v_ids);

  GET DIAGNOSTICS v_updated = ROW_COUNT;
  IF v_updated <> cardinality(v_ids) THEN
    RAISE EXCEPTION 'Bulk activity update did not apply to every row' USING ERRCODE = '42501';
  END IF;

  RETURN v_updated;
END $$;

REVOKE ALL ON FUNCTION public.crm_bulk_update_activities(UUID[], BOOLEAN, BOOLEAN, UUID, TIMESTAMPTZ) FROM PUBLIC, anon;
GRANT EXECUTE ON FUNCTION public.crm_bulk_update_activities(UUID[], BOOLEAN, BOOLEAN, UUID, TIMESTAMPTZ) TO authenticated;

-- 5) Global CRM Search RPC (SECURITY INVOKER, strictly RLS & tenant-scoped)
CREATE OR REPLACE FUNCTION public.crm_global_search(
  _company_id UUID,
  _query TEXT,
  _limit INTEGER DEFAULT 20
)
RETURNS TABLE (
  module_key TEXT,
  record_id UUID,
  title TEXT,
  subtitle TEXT,
  badge TEXT,
  route TEXT,
  updated_at TIMESTAMPTZ
)
LANGUAGE plpgsql
STABLE
SECURITY INVOKER
SET search_path = ''
AS $$
DECLARE
  v_term TEXT := btrim(COALESCE(_query, ''));
  v_like TEXT;
  v_lim INTEGER := LEAST(GREATEST(COALESCE(_limit, 20), 1), 40);
  v_per INTEGER;
BEGIN
  IF auth.uid() IS NULL
     OR NOT private.current_authenticated_session_is_active(auth.uid())
     OR (private.user_mfa_needs_aal2(auth.uid()) AND COALESCE(auth.jwt() ->> 'aal', '') <> 'aal2') THEN
    RAISE EXCEPTION 'An active MFA-verified session is required' USING ERRCODE = '42501';
  END IF;

  IF NOT public.crm_is_member(_company_id) THEN
    RAISE EXCEPTION 'Company access denied' USING ERRCODE = '42501';
  END IF;

  IF char_length(v_term) < 2 THEN
    RETURN;
  END IF;

  v_like := '%' || replace(replace(replace(v_term, '\', '\\'), '%', '\%'), '_', '\_') || '%';
  v_per := GREATEST(CEIL(v_lim / 4.0)::INTEGER, 5);

  RETURN QUERY
  (
    SELECT 'leads'::TEXT, l.id, COALESCE(NULLIF(l.business_name, ''), l.full_name),
           concat_ws(' · ', l.full_name, l.email, l.phone), l.status,
           '/app/crm/leads/' || l.id::TEXT, l.updated_at
    FROM public.crm_leads l
    WHERE l.company_id = _company_id
      AND (l.full_name ILIKE v_like ESCAPE '\'
        OR COALESCE(l.business_name, '') ILIKE v_like ESCAPE '\'
        OR COALESCE(l.email, '') ILIKE v_like ESCAPE '\'
        OR COALESCE(l.phone, '') ILIKE v_like ESCAPE '\'
        OR COALESCE(l.tin, '') ILIKE v_like ESCAPE '\')
    ORDER BY l.updated_at DESC
    LIMIT v_per
  )
  UNION ALL
  (
    SELECT 'contacts'::TEXT, c.id, c.full_name,
           concat_ws(' · ', c.job_title, c.email, c.phone),
           CASE WHEN c.is_primary THEN 'Primary' WHEN c.is_active THEN 'Active' ELSE 'Inactive' END,
           '/app/crm/contacts/' || c.id::TEXT, c.updated_at
    FROM public.crm_contacts c
    WHERE c.company_id = _company_id
      AND (c.full_name ILIKE v_like ESCAPE '\'
        OR COALESCE(c.email, '') ILIKE v_like ESCAPE '\'
        OR COALESCE(c.phone, '') ILIKE v_like ESCAPE '\'
        OR COALESCE(c.job_title, '') ILIKE v_like ESCAPE '\')
    ORDER BY c.updated_at DESC
    LIMIT v_per
  )
  UNION ALL
  (
    SELECT 'deals'::TEXT, d.id, d.title,
           concat_ws(' · ', d.currency || ' ' || d.amount::TEXT, d.expected_close_date::TEXT),
           s.name,
           '/app/crm/deals/' || d.id::TEXT, d.updated_at
    FROM public.crm_deals d
    LEFT JOIN public.crm_pipeline_stages s ON s.id = d.stage_id AND s.company_id = d.company_id
    WHERE d.company_id = _company_id
      AND (d.title ILIKE v_like ESCAPE '\'
        OR COALESCE(d.description, '') ILIKE v_like ESCAPE '\')
    ORDER BY d.updated_at DESC
    LIMIT v_per
  )
  UNION ALL
  (
    SELECT 'accounts'::TEXT, cu.id, cu.name,
           concat_ws(' · ', cu.email, cu.city, cu.tin), cu.status::TEXT,
           '/app/crm/accounts/' || cu.id::TEXT, cu.updated_at
    FROM public.customers cu
    WHERE cu.company_id = _company_id
      AND (cu.name ILIKE v_like ESCAPE '\'
        OR COALESCE(cu.email, '') ILIKE v_like ESCAPE '\'
        OR COALESCE(cu.phone, '') ILIKE v_like ESCAPE '\'
        OR COALESCE(cu.tin, '') ILIKE v_like ESCAPE '\')
    ORDER BY cu.updated_at DESC
    LIMIT v_per
  )
  UNION ALL
  (
    SELECT 'activities'::TEXT, a.id, a.subject,
           concat_ws(' · ', a.activity_type, a.due_at::DATE::TEXT),
           CASE WHEN a.completed_at IS NULL THEN 'Open' ELSE 'Done' END,
           CASE
             WHEN a.deal_id IS NOT NULL THEN '/app/crm/deals/' || a.deal_id::TEXT
             WHEN a.lead_id IS NOT NULL THEN '/app/crm/leads/' || a.lead_id::TEXT
             WHEN a.contact_id IS NOT NULL THEN '/app/crm/contacts/' || a.contact_id::TEXT
             WHEN a.customer_id IS NOT NULL THEN '/app/crm/accounts/' || a.customer_id::TEXT
             ELSE '/app/crm/activities'
           END,
           a.updated_at
    FROM public.crm_activities a
    WHERE a.company_id = _company_id
      AND (a.subject ILIKE v_like ESCAPE '\'
        OR COALESCE(a.details, '') ILIKE v_like ESCAPE '\')
    ORDER BY a.updated_at DESC
    LIMIT v_per
  )
  ORDER BY 7 DESC
  LIMIT v_lim;
END $$;

REVOKE ALL ON FUNCTION public.crm_global_search(UUID, TEXT, INTEGER) FROM PUBLIC, anon;
GRANT EXECUTE ON FUNCTION public.crm_global_search(UUID, TEXT, INTEGER) TO authenticated;

-- 6) Real RLS-safe System View & Facet Counts RPC for Zoho-style Filter Sidebar
CREATE OR REPLACE FUNCTION public.crm_get_module_facet_counts(
  _company_id UUID,
  _module_key TEXT
)
RETURNS JSONB
LANGUAGE plpgsql
STABLE
SECURITY INVOKER
SET search_path = ''
AS $$
DECLARE
  v_uid UUID := auth.uid();
  v_month_start TIMESTAMPTZ := date_trunc('month', now());
  v_result JSONB := '{}'::JSONB;
BEGIN
  IF v_uid IS NULL
     OR NOT private.current_authenticated_session_is_active(v_uid)
     OR (private.user_mfa_needs_aal2(v_uid) AND COALESCE(auth.jwt() ->> 'aal', '') <> 'aal2') THEN
    RAISE EXCEPTION 'An active MFA-verified session is required' USING ERRCODE = '42501';
  END IF;

  IF NOT public.crm_is_member(_company_id) THEN
    RAISE EXCEPTION 'Company access denied' USING ERRCODE = '42501';
  END IF;

  IF _module_key = 'leads' THEN
    SELECT jsonb_build_object(
      'views', jsonb_build_object(
        'all', count(*),
        'mine', count(*) FILTER (WHERE l.assigned_user_id = v_uid),
        'team', count(*) FILTER (WHERE l.assigned_user_id IS NOT NULL AND EXISTS (
          SELECT 1 FROM public.crm_team_members m1
          JOIN public.crm_team_members m2 ON m2.company_id = m1.company_id AND m2.team_id = m1.team_id
          WHERE m1.company_id = _company_id AND m1.user_id = v_uid AND m2.user_id = l.assigned_user_id
        )),
        'unassigned', count(*) FILTER (WHERE l.assigned_user_id IS NULL),
        'open', count(*) FILTER (WHERE l.status NOT IN ('Converted', 'Unqualified')),
        'new', count(*) FILTER (WHERE l.status = 'New'),
        'unqualified', count(*) FILTER (WHERE l.status = 'Unqualified'),
        'converted', count(*) FILTER (WHERE l.status = 'Converted'),
        'recent', count(*) FILTER (WHERE l.created_at >= v_month_start),
        'overdue', count(*) FILTER (WHERE l.follow_up_at IS NOT NULL AND l.follow_up_at < now() AND l.status NOT IN ('Converted', 'Unqualified'))
      ),
      'facets', jsonb_build_object(
        'status', COALESCE((
          SELECT jsonb_object_agg(s.status, s.cnt)
          FROM (SELECT status, count(*)::INT AS cnt FROM public.crm_leads WHERE company_id = _company_id GROUP BY status) s
        ), '{}'::JSONB),
        'source', COALESCE((
          SELECT jsonb_object_agg(s.source, s.cnt)
          FROM (SELECT source, count(*)::INT AS cnt FROM public.crm_leads WHERE company_id = _company_id GROUP BY source ORDER BY cnt DESC LIMIT 20) s
        ), '{}'::JSONB)
      )
    ) INTO v_result
    FROM public.crm_leads l
    WHERE l.company_id = _company_id;

  ELSIF _module_key = 'contacts' THEN
    SELECT jsonb_build_object(
      'views', jsonb_build_object(
        'all', count(*),
        'mine', count(*) FILTER (WHERE c.assigned_user_id = v_uid),
        'unassigned', count(*) FILTER (WHERE c.assigned_user_id IS NULL),
        'active', count(*) FILTER (WHERE c.is_active),
        'inactive', count(*) FILTER (WHERE NOT c.is_active),
        'primary', count(*) FILTER (WHERE c.is_primary),
        'recent', count(*) FILTER (WHERE c.created_at >= v_month_start)
      ),
      'facets', jsonb_build_object(
        'is_active', jsonb_build_object(
          'true', count(*) FILTER (WHERE c.is_active),
          'false', count(*) FILTER (WHERE NOT c.is_active)
        ),
        'is_primary', jsonb_build_object(
          'true', count(*) FILTER (WHERE c.is_primary),
          'false', count(*) FILTER (WHERE NOT c.is_primary)
        )
      )
    ) INTO v_result
    FROM public.crm_contacts c
    WHERE c.company_id = _company_id;

  ELSIF _module_key = 'deals' THEN
    SELECT jsonb_build_object(
      'views', jsonb_build_object(
        'all', count(*),
        'mine', count(*) FILTER (WHERE d.owner_id = v_uid),
        'team', count(*) FILTER (WHERE EXISTS (
          SELECT 1 FROM public.crm_team_members m1
          JOIN public.crm_team_members m2 ON m2.company_id = m1.company_id AND m2.team_id = m1.team_id
          WHERE m1.company_id = _company_id AND m1.user_id = v_uid AND m2.user_id = d.owner_id
        )),
        'open', count(*) FILTER (WHERE NOT COALESCE(s.is_won, false) AND NOT COALESCE(s.is_lost, false)),
        'won', count(*) FILTER (WHERE COALESCE(s.is_won, false)),
        'lost', count(*) FILTER (WHERE COALESCE(s.is_lost, false)),
        'recent', count(*) FILTER (WHERE d.created_at >= v_month_start)
      ),
      'facets', jsonb_build_object(
        'currency', COALESCE((
          SELECT jsonb_object_agg(x.currency, x.cnt)
          FROM (SELECT currency, count(*)::INT AS cnt FROM public.crm_deals WHERE company_id = _company_id GROUP BY currency) x
        ), '{}'::JSONB),
        'stage_id', COALESCE((
          SELECT jsonb_object_agg(x.stage_id::TEXT, x.cnt)
          FROM (SELECT stage_id, count(*)::INT AS cnt FROM public.crm_deals WHERE company_id = _company_id GROUP BY stage_id) x
        ), '{}'::JSONB)
      )
    ) INTO v_result
    FROM public.crm_deals d
    LEFT JOIN public.crm_pipeline_stages s ON s.id = d.stage_id AND s.company_id = d.company_id
    WHERE d.company_id = _company_id;

  ELSIF _module_key = 'activities' THEN
    SELECT jsonb_build_object(
      'views', jsonb_build_object(
        'all', count(*),
        'mine', count(*) FILTER (WHERE a.assigned_user_id = v_uid),
        'open', count(*) FILTER (WHERE a.completed_at IS NULL),
        'completed', count(*) FILTER (WHERE a.completed_at IS NOT NULL),
        'overdue', count(*) FILTER (WHERE a.completed_at IS NULL AND a.due_at IS NOT NULL AND a.due_at < now()),
        'my-open', count(*) FILTER (WHERE a.assigned_user_id = v_uid AND a.completed_at IS NULL),
        'recent', count(*) FILTER (WHERE a.created_at >= v_month_start)
      ),
      'facets', jsonb_build_object(
        'activity_type', COALESCE((
          SELECT jsonb_object_agg(x.activity_type, x.cnt)
          FROM (SELECT activity_type, count(*)::INT AS cnt FROM public.crm_activities WHERE company_id = _company_id GROUP BY activity_type) x
        ), '{}'::JSONB)
      )
    ) INTO v_result
    FROM public.crm_activities a
    WHERE a.company_id = _company_id;
  ELSE
    RAISE EXCEPTION 'Unsupported CRM module key: %', _module_key;
  END IF;

  RETURN COALESCE(v_result, '{}'::JSONB);
END $$;

REVOKE ALL ON FUNCTION public.crm_get_module_facet_counts(UUID, TEXT) FROM PUBLIC, anon;
GRANT EXECUTE ON FUNCTION public.crm_get_module_facet_counts(UUID, TEXT) TO authenticated;
