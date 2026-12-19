-- Revoke inherited/default ALL grants from these new tables, then restore
-- only the operations the application actually uses. RLS still controls rows.
REVOKE ALL PRIVILEGES ON TABLE
  public.crm_pipeline_board_preferences,
  public.crm_pipeline_stage_requirements
FROM PUBLIC, anon, authenticated, service_role;

GRANT SELECT, INSERT, UPDATE, DELETE ON TABLE
  public.crm_pipeline_board_preferences,
  public.crm_pipeline_stage_requirements
TO authenticated, service_role;

-- Search and stage-ageing views are read models and must be SELECT-only.
REVOKE ALL PRIVILEGES ON TABLE
  public.crm_contacts_search,
  public.crm_deals_search,
  public.crm_activities_search,
  public.crm_deal_stage_ageing,
  public.crm_deal_stage_ageing_metrics
FROM PUBLIC, anon, authenticated, service_role;

GRANT SELECT ON TABLE
  public.crm_contacts_search,
  public.crm_deals_search,
  public.crm_activities_search,
  public.crm_deal_stage_ageing,
  public.crm_deal_stage_ageing_metrics
TO authenticated, service_role;

-- Fail the migration if broad default ACLs remain on any Phase 3 object.
DO $$
DECLARE
  _table text;
  _view text;
  _role text;
BEGIN
  FOREACH _table IN ARRAY ARRAY[
    'public.crm_pipeline_board_preferences',
    'public.crm_pipeline_stage_requirements'
  ] LOOP
    FOREACH _role IN ARRAY ARRAY['authenticated', 'service_role'] LOOP
      IF NOT (
        has_table_privilege(_role, _table, 'SELECT')
        AND has_table_privilege(_role, _table, 'INSERT')
        AND has_table_privilege(_role, _table, 'UPDATE')
        AND has_table_privilege(_role, _table, 'DELETE')
      ) THEN
        RAISE EXCEPTION 'Expected CRUD privileges are missing for % on %.', _role, _table;
      END IF;
      IF has_table_privilege(_role, _table, 'TRUNCATE')
        OR has_table_privilege(_role, _table, 'REFERENCES')
        OR has_table_privilege(_role, _table, 'TRIGGER')
        OR has_table_privilege(_role, _table, 'MAINTAIN') THEN
        RAISE EXCEPTION 'Excess table privileges remain for % on %.', _role, _table;
      END IF;
    END LOOP;

    IF has_table_privilege('anon', _table, 'SELECT')
      OR has_table_privilege('anon', _table, 'INSERT')
      OR has_table_privilege('anon', _table, 'UPDATE')
      OR has_table_privilege('anon', _table, 'DELETE')
      OR has_table_privilege('anon', _table, 'TRUNCATE')
      OR has_table_privilege('anon', _table, 'REFERENCES')
      OR has_table_privilege('anon', _table, 'TRIGGER')
      OR has_table_privilege('anon', _table, 'MAINTAIN') THEN
      RAISE EXCEPTION 'Anonymous privileges remain on %.', _table;
    END IF;
  END LOOP;

  FOREACH _view IN ARRAY ARRAY[
    'public.crm_contacts_search',
    'public.crm_deals_search',
    'public.crm_activities_search',
    'public.crm_deal_stage_ageing',
    'public.crm_deal_stage_ageing_metrics'
  ] LOOP
    FOREACH _role IN ARRAY ARRAY['authenticated', 'service_role'] LOOP
      IF NOT has_table_privilege(_role, _view, 'SELECT') THEN
        RAISE EXCEPTION 'SELECT privilege is missing for % on %.', _role, _view;
      END IF;
      IF has_table_privilege(_role, _view, 'INSERT')
        OR has_table_privilege(_role, _view, 'UPDATE')
        OR has_table_privilege(_role, _view, 'DELETE')
        OR has_table_privilege(_role, _view, 'TRUNCATE')
        OR has_table_privilege(_role, _view, 'REFERENCES')
        OR has_table_privilege(_role, _view, 'TRIGGER')
        OR has_table_privilege(_role, _view, 'MAINTAIN') THEN
        RAISE EXCEPTION 'Non-read privilege remains for % on %.', _role, _view;
      END IF;
    END LOOP;

    IF has_table_privilege('anon', _view, 'SELECT')
      OR has_table_privilege('anon', _view, 'INSERT')
      OR has_table_privilege('anon', _view, 'UPDATE')
      OR has_table_privilege('anon', _view, 'DELETE')
      OR has_table_privilege('anon', _view, 'TRUNCATE')
      OR has_table_privilege('anon', _view, 'REFERENCES')
      OR has_table_privilege('anon', _view, 'TRIGGER')
      OR has_table_privilege('anon', _view, 'MAINTAIN') THEN
      RAISE EXCEPTION 'Anonymous privileges remain on %.', _view;
    END IF;
  END LOOP;
END;
$$;

