BEGIN;

-- CRM Phase 3 completion: activity-aware search read models.
-- All search views run with caller privileges. Underlying CRM RLS remains in force,
-- so activity aggregates only include activities visible to the current user.

DO $phase3_leads_search_view$
DECLARE
  _create_prefix text;
BEGIN
  _create_prefix := CASE
    WHEN to_regclass('public.crm_leads_search') IS NULL THEN 'CREATE VIEW '
    ELSE 'CREATE OR REPLACE VIEW '
  END;

  EXECUTE _create_prefix || $phase3_view_definition$
public.crm_leads_search
WITH (security_invoker = true)
AS
SELECT
  lead.id,
  lead.company_id,
  lead.full_name,
  lead.business_name,
  lead.email,
  lead.phone,
  lead.tin,
  lead.source,
  lead.assigned_user_id,
  lead.status,
  lead.notes,
  lead.follow_up_at,
  lead.created_by,
  lead.converted_customer_id,
  lead.converted_contact_id,
  lead.converted_at,
  lead.created_at,
  lead.updated_at,
  COALESCE(activity_summary.related_activity_count, 0)::integer AS related_activity_count,
  COALESCE(activity_summary.open_activity_count, 0)::integer AS open_activity_count,
  COALESCE(activity_summary.overdue_activity_count, 0)::integer AS overdue_activity_count,
  COALESCE(activity_summary.open_activity_count, 0) > 0 AS has_open_activity,
  COALESCE(activity_summary.overdue_activity_count, 0) > 0 AS has_overdue_activity,
  activity_summary.next_activity_due_at,
  activity_summary.last_activity_at,
  activity_summary.last_activity_type
FROM public.crm_leads AS lead
LEFT JOIN LATERAL (
  SELECT
    count(*)::integer AS related_activity_count,
    count(*) FILTER (WHERE activity.completed_at IS NULL)::integer AS open_activity_count,
    count(*) FILTER (
      WHERE activity.completed_at IS NULL
        AND activity.due_at IS NOT NULL
        AND activity.due_at < statement_timestamp()
    )::integer AS overdue_activity_count,
    min(activity.due_at) FILTER (
      WHERE activity.completed_at IS NULL
        AND activity.due_at >= statement_timestamp()
    ) AS next_activity_due_at,
    max(COALESCE(activity.completed_at, activity.created_at)) AS last_activity_at,
    (array_agg(
      activity.activity_type
      ORDER BY COALESCE(activity.completed_at, activity.created_at) DESC,
               activity.created_at DESC,
               activity.id DESC
    ))[1]::text AS last_activity_type
  FROM public.crm_activities AS activity
  WHERE activity.company_id = lead.company_id
    AND activity.lead_id = lead.id
) AS activity_summary ON true
$phase3_view_definition$;
END;
$phase3_leads_search_view$;

-- Preserve the existing related-account columns and append activity fields only.
CREATE OR REPLACE VIEW public.crm_contacts_search
WITH (security_invoker = true)
AS
SELECT
  c.id,
  c.company_id,
  c.customer_id,
  c.full_name,
  c.job_title,
  c.department,
  c.email,
  c.phone,
  c.assigned_user_id,
  c.source_lead_id,
  c.is_primary,
  c.is_active,
  c.notes,
  c.created_by,
  c.created_at,
  c.updated_at,
  customer.name AS account_name,
  customer.city AS account_city,
  customer.state AS account_state,
  customer.tin AS account_tin,
  customer.rc_number AS account_rc_number,
  customer.status::text AS account_status,
  customer.buyer_type::text AS account_buyer_type,
  customer.lga AS account_lga,
  customer.country_code AS account_country_code,
  COALESCE(activity_summary.related_activity_count, 0)::integer AS related_activity_count,
  COALESCE(activity_summary.open_activity_count, 0)::integer AS open_activity_count,
  COALESCE(activity_summary.overdue_activity_count, 0)::integer AS overdue_activity_count,
  COALESCE(activity_summary.open_activity_count, 0) > 0 AS has_open_activity,
  COALESCE(activity_summary.overdue_activity_count, 0) > 0 AS has_overdue_activity,
  activity_summary.next_activity_due_at,
  activity_summary.last_activity_at,
  activity_summary.last_activity_type
