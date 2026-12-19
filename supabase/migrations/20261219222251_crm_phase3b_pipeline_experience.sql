BEGIN;

-- User-specific Kanban presentation preferences. These are presentation-only
-- and never influence which deal rows a user is allowed to read.
CREATE TABLE IF NOT EXISTS public.crm_pipeline_board_preferences (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  company_id uuid NOT NULL,
  pipeline_id uuid NOT NULL,
  user_id uuid NOT NULL DEFAULT auth.uid(),
  card_fields text[] NOT NULL DEFAULT ARRAY['account_name', 'amount', 'owner_id', 'expected_close_date', 'stage_age_days']::text[],
  created_at timestamptz NOT NULL DEFAULT now(),
  updated_at timestamptz NOT NULL DEFAULT now(),
  CONSTRAINT crm_pipeline_board_preferences_owner_unique UNIQUE (company_id, pipeline_id, user_id),
  CONSTRAINT crm_pipeline_board_preferences_pipeline_company_fk
    FOREIGN KEY (company_id, pipeline_id) REFERENCES public.crm_pipelines(company_id, id) ON DELETE CASCADE,
  CONSTRAINT crm_pipeline_board_preferences_fields_check CHECK (
    cardinality(card_fields) BETWEEN 1 AND 8
    AND card_fields <@ ARRAY[
      'account_name', 'contact_name', 'amount', 'owner_id',
      'expected_close_date', 'description', 'created_at', 'stage_age_days'
    ]::text[]
  )
);

ALTER TABLE public.crm_deal_stage_history
  ADD COLUMN IF NOT EXISTS transition_checklist jsonb NOT NULL DEFAULT '[]'::jsonb;

-- Preserve the existing unified timeline and append the completed checklist
-- snapshot so the detail-page timeline exposes the same history as the board.
CREATE OR REPLACE VIEW public.crm_deal_timeline
WITH (security_invoker = true)
AS
SELECT
  activity.id AS event_id,
  'activity'::text AS event_type,
  activity.company_id,
  activity.deal_id,
  activity.created_at AS occurred_at,
  activity.created_by AS actor_id,
  activity.activity_type,
  activity.subject,
  activity.details,
  activity.due_at,
  activity.completed_at,
  NULL::uuid AS from_stage_id,
  NULL::uuid AS to_stage_id,
  NULL::text AS change_reason,
  NULL::jsonb AS transition_checklist
FROM public.crm_activities AS activity
WHERE activity.deal_id IS NOT NULL
UNION ALL
SELECT
  history.id AS event_id,
  'stage_change'::text AS event_type,
  history.company_id,
  history.deal_id,
  history.changed_at AS occurred_at,
  history.changed_by AS actor_id,
  NULL::text AS activity_type,
  NULL::text AS subject,
  NULL::text AS details,
  NULL::timestamptz AS due_at,
  NULL::timestamptz AS completed_at,
  history.from_stage_id,
  history.to_stage_id,
  history.change_reason,
  history.transition_checklist
FROM public.crm_deal_stage_history AS history;

CREATE TABLE IF NOT EXISTS public.crm_pipeline_stage_requirements (
  stage_id uuid PRIMARY KEY,
  company_id uuid NOT NULL,
  pipeline_id uuid NOT NULL,
  CONSTRAINT crm_pipeline_stage_requirements_pipeline_company_fk
    FOREIGN KEY (company_id, pipeline_id) REFERENCES public.crm_pipelines(company_id, id) ON DELETE CASCADE,
  CONSTRAINT crm_pipeline_stage_requirements_stage_scope_fk
    FOREIGN KEY (company_id, pipeline_id, stage_id) REFERENCES public.crm_pipeline_stages(company_id, pipeline_id, id) ON DELETE CASCADE,
  required_fields text[] NOT NULL DEFAULT '{}'::text[],
  checklist_items jsonb NOT NULL DEFAULT '[]'::jsonb,
  created_by uuid DEFAULT auth.uid(),
  updated_by uuid DEFAULT auth.uid(),
  created_at timestamptz NOT NULL DEFAULT now(),
  updated_at timestamptz NOT NULL DEFAULT now(),
  CONSTRAINT crm_pipeline_stage_requirements_fields_check CHECK (
    required_fields <@ ARRAY['contact_id', 'description', 'expected_close_date']::text[]
  ),
  CONSTRAINT crm_pipeline_stage_requirements_checklist_array_check CHECK (
    CASE WHEN jsonb_typeof(checklist_items) = 'array' THEN jsonb_array_length(checklist_items) <= 10 ELSE false END
  )
);