FROM public.crm_contacts AS c
LEFT JOIN public.customers AS customer
  ON customer.id = c.customer_id
 AND customer.company_id = c.company_id
LEFT JOIN LATERAL (
  SELECT
    count(*)::integer AS related_activity_count,
    count(*) FILTER (WHERE activity.completed_at IS NULL)::integer AS open_activity_count,
    count(*) FILTER (
      WHERE activity.completed_at IS NULL
        AND activity.due_at IS NOT NULL
        AND activity.due_at < statement_timestamp()
    )::integer AS overdue_activity_count,
    min(activity.due_at) FILTER (
      WHERE activity.completed_at IS NULL
        AND activity.due_at >= statement_timestamp()
    ) AS next_activity_due_at,
    max(COALESCE(activity.completed_at, activity.created_at)) AS last_activity_at,
    (array_agg(
      activity.activity_type
      ORDER BY COALESCE(activity.completed_at, activity.created_at) DESC,
               activity.created_at DESC,
               activity.id DESC
    ))[1]::text AS last_activity_type
  FROM public.crm_activities AS activity
  WHERE activity.company_id = c.company_id
    AND (
      activity.contact_id = c.id
      OR (
        activity.customer_id = c.customer_id
        AND activity.contact_id IS NULL
        AND activity.deal_id IS NULL
        AND activity.lead_id IS NULL
      )
    )
) AS activity_summary ON true;

-- Preserve stage-age and related account/contact columns. Deal activity facets
-- deliberately count deal-linked activities only; account/contact activity is not
-- silently attributed to every opportunity on the same account.
CREATE OR REPLACE VIEW public.crm_deals_search
WITH (security_invoker = true)
AS
SELECT
  d.id,
  d.company_id,
  d.pipeline_id,
  d.stage_id,
  d.account_id,
  d.contact_id,
  d.title,
  d.description,
  d.amount,
  d.currency,
  d.owner_id,
  d.expected_close_date,
  d.created_by,
  d.created_at,
  d.updated_at,
  customer.name AS account_name,
  contact.full_name AS contact_name,
  customer.city AS account_city,
  customer.state AS account_state,
  customer.tin AS account_tin,
  customer.rc_number AS account_rc_number,
  contact.email AS contact_email,
  contact.job_title AS contact_job_title,
  contact.department AS contact_department,
  customer.status::text AS account_status,
  customer.buyer_type::text AS account_buyer_type,
  customer.lga AS account_lga,
  customer.country_code AS account_country_code,
  ageing.stage_entered_at,
  ageing.stage_age_days,
  COALESCE(activity_summary.related_activity_count, 0)::integer AS related_activity_count,
  COALESCE(activity_summary.open_activity_count, 0)::integer AS open_activity_count,
  COALESCE(activity_summary.overdue_activity_count, 0)::integer AS overdue_activity_count,
  COALESCE(activity_summary.open_activity_count, 0) > 0 AS has_open_activity,
  COALESCE(activity_summary.overdue_activity_count, 0) > 0 AS has_overdue_activity,
  activity_summary.next_activity_due_at,
  activity_summary.last_activity_at,
  activity_summary.last_activity_type
FROM public.crm_deals AS d
LEFT JOIN public.customers AS customer
  ON customer.id = d.account_id
 AND customer.company_id = d.company_id
LEFT JOIN public.crm_contacts AS contact
  ON contact.id = d.contact_id
 AND contact.company_id = d.company_id
LEFT JOIN public.crm_deal_stage_ageing AS ageing
  ON ageing.deal_id = d.id
 AND ageing.company_id = d.company_id
 AND ageing.stage_id = d.stage_id
LEFT JOIN LATERAL (
  SELECT
    count(*)::integer AS related_activity_count,
    count(*) FILTER (WHERE activity.completed_at IS NULL)::integer AS open_activity_count,
    count(*) FILTER (
      WHERE activity.completed_at IS NULL
        AND activity.due_at IS NOT NULL
        AND activity.due_at < statement_timestamp()
    )::integer AS overdue_activity_count,
    min(activity.due_at) FILTER (
      WHERE activity.completed_at IS NULL
        AND activity.due_at >= statement_timestamp()
    ) AS next_activity_due_at,
    max(COALESCE(activity.completed_at, activity.created_at)) AS last_activity_at,
    (array_agg(
      activity.activity_type
      ORDER BY COALESCE(activity.completed_at, activity.created_at) DESC,
               activity.created_at DESC,
               activity.id DESC
    ))[1]::text AS last_activity_type
  FROM public.crm_activities AS activity
  WHERE activity.company_id = d.company_id
    AND activity.deal_id = d.id
) AS activity_summary ON true;

REVOKE ALL ON TABLE public.crm_leads_search FROM PUBLIC, anon;
REVOKE ALL ON TABLE public.crm_contacts_search FROM PUBLIC, anon;
REVOKE ALL ON TABLE public.crm_deals_search FROM PUBLIC, anon;
GRANT SELECT ON TABLE public.crm_leads_search TO authenticated, service_role;
GRANT SELECT ON TABLE public.crm_contacts_search TO authenticated, service_role;
GRANT SELECT ON TABLE public.crm_deals_search TO authenticated, service_role;

-- These partial indexes support parent-specific activity summaries without
-- indexing unrelated activities. The leading company_id preserves tenant locality.
CREATE INDEX IF NOT EXISTS crm_activities_company_lead_due_created_idx
  ON public.crm_activities (company_id, lead_id, due_at, created_at DESC)
  WHERE lead_id IS NOT NULL;
CREATE INDEX IF NOT EXISTS crm_activities_company_contact_due_created_idx
  ON public.crm_activities (company_id, contact_id, due_at, created_at DESC)
  WHERE contact_id IS NOT NULL;
CREATE INDEX IF NOT EXISTS crm_activities_company_deal_due_created_idx
  ON public.crm_activities (company_id, deal_id, due_at, created_at DESC)
  WHERE deal_id IS NOT NULL;
CREATE INDEX IF NOT EXISTS crm_activities_company_customer_due_created_idx
  ON public.crm_activities (company_id, customer_id, due_at, created_at DESC)
  WHERE customer_id IS NOT NULL AND contact_id IS NULL AND deal_id IS NULL AND lead_id IS NULL;

-- Bulk changes are deliberately SECURITY INVOKER. Table UPDATE grants, RLS,
-- tenant isolation, membership checks and MFA restrictive policies remain authoritative.
CREATE OR REPLACE FUNCTION public.crm_bulk_update_leads(
  p_lead_ids uuid[],
  p_status text,
  p_update_assignee boolean,
  p_assigned_user_id uuid
)
RETURNS integer
LANGUAGE plpgsql
SECURITY INVOKER
SET search_path TO ''
AS $function$
DECLARE
  _ids uuid[];
  _company_id uuid;
  _company_count integer;
  _visible_count integer;
  _updated integer;