CREATE OR REPLACE FUNCTION public.crm_validate_pipeline_stage_requirements()
RETURNS trigger
LANGUAGE plpgsql
SET search_path TO ''
AS $function$
DECLARE
  _item jsonb;
  _key text;
  _label text;
BEGIN
  IF NOT EXISTS (
    SELECT 1
    FROM public.crm_pipeline_stages AS stage
    WHERE stage.id = NEW.stage_id
      AND stage.company_id = NEW.company_id
      AND stage.pipeline_id = NEW.pipeline_id
      AND stage.is_active
  ) THEN
    RAISE EXCEPTION 'The selected stage does not belong to this active company pipeline.'
      USING ERRCODE = '22023';
  END IF;

  IF cardinality(NEW.required_fields) > 3 THEN
    RAISE EXCEPTION 'A stage can require at most three deal fields.' USING ERRCODE = '22023';
  END IF;
  IF cardinality(NEW.required_fields) <> cardinality(ARRAY(SELECT DISTINCT field_key FROM unnest(NEW.required_fields) AS fields(field_key))) THEN
    RAISE EXCEPTION 'Required deal fields must be unique.' USING ERRCODE = '22023';
  END IF;

  FOR _item IN SELECT value FROM jsonb_array_elements(NEW.checklist_items)
  LOOP
    IF jsonb_typeof(_item) <> 'object' THEN
      RAISE EXCEPTION 'Each stage checklist item must be an object.' USING ERRCODE = '22023';
    END IF;
    _key := _item ->> 'key';
    _label := btrim(coalesce(_item ->> 'label', ''));
    IF _key IS NULL OR _key !~ '^[a-z0-9][a-z0-9_-]{0,59}$'
      OR _label = '' OR length(_label) > 140 THEN
      RAISE EXCEPTION 'Stage checklist items need a valid key and a label of 1–140 characters.'
        USING ERRCODE = '22023';
    END IF;
  END LOOP;

  IF (
    SELECT count(*) <> count(DISTINCT entries.item ->> 'key')
    FROM jsonb_array_elements(NEW.checklist_items) AS entries(item)
  ) THEN
    RAISE EXCEPTION 'Stage checklist item keys must be unique.' USING ERRCODE = '22023';
  END IF;

  NEW.updated_at := now();
  NEW.updated_by := auth.uid();
  RETURN NEW;
END;
$function$;

DROP TRIGGER IF EXISTS crm_pipeline_stage_requirements_validate ON public.crm_pipeline_stage_requirements;
CREATE TRIGGER crm_pipeline_stage_requirements_validate
BEFORE INSERT OR UPDATE ON public.crm_pipeline_stage_requirements
FOR EACH ROW EXECUTE FUNCTION public.crm_validate_pipeline_stage_requirements();
REVOKE ALL ON FUNCTION public.crm_validate_pipeline_stage_requirements() FROM PUBLIC, anon, authenticated;

ALTER TABLE public.crm_pipeline_board_preferences ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.crm_pipeline_stage_requirements ENABLE ROW LEVEL SECURITY;

DROP POLICY IF EXISTS crm_pipeline_board_preferences_select_own ON public.crm_pipeline_board_preferences;
CREATE POLICY crm_pipeline_board_preferences_select_own
ON public.crm_pipeline_board_preferences FOR SELECT TO authenticated
USING (
  user_id = (SELECT auth.uid())
  AND public.is_company_member((SELECT auth.uid()), company_id)
  AND EXISTS (
    SELECT 1 FROM public.crm_pipelines AS pipeline
    WHERE pipeline.id = pipeline_id AND pipeline.company_id = crm_pipeline_board_preferences.company_id
  )
);