BEGIN
  IF auth.uid() IS NULL
    OR NOT private.current_authenticated_session_is_active((SELECT auth.uid()))
    OR (
      private.user_mfa_needs_aal2((SELECT auth.uid()))
      AND (SELECT auth.jwt() ->> 'aal') IS DISTINCT FROM 'aal2'
    ) THEN
    RAISE EXCEPTION 'An active authenticated session with required MFA is needed.' USING ERRCODE = '42501';
  END IF;

  _ids := COALESCE(p_lead_ids, ARRAY[]::uuid[]);
  IF cardinality(_ids) < 1 OR cardinality(_ids) > 50 THEN
    RAISE EXCEPTION 'Select between 1 and 50 leads.' USING ERRCODE = '22023';
  END IF;
  IF (SELECT count(DISTINCT value) FROM unnest(_ids) AS ids(value)) <> cardinality(_ids) THEN
    RAISE EXCEPTION 'Duplicate lead IDs are not allowed.' USING ERRCODE = '22023';
  END IF;
  IF p_status IS NULL AND NOT COALESCE(p_update_assignee, false) THEN
    RAISE EXCEPTION 'Choose a status or an owner change.' USING ERRCODE = '22023';
  END IF;
  IF p_status IS NOT NULL AND p_status NOT IN ('New', 'Contacted', 'Qualified', 'Unqualified') THEN
    RAISE EXCEPTION 'The requested lead status is not available for bulk updates. Conversion must use the lead conversion workflow.' USING ERRCODE = '22023';
  END IF;
  IF EXISTS (SELECT 1 FROM public.crm_leads AS lead WHERE lead.id = ANY(_ids) AND lead.status = 'Converted') THEN
    RAISE EXCEPTION 'Converted leads are locked from bulk edits.' USING ERRCODE = '42501';
  END IF;

  SELECT count(*), count(DISTINCT lead.company_id), (array_agg(DISTINCT lead.company_id))[1]
    INTO _visible_count, _company_count, _company_id
  FROM public.crm_leads AS lead
  WHERE lead.id = ANY(_ids);

  IF _visible_count <> cardinality(_ids) OR _company_count <> 1 OR _company_id IS NULL THEN
    RAISE EXCEPTION 'One or more selected leads are unavailable or outside the same company.' USING ERRCODE = '42501';
  END IF;

  IF p_update_assignee THEN
    IF NOT public.crm_is_company_admin(_company_id) THEN
      RAISE EXCEPTION 'Only a company administrator can bulk assign leads.' USING ERRCODE = '42501';
    END IF;
    IF p_assigned_user_id IS NOT NULL AND NOT EXISTS (
      SELECT 1
      FROM public.company_members AS member
      JOIN public.user_roles AS role
        ON role.company_id = member.company_id
       AND role.user_id = member.user_id
      WHERE member.company_id = _company_id
        AND member.user_id = p_assigned_user_id
        AND member.status = 'Active'::public.member_status
        AND role.role IN ('company_admin'::public.app_role, 'staff_user'::public.app_role)
    ) THEN
      RAISE EXCEPTION 'The selected owner must be an active CRM user in this company.' USING ERRCODE = '22023';
    END IF;
  END IF;

  UPDATE public.crm_leads AS lead
  SET status = COALESCE(p_status, lead.status),
      assigned_user_id = CASE WHEN p_update_assignee THEN p_assigned_user_id ELSE lead.assigned_user_id END
  WHERE lead.id = ANY(_ids)
    AND lead.company_id = _company_id
    AND public.crm_can_manage_lead(lead.company_id, lead.assigned_user_id);

  GET DIAGNOSTICS _updated = ROW_COUNT;
  IF _updated <> cardinality(_ids) THEN
    RAISE EXCEPTION 'Bulk lead update was not applied to every selected row; no changes were committed.' USING ERRCODE = '42501';
  END IF;
  RETURN _updated;
END;
$function$;

CREATE OR REPLACE FUNCTION public.crm_bulk_assign_deals(
  p_deal_ids uuid[],
  p_owner_id uuid
)
RETURNS integer
LANGUAGE plpgsql
SECURITY INVOKER
SET search_path TO ''
AS $function$
DECLARE
  _ids uuid[];
  _company_id uuid;
  _company_count integer;
  _visible_count integer;
  _updated integer;
BEGIN
  IF auth.uid() IS NULL
    OR NOT private.current_authenticated_session_is_active((SELECT auth.uid()))
    OR (
      private.user_mfa_needs_aal2((SELECT auth.uid()))
      AND (SELECT auth.jwt() ->> 'aal') IS DISTINCT FROM 'aal2'
    ) THEN
    RAISE EXCEPTION 'An active authenticated session with required MFA is needed.' USING ERRCODE = '42501';
  END IF;

  _ids := COALESCE(p_deal_ids, ARRAY[]::uuid[]);
  IF cardinality(_ids) < 1 OR cardinality(_ids) > 50 THEN
    RAISE EXCEPTION 'Select between 1 and 50 deals.' USING ERRCODE = '22023';
  END IF;
  IF (SELECT count(DISTINCT value) FROM unnest(_ids) AS ids(value)) <> cardinality(_ids) THEN
    RAISE EXCEPTION 'Duplicate deal IDs are not allowed.' USING ERRCODE = '22023';
  END IF;

  SELECT count(*), count(DISTINCT deal.company_id), (array_agg(DISTINCT deal.company_id))[1]
    INTO _visible_count, _company_count, _company_id
  FROM public.crm_deals AS deal
  WHERE deal.id = ANY(_ids);
  IF _visible_count <> cardinality(_ids) OR _company_count <> 1 OR _company_id IS NULL THEN
    RAISE EXCEPTION 'One or more selected deals are unavailable or outside the same company.' USING ERRCODE = '42501';
  END IF;
  IF NOT public.crm_is_company_admin(_company_id) THEN
    RAISE EXCEPTION 'Only a company administrator can bulk reassign deals.' USING ERRCODE = '42501';
  END IF;
  IF NOT EXISTS (
    SELECT 1
    FROM public.company_members AS member
    JOIN public.user_roles AS role
      ON role.company_id = member.company_id
     AND role.user_id = member.user_id
    WHERE member.company_id = _company_id
      AND member.user_id = p_owner_id
      AND member.status = 'Active'::public.member_status
      AND role.role IN ('company_admin'::public.app_role, 'staff_user'::public.app_role)
  ) THEN
    RAISE EXCEPTION 'The selected owner must be an active CRM user in this company.' USING ERRCODE = '22023';
  END IF;

  UPDATE public.crm_deals AS deal
  SET owner_id = p_owner_id
  WHERE deal.id = ANY(_ids)
    AND deal.company_id = _company_id
    AND public.crm_can_manage_deal(deal.company_id, deal.owner_id);

  GET DIAGNOSTICS _updated = ROW_COUNT;
  IF _updated <> cardinality(_ids) THEN
    RAISE EXCEPTION 'Bulk deal assignment was not applied to every selected row; no changes were committed.' USING ERRCODE = '42501';
  END IF;
  RETURN _updated;
END;
$function$;

-- Batch stage changes are limited to ordinary open stages with no custom
-- required fields/checklists. Any failure in an individual stage RPC aborts
-- the enclosing transaction, including all earlier moves in this batch.
CREATE OR REPLACE FUNCTION public.crm_bulk_move_deals_stage(
  p_deal_ids uuid[],
  p_stage_id uuid
)
RETURNS integer
LANGUAGE plpgsql
SECURITY INVOKER
SET search_path TO ''
AS $function$
DECLARE
  _ids uuid[];
  _company_id uuid;
  _pipeline_id uuid;
  _company_count integer;
  _pipeline_count integer;
  _visible_count integer;
  _stage_pipeline uuid;
  _stage_active boolean;
  _stage_won boolean;
  _stage_lost boolean;
  _has_requirements boolean;
  _deal_id uuid;
  _updated integer := 0;