DROP POLICY IF EXISTS crm_pipeline_board_preferences_insert_own ON public.crm_pipeline_board_preferences;
CREATE POLICY crm_pipeline_board_preferences_insert_own
ON public.crm_pipeline_board_preferences FOR INSERT TO authenticated
WITH CHECK (
  user_id = (SELECT auth.uid())
  AND public.is_company_member((SELECT auth.uid()), company_id)
  AND EXISTS (
    SELECT 1 FROM public.crm_pipelines AS pipeline
    WHERE pipeline.id = pipeline_id AND pipeline.company_id = crm_pipeline_board_preferences.company_id
  )
);

DROP POLICY IF EXISTS crm_pipeline_board_preferences_update_own ON public.crm_pipeline_board_preferences;
CREATE POLICY crm_pipeline_board_preferences_update_own
ON public.crm_pipeline_board_preferences FOR UPDATE TO authenticated
USING (user_id = (SELECT auth.uid()) AND public.is_company_member((SELECT auth.uid()), company_id))
WITH CHECK (
  user_id = (SELECT auth.uid())
  AND public.is_company_member((SELECT auth.uid()), company_id)
  AND EXISTS (
    SELECT 1 FROM public.crm_pipelines AS pipeline
    WHERE pipeline.id = pipeline_id AND pipeline.company_id = crm_pipeline_board_preferences.company_id
  )
);

DROP POLICY IF EXISTS crm_pipeline_board_preferences_delete_own ON public.crm_pipeline_board_preferences;
CREATE POLICY crm_pipeline_board_preferences_delete_own
ON public.crm_pipeline_board_preferences FOR DELETE TO authenticated
USING (user_id = (SELECT auth.uid()) AND public.is_company_member((SELECT auth.uid()), company_id));

DROP POLICY IF EXISTS crm_pipeline_stage_requirements_select_roles ON public.crm_pipeline_stage_requirements;
CREATE POLICY crm_pipeline_stage_requirements_select_roles
ON public.crm_pipeline_stage_requirements FOR SELECT TO authenticated
USING (
  public.crm_is_company_admin(company_id)
  OR public.crm_is_finance_officer(company_id)
  OR public.crm_is_staff_user(company_id)
);

DROP POLICY IF EXISTS crm_pipeline_stage_requirements_admin_insert ON public.crm_pipeline_stage_requirements;
CREATE POLICY crm_pipeline_stage_requirements_admin_insert
ON public.crm_pipeline_stage_requirements FOR INSERT TO authenticated
WITH CHECK (public.crm_is_company_admin(company_id));

DROP POLICY IF EXISTS crm_pipeline_stage_requirements_admin_update ON public.crm_pipeline_stage_requirements;
CREATE POLICY crm_pipeline_stage_requirements_admin_update
ON public.crm_pipeline_stage_requirements FOR UPDATE TO authenticated
USING (public.crm_is_company_admin(company_id))
WITH CHECK (public.crm_is_company_admin(company_id));

DROP POLICY IF EXISTS crm_pipeline_stage_requirements_admin_delete ON public.crm_pipeline_stage_requirements;
CREATE POLICY crm_pipeline_stage_requirements_admin_delete
ON public.crm_pipeline_stage_requirements FOR DELETE TO authenticated
USING (public.crm_is_company_admin(company_id));

-- Preserve the application's MFA/session gate as a restrictive policy on both
-- new tables, so the new RLS policies cannot weaken the existing access model.
DROP POLICY IF EXISTS crm_pipeline_board_preferences_mfa_gate ON public.crm_pipeline_board_preferences;
CREATE POLICY crm_pipeline_board_preferences_mfa_gate
ON public.crm_pipeline_board_preferences AS RESTRICTIVE FOR ALL TO authenticated
USING (
  private.current_authenticated_session_is_active((SELECT auth.uid()))
  AND ((NOT private.user_mfa_needs_aal2((SELECT auth.uid()))) OR (SELECT auth.jwt() ->> 'aal') = 'aal2')
)
WITH CHECK (
  private.current_authenticated_session_is_active((SELECT auth.uid()))
  AND ((NOT private.user_mfa_needs_aal2((SELECT auth.uid()))) OR (SELECT auth.jwt() ->> 'aal') = 'aal2')
);

DROP POLICY IF EXISTS crm_pipeline_stage_requirements_mfa_gate ON public.crm_pipeline_stage_requirements;
CREATE POLICY crm_pipeline_stage_requirements_mfa_gate
ON public.crm_pipeline_stage_requirements AS RESTRICTIVE FOR ALL TO authenticated
USING (
  private.current_authenticated_session_is_active((SELECT auth.uid()))
  AND ((NOT private.user_mfa_needs_aal2((SELECT auth.uid()))) OR (SELECT auth.jwt() ->> 'aal') = 'aal2')
)
WITH CHECK (
  private.current_authenticated_session_is_active((SELECT auth.uid()))
  AND ((NOT private.user_mfa_needs_aal2((SELECT auth.uid()))) OR (SELECT auth.jwt() ->> 'aal') = 'aal2')
);

REVOKE ALL ON TABLE public.crm_pipeline_board_preferences FROM PUBLIC, anon;
REVOKE ALL ON TABLE public.crm_pipeline_stage_requirements FROM PUBLIC, anon;
GRANT SELECT, INSERT, UPDATE, DELETE ON TABLE public.crm_pipeline_board_preferences TO authenticated, service_role;
GRANT SELECT, INSERT, UPDATE, DELETE ON TABLE public.crm_pipeline_stage_requirements TO authenticated, service_role;

CREATE INDEX IF NOT EXISTS crm_deal_stage_history_current_stage_idx
  ON public.crm_deal_stage_history (company_id, deal_id, to_stage_id, changed_at DESC, id DESC);

-- Stage age is derived from the existing immutable stage history. This avoids
-- introducing a second, mutable source of truth for when a deal entered a stage.
CREATE OR REPLACE VIEW public.crm_deal_stage_ageing
WITH (security_invoker = true)
AS
SELECT
  deal.id AS deal_id,
  deal.company_id,
  deal.pipeline_id,
  deal.stage_id,
  COALESCE(last_stage_change.changed_at, deal.created_at) AS stage_entered_at,
  GREATEST(
    0,
    FLOOR(EXTRACT(EPOCH FROM (now() - COALESCE(last_stage_change.changed_at, deal.created_at))) / 86400)::integer
  ) AS stage_age_days
FROM public.crm_deals AS deal
LEFT JOIN LATERAL (
  SELECT history.changed_at
  FROM public.crm_deal_stage_history AS history
  WHERE history.deal_id = deal.id
    AND history.company_id = deal.company_id
    AND history.to_stage_id = deal.stage_id
  ORDER BY history.changed_at DESC, history.id DESC
  LIMIT 1
) AS last_stage_change ON true;

CREATE OR REPLACE VIEW public.crm_deal_stage_ageing_metrics
WITH (security_invoker = true)
AS
SELECT
  ageing.company_id,
  ageing.pipeline_id,
  ageing.stage_id,
  count(*)::bigint AS deal_count,
  round(avg(ageing.stage_age_days)::numeric, 1) AS average_age_days,
  max(ageing.stage_age_days)::integer AS oldest_age_days
FROM public.crm_deal_stage_ageing AS ageing
GROUP BY ageing.company_id, ageing.pipeline_id, ageing.stage_id;

REVOKE ALL ON TABLE public.crm_deal_stage_ageing FROM PUBLIC, anon;
REVOKE ALL ON TABLE public.crm_deal_stage_ageing_metrics FROM PUBLIC, anon;
GRANT SELECT ON TABLE public.crm_deal_stage_ageing TO authenticated, service_role;
GRANT SELECT ON TABLE public.crm_deal_stage_ageing_metrics TO authenticated, service_role;

-- Extend the existing Phase 3A search view by appending stage-age columns.
-- Existing columns and their order remain unchanged.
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
  ageing.stage_age_days
FROM public.crm_deals AS d
LEFT JOIN public.customers AS customer
  ON customer.id = d.account_id AND customer.company_id = d.company_id
LEFT JOIN public.crm_contacts AS contact
  ON contact.id = d.contact_id AND contact.company_id = d.company_id
LEFT JOIN public.crm_deal_stage_ageing AS ageing
  ON ageing.deal_id = d.id AND ageing.company_id = d.company_id AND ageing.stage_id = d.stage_id;