BEGIN
  IF auth.uid() IS NULL
    OR NOT private.current_authenticated_session_is_active((SELECT auth.uid()))
    OR (
      private.user_mfa_needs_aal2((SELECT auth.uid()))
      AND (SELECT auth.jwt() ->> 'aal') IS DISTINCT FROM 'aal2'
    ) THEN
    RAISE EXCEPTION 'An active authenticated session with required MFA is needed.' USING ERRCODE = '42501';
  END IF;

  _ids := COALESCE(p_deal_ids, ARRAY[]::uuid[]);
  IF cardinality(_ids) < 1 OR cardinality(_ids) > 50 THEN
    RAISE EXCEPTION 'Select between 1 and 50 deals.' USING ERRCODE = '22023';
  END IF;
  IF (SELECT count(DISTINCT value) FROM unnest(_ids) AS ids(value)) <> cardinality(_ids) THEN
    RAISE EXCEPTION 'Duplicate deal IDs are not allowed.' USING ERRCODE = '22023';
  END IF;

  SELECT count(*), count(DISTINCT deal.company_id), (array_agg(DISTINCT deal.company_id))[1],
         count(DISTINCT deal.pipeline_id), (array_agg(DISTINCT deal.pipeline_id))[1]
    INTO _visible_count, _company_count, _company_id, _pipeline_count, _pipeline_id
  FROM public.crm_deals AS deal
  WHERE deal.id = ANY(_ids);
  IF _visible_count <> cardinality(_ids) OR _company_count <> 1 OR _pipeline_count <> 1
     OR _company_id IS NULL OR _pipeline_id IS NULL THEN
    RAISE EXCEPTION 'Select visible deals from one company and one pipeline.' USING ERRCODE = '42501';
  END IF;

  IF EXISTS (
    SELECT 1
    FROM public.crm_deals AS deal
    JOIN public.crm_pipeline_stages AS source_stage
      ON source_stage.id = deal.stage_id
     AND source_stage.company_id = deal.company_id
     AND source_stage.pipeline_id = deal.pipeline_id
    WHERE deal.id = ANY(_ids)
      AND deal.company_id = _company_id
      AND (source_stage.is_won OR source_stage.is_lost)
  ) THEN
    RAISE EXCEPTION 'Closed Won/Lost deals must be reopened individually so the transition is explicit.' USING ERRCODE = '22023';
  END IF;

  SELECT stage.pipeline_id, stage.is_active, stage.is_won, stage.is_lost
    INTO _stage_pipeline, _stage_active, _stage_won, _stage_lost
  FROM public.crm_pipeline_stages AS stage
  WHERE stage.id = p_stage_id
    AND stage.company_id = _company_id
    AND stage.pipeline_id = _pipeline_id;
  IF NOT FOUND OR NOT _stage_active OR _stage_won OR _stage_lost THEN
    RAISE EXCEPTION 'Bulk moves can target only an active open stage in the selected pipeline.' USING ERRCODE = '22023';
  END IF;

  SELECT EXISTS (
    SELECT 1
    FROM public.crm_pipeline_stage_requirements AS requirement
    WHERE requirement.company_id = _company_id
      AND requirement.pipeline_id = _pipeline_id
      AND requirement.stage_id = p_stage_id
      AND (
        cardinality(COALESCE(requirement.required_fields, ARRAY[]::text[])) > 0
        OR jsonb_array_length(COALESCE(requirement.checklist_items, '[]'::jsonb)) > 0
      )
  ) INTO _has_requirements;
  IF _has_requirements THEN
    RAISE EXCEPTION 'This stage has required fields or checklist items. Move deals individually so each transition can be completed and recorded.' USING ERRCODE = '22023';
  END IF;

  FOR _deal_id IN
    SELECT deal.id
    FROM public.crm_deals AS deal
    WHERE deal.id = ANY(_ids)
      AND deal.company_id = _company_id
      AND deal.pipeline_id = _pipeline_id
    ORDER BY deal.id
  LOOP
    PERFORM public.crm_move_deal_stage(_deal_id, p_stage_id, NULL, ARRAY[]::text[]);
    _updated := _updated + 1;
  END LOOP;

  IF _updated <> cardinality(_ids) THEN
    RAISE EXCEPTION 'Bulk stage move did not process every selected deal; no changes were committed.' USING ERRCODE = '42501';
  END IF;
  RETURN _updated;
END;
$function$;

REVOKE ALL ON FUNCTION public.crm_bulk_update_leads(uuid[], text, boolean, uuid) FROM PUBLIC, anon;
REVOKE ALL ON FUNCTION public.crm_bulk_assign_deals(uuid[], uuid) FROM PUBLIC, anon;
REVOKE ALL ON FUNCTION public.crm_bulk_move_deals_stage(uuid[], uuid) FROM PUBLIC, anon;
GRANT EXECUTE ON FUNCTION public.crm_bulk_update_leads(uuid[], text, boolean, uuid) TO authenticated;
GRANT EXECUTE ON FUNCTION public.crm_bulk_assign_deals(uuid[], uuid) TO authenticated;
GRANT EXECUTE ON FUNCTION public.crm_bulk_move_deals_stage(uuid[], uuid) TO authenticated;

-- Fail the migration if effective grants or function security differ from the
-- intended least-privilege contract (including grants inherited from PUBLIC).
DO $phase3_acl_assertions$
DECLARE
  _routine record;
  _routine_count integer := 0;
BEGIN
  IF NOT (
    has_table_privilege('authenticated', 'public.crm_leads_search', 'SELECT')
    AND has_table_privilege('authenticated', 'public.crm_contacts_search', 'SELECT')
    AND has_table_privilege('authenticated', 'public.crm_deals_search', 'SELECT')
  ) THEN
    RAISE EXCEPTION 'Authenticated CRM users are missing a search-view SELECT grant.';
  END IF;

  IF has_table_privilege('anon', 'public.crm_leads_search', 'SELECT')
    OR has_table_privilege('anon', 'public.crm_contacts_search', 'SELECT')
    OR has_table_privilege('anon', 'public.crm_deals_search', 'SELECT') THEN
    RAISE EXCEPTION 'Anonymous users retain access to an activity-aware CRM search view.';
  END IF;

  IF NOT (
    has_function_privilege('authenticated', 'public.crm_bulk_update_leads(uuid[], text, boolean, uuid)', 'EXECUTE')
    AND has_function_privilege('authenticated', 'public.crm_bulk_assign_deals(uuid[], uuid)', 'EXECUTE')
    AND has_function_privilege('authenticated', 'public.crm_bulk_move_deals_stage(uuid[], uuid)', 'EXECUTE')
  ) THEN
    RAISE EXCEPTION 'Authenticated users are missing an expected CRM bulk RPC grant.';
  END IF;

  IF has_function_privilege('anon', 'public.crm_bulk_update_leads(uuid[], text, boolean, uuid)', 'EXECUTE')
    OR has_function_privilege('anon', 'public.crm_bulk_assign_deals(uuid[], uuid)', 'EXECUTE')
    OR has_function_privilege('anon', 'public.crm_bulk_move_deals_stage(uuid[], uuid)', 'EXECUTE') THEN
    RAISE EXCEPTION 'Anonymous users retain execute access to a CRM bulk RPC.';
  END IF;

  FOR _routine IN
    SELECT p.proname, p.prosecdef, p.proconfig
    FROM pg_proc AS p
    JOIN pg_namespace AS ns ON ns.oid = p.pronamespace
    WHERE ns.nspname = 'public'
      AND p.proname IN ('crm_bulk_update_leads', 'crm_bulk_assign_deals', 'crm_bulk_move_deals_stage')
  LOOP
    _routine_count := _routine_count + 1;
    IF _routine.prosecdef OR NOT COALESCE(_routine.proconfig @> ARRAY['search_path=""']::text[], false) THEN
      RAISE EXCEPTION 'CRM bulk function % must remain SECURITY INVOKER with an empty search_path.', _routine.proname;
    END IF;
  END LOOP;

  IF _routine_count <> 3 THEN
    RAISE EXCEPTION 'Expected exactly three CRM bulk functions; found %.', _routine_count;
  END IF;
END;
$phase3_acl_assertions$;

NOTIFY pgrst, 'reload schema';
COMMIT;