-- The history trigger captures the actual checklist definition at transition
-- time. Later administrator edits cannot rewrite past transition evidence.
CREATE OR REPLACE FUNCTION public.crm_record_deal_stage_history()
RETURNS trigger
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path TO ''
AS $function$
DECLARE
  _reason text := nullif(btrim(coalesce(current_setting('tsflow.crm_deal_stage_change_reason', true), '')), '');
  _checklist jsonb := COALESCE(NULLIF(current_setting('tsflow.crm_deal_stage_checklist', true), '')::jsonb, '[]'::jsonb);
BEGIN
  IF tg_op = 'INSERT' THEN
    INSERT INTO public.crm_deal_stage_history(company_id, deal_id, from_stage_id, to_stage_id, changed_by, change_reason, transition_checklist)
    VALUES (new.company_id, new.id, NULL, new.stage_id, auth.uid(), 'Deal created', '[]'::jsonb);
  ELSIF old.stage_id IS DISTINCT FROM new.stage_id THEN
    INSERT INTO public.crm_deal_stage_history(company_id, deal_id, from_stage_id, to_stage_id, changed_by, change_reason, transition_checklist)
    VALUES (new.company_id, new.id, old.stage_id, new.stage_id, auth.uid(), _reason, _checklist);
  END IF;
  PERFORM set_config('tsflow.crm_deal_stage_change_reason', '', true);
  PERFORM set_config('tsflow.crm_deal_stage_checklist', '[]', true);
  RETURN new;
END;
$function$;

-- Replace the previous RPC signature so all stage changes pass through the
-- same permission/MFA checks and the new configured transition requirements.
DROP FUNCTION IF EXISTS public.crm_move_deal_stage(uuid, uuid, text);

CREATE FUNCTION public.crm_move_deal_stage(
  p_deal_id uuid,
  p_stage_id uuid,
  p_change_reason text DEFAULT NULL,
  p_completed_checklist_keys text[] DEFAULT '{}'::text[]
)
RETURNS jsonb
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path TO ''
AS $function$
DECLARE
  _deal public.crm_deals%rowtype;
  _target public.crm_pipeline_stages%rowtype;
  _reason text := nullif(btrim(coalesce(p_change_reason, '')), '');
  _required_fields text[] := '{}'::text[];
  _checklist_items jsonb := '[]'::jsonb;
  _required_keys text[] := '{}'::text[];
  _provided_keys text[] := COALESCE(p_completed_checklist_keys, '{}'::text[]);
  _field text;
  _missing_field boolean;
  _checklist_snapshot jsonb := '[]'::jsonb;
BEGIN
  IF auth.uid() IS NULL
    OR NOT private.current_authenticated_session_is_active(auth.uid())
    OR (private.user_mfa_needs_aal2(auth.uid()) AND coalesce(auth.jwt() ->> 'aal', '') <> 'aal2') THEN
    RAISE EXCEPTION 'An active MFA-verified session is required.' USING ERRCODE = '42501';
  END IF;

  SELECT d.* INTO _deal
  FROM public.crm_deals AS d
  WHERE d.id = p_deal_id
  FOR UPDATE;
  IF NOT FOUND OR NOT public.crm_can_manage_deal(_deal.company_id, _deal.owner_id) THEN
    RAISE EXCEPTION 'Deal not found or not authorized.' USING ERRCODE = '42501';
  END IF;

  SELECT s.* INTO _target
  FROM public.crm_pipeline_stages AS s
  WHERE s.id = p_stage_id
    AND s.company_id = _deal.company_id
    AND s.pipeline_id = _deal.pipeline_id
    AND s.is_active;
  IF NOT FOUND THEN
    RAISE EXCEPTION 'The selected stage is not active in this deal pipeline.' USING ERRCODE = '22023';
  END IF;

  IF _deal.stage_id = _target.id THEN
    RETURN jsonb_build_object('deal_id', _deal.id, 'stage_id', _target.id, 'unchanged', true);
  END IF;

  IF _reason IS NOT NULL AND length(_reason) > 2000 THEN
    RAISE EXCEPTION 'Stage change reason cannot exceed 2000 characters.' USING ERRCODE = '22023';
  END IF;
  IF _target.is_lost AND (_reason IS NULL OR length(_reason) < 3) THEN
    RAISE EXCEPTION 'A loss reason of at least 3 characters is required.' USING ERRCODE = '22023';
  END IF;

  SELECT requirement.required_fields, requirement.checklist_items
  INTO _required_fields, _checklist_items
  FROM public.crm_pipeline_stage_requirements AS requirement
  WHERE requirement.stage_id = _target.id
    AND requirement.company_id = _deal.company_id
    AND requirement.pipeline_id = _deal.pipeline_id
  FOR SHARE;
  IF NOT FOUND THEN
    _required_fields := '{}'::text[];
    _checklist_items := '[]'::jsonb;
  END IF;

  FOREACH _field IN ARRAY _required_fields LOOP
    _missing_field := CASE _field
      WHEN 'contact_id' THEN _deal.contact_id IS NULL
      WHEN 'description' THEN nullif(btrim(coalesce(_deal.description, '')), '') IS NULL
      WHEN 'expected_close_date' THEN _deal.expected_close_date IS NULL
      ELSE true
    END;
    IF _missing_field THEN
      RAISE EXCEPTION 'Complete the required deal field before moving to stage "%": %', _target.name, _field
        USING ERRCODE = '22023';
    END IF;
  END LOOP;

  SELECT COALESCE(array_agg(entries.item ->> 'key' ORDER BY entries.item ->> 'key'), '{}'::text[])
  INTO _required_keys
  FROM jsonb_array_elements(_checklist_items) AS entries(item);

  IF EXISTS (SELECT 1 FROM unnest(_provided_keys) AS keys(item_key) WHERE item_key IS NULL OR btrim(item_key) = '') THEN
    RAISE EXCEPTION 'Checklist completion keys cannot be empty.' USING ERRCODE = '22023';
  END IF;
  IF EXISTS (
    SELECT item_key FROM unnest(_provided_keys) AS keys(item_key)
    GROUP BY item_key HAVING count(*) > 1
  ) THEN
    RAISE EXCEPTION 'Duplicate checklist completion keys were supplied.' USING ERRCODE = '22023';
  END IF;
  IF EXISTS (SELECT 1 FROM unnest(_provided_keys) AS keys(item_key) WHERE NOT item_key = ANY(_required_keys)) THEN
    RAISE EXCEPTION 'The transition checklist contains an unknown item.' USING ERRCODE = '22023';
  END IF;
  IF EXISTS (SELECT 1 FROM unnest(_required_keys) AS keys(item_key) WHERE NOT item_key = ANY(_provided_keys)) THEN
    RAISE EXCEPTION 'Complete every required checklist item before moving to stage "%".', _target.name
      USING ERRCODE = '22023';
  END IF;

  SELECT COALESCE(
    jsonb_agg(jsonb_build_object('key', item ->> 'key', 'label', item ->> 'label', 'completed', true) ORDER BY ordinal),
    '[]'::jsonb
  ) INTO _checklist_snapshot
  FROM jsonb_array_elements(_checklist_items) WITH ORDINALITY AS entries(item, ordinal);

  PERFORM set_config('tsflow.crm_deal_stage_change_reason', coalesce(_reason, ''), true);
  PERFORM set_config('tsflow.crm_deal_stage_checklist', _checklist_snapshot::text, true);

  UPDATE public.crm_deals
  SET stage_id = _target.id, updated_at = now()
  WHERE id = _deal.id AND company_id = _deal.company_id;

  RETURN jsonb_build_object(
    'deal_id', _deal.id,
    'from_stage_id', _deal.stage_id,
    'stage_id', _target.id,
    'is_won', _target.is_won,
    'is_lost', _target.is_lost,
    'completed_checklist_count', jsonb_array_length(_checklist_snapshot)
  );
END;
$function$;

REVOKE ALL ON FUNCTION public.crm_move_deal_stage(uuid, uuid, text, text[]) FROM PUBLIC, anon;
GRANT EXECUTE ON FUNCTION public.crm_move_deal_stage(uuid, uuid, text, text[]) TO authenticated, service_role;

NOTIFY pgrst, 'reload schema';

COMMIT;
