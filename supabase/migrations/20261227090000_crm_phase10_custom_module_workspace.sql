-- CRM phase 10: custom modules that work like the built-in ones.
--
-- Additions only: no existing row, profile, permission, invoice, NRS, accounting or customer data
-- changes.
--   * A module gains a singular name, an icon, a menu position and a way to hide it.
--   * Records are searched, filtered, sorted and paged by the database, so long lists stay complete.
--   * Deleting follows the rule already on the table (people who can customize the CRM) and goes
--     through the recycle bin. Changing the owner follows the existing assignment guard.
--   * Notes can be written on a custom record by whoever can edit that record.
BEGIN;

ALTER TABLE public.crm_custom_modules
  ADD COLUMN singular_label TEXT
    CHECK (singular_label IS NULL OR char_length(btrim(singular_label)) BETWEEN 1 AND 80),
  ADD COLUMN icon TEXT NOT NULL DEFAULT 'package' CHECK (icon ~ '^[a-z][a-z0-9-]{0,39}$'),
  ADD COLUMN "position" INTEGER NOT NULL DEFAULT 0 CHECK ("position" BETWEEN 0 AND 500),
  ADD COLUMN is_hidden BOOLEAN NOT NULL DEFAULT false;
GRANT INSERT (singular_label, icon, "position"), UPDATE (singular_label, icon, "position", is_hidden)
  ON public.crm_custom_modules TO authenticated;

-- ---------------------------------------------------------------------------
-- Reading: one function for lists, boards, charts and single records
-- ---------------------------------------------------------------------------
CREATE FUNCTION private.crm_assert_custom_module_session(_company_id UUID, _module_key TEXT)
RETURNS VOID LANGUAGE plpgsql STABLE SET search_path = '' AS $$
BEGIN
  IF auth.uid() IS NULL OR NOT private.current_authenticated_session_is_active(auth.uid())
     OR (private.user_mfa_needs_aal2(auth.uid()) AND COALESCE(auth.jwt() ->> 'aal', '') <> 'aal2') THEN
    RAISE EXCEPTION 'An active MFA-verified session is required' USING ERRCODE = '42501';
  END IF;
  IF NOT COALESCE(public.crm_is_member(_company_id), false)
     OR NOT EXISTS (SELECT 1 FROM public.crm_custom_modules m WHERE m.company_id = _company_id AND m.module_key = _module_key) THEN
    RAISE EXCEPTION 'Custom module not found or not permitted' USING ERRCODE = '42501';
  END IF;
END $$;

-- _value comes from the record, _arg from the filter. Text ignores letter case.
CREATE FUNCTION private.crm_custom_condition_matches(_value JSONB, _op TEXT, _arg JSONB)
RETURNS BOOLEAN LANGUAGE plpgsql IMMUTABLE SET search_path = '' AS $$
DECLARE
  v_text TEXT := COALESCE(_value #>> '{}', '');
  v_arg TEXT := COALESCE(_arg #>> '{}', '');
  v_empty BOOLEAN := btrim(COALESCE(_value #>> '{}', '')) = '';
  v_order INTEGER;
BEGIN
  CASE _op
    WHEN 'empty' THEN RETURN v_empty;
    WHEN 'not_empty' THEN RETURN NOT v_empty;
    WHEN 'eq' THEN RETURN NOT v_empty AND lower(v_text) = lower(v_arg);
    WHEN 'neq' THEN RETURN v_empty OR lower(v_text) <> lower(v_arg);
    WHEN 'in' THEN RETURN NOT v_empty AND jsonb_typeof(_arg) = 'array' AND _arg ? v_text;
    WHEN 'not_in' THEN RETURN v_empty OR (jsonb_typeof(_arg) = 'array' AND NOT _arg ? v_text);
    WHEN 'contains' THEN RETURN strpos(lower(v_text), lower(v_arg)) > 0;
    WHEN 'not_contains' THEN RETURN strpos(lower(v_text), lower(v_arg)) = 0;
    WHEN 'starts' THEN RETURN left(lower(v_text), char_length(v_arg)) = lower(v_arg);
    WHEN 'ends' THEN RETURN right(lower(v_text), char_length(v_arg)) = lower(v_arg);
    WHEN 'gt', 'gte', 'lt', 'lte' THEN
      IF v_empty THEN RETURN false; END IF;
      IF jsonb_typeof(_value) = 'number' AND jsonb_typeof(_arg) = 'number' THEN
        v_order := sign((_value #>> '{}')::NUMERIC - (_arg #>> '{}')::NUMERIC);
      ELSE
        -- Dates and times are stored as ISO text, which sorts correctly byte by byte.
        v_order := CASE WHEN v_text COLLATE "C" < v_arg COLLATE "C" THEN -1 WHEN v_text = v_arg THEN 0 ELSE 1 END;
      END IF;
      RETURN CASE _op WHEN 'gt' THEN v_order > 0 WHEN 'gte' THEN v_order >= 0 WHEN 'lt' THEN v_order < 0 ELSE v_order <= 0 END;
    ELSE RAISE EXCEPTION 'Unknown filter operator' USING ERRCODE = '22023';
  END CASE;
END $$;

CREATE FUNCTION private.crm_custom_filter_matches(_doc JSONB, _group JSONB, _depth INTEGER DEFAULT 0)
RETURNS BOOLEAN LANGUAGE plpgsql IMMUTABLE SET search_path = '' AS $$
DECLARE
  v_any BOOLEAN := _group ->> 'match' = 'any';
  v_item JSONB;
  v_hit BOOLEAN;
  v_seen BOOLEAN := false;
BEGIN
  IF _depth > 5 OR jsonb_typeof(COALESCE(_group -> 'conditions', '[]')) <> 'array'
     OR jsonb_typeof(COALESCE(_group -> 'groups', '[]')) <> 'array' THEN
    RAISE EXCEPTION 'Malformed filter' USING ERRCODE = '22023';
  END IF;
  FOR v_item IN SELECT value FROM jsonb_array_elements(COALESCE(_group -> 'conditions', '[]')) LOOP
    v_seen := true;
    v_hit := private.crm_custom_condition_matches(_doc -> (v_item ->> 'field'), v_item ->> 'op', v_item -> 'value');
    IF v_hit AND v_any THEN RETURN true; END IF;
    IF NOT v_hit AND NOT v_any THEN RETURN false; END IF;
  END LOOP;
  FOR v_item IN SELECT value FROM jsonb_array_elements(COALESCE(_group -> 'groups', '[]')) LOOP
    v_seen := true;
    v_hit := private.crm_custom_filter_matches(_doc, v_item, _depth + 1);
    IF v_hit AND v_any THEN RETURN true; END IF;
    IF NOT v_hit AND NOT v_any THEN RETURN false; END IF;
  END LOOP;
  RETURN NOT v_any OR NOT v_seen;
END $$;

-- Returns {total, rows, groups}. System values use an @ prefix in filters and sorting, which a
-- custom field key can never have: @owner_id, @created_at and @updated_at.
CREATE FUNCTION public.crm_query_custom_records(
  _company_id UUID, _module_key TEXT, _search TEXT DEFAULT NULL, _filters JSONB DEFAULT NULL,
  _sort_field TEXT DEFAULT '@updated_at', _sort_desc BOOLEAN DEFAULT true,
  _limit INTEGER DEFAULT 25, _offset INTEGER DEFAULT 0,
  _record_id UUID DEFAULT NULL, _count_by TEXT DEFAULT NULL
)
RETURNS JSONB LANGUAGE plpgsql STABLE SECURITY DEFINER SET search_path = '' AS $$
DECLARE
  v_search TEXT := lower(btrim(COALESCE(_search, '')));
  v_result JSONB;
BEGIN
  PERFORM private.crm_assert_custom_module_session(_company_id, _module_key);
  IF NOT public.crm_has_permission(_company_id, 'crm.custom_records.read', auth.uid()) THEN
    RAISE EXCEPTION 'Custom record read access is not permitted' USING ERRCODE = '42501';
  END IF;
  IF _filters IS NOT NULL AND (jsonb_typeof(_filters) <> 'object' OR pg_column_size(_filters) > 32768) THEN
    RAISE EXCEPTION 'Malformed filter' USING ERRCODE = '22023';
  END IF;

  -- Access depends on the record's owner, so it is worked out once per owner, not once per record.
  -- MATERIALIZED matters: without it the planner checks access again for every record.
  WITH owner_ids AS MATERIALIZED (
    SELECT DISTINCT r.owner_id FROM public.crm_custom_records r
    WHERE r.company_id = _company_id AND r.module_key = _module_key AND (_record_id IS NULL OR r.id = _record_id)
  ), owners AS MATERIALIZED (
    SELECT o.owner_id,
      public.crm_has_permission(_company_id, 'crm.custom_records.write', o.owner_id) AS can_write,
      -- Every stored key has a field row: saving refuses unknown keys, and fields are archived, never deleted.
      ARRAY(SELECT f.field_key FROM public.crm_custom_fields f
        WHERE f.company_id = _company_id AND f.module_key = _module_key
          AND (f.is_archived OR NOT COALESCE(public.crm_custom_field_allowed(_company_id, _module_key, f.field_key, o.owner_id, false), false))) AS withheld
    FROM owner_ids o
    WHERE public.crm_has_permission(_company_id, 'crm.custom_records.read', o.owner_id)
  ), visible AS MATERIALIZED (
    SELECT r.id, r.owner_id, r.created_by, r.created_at, r.updated_at, o.can_write,
      jsonb_strip_nulls(r."values" - o.withheld) AS vals
    FROM public.crm_custom_records r JOIN owners o ON o.owner_id = r.owner_id
    WHERE r.company_id = _company_id AND r.module_key = _module_key AND (_record_id IS NULL OR r.id = _record_id)
  ), documents AS (
    SELECT v.*, v.vals || jsonb_build_object(
      '@owner_id', v.owner_id,
      '@created_at', to_char(v.created_at AT TIME ZONE 'UTC', 'YYYY-MM-DD"T"HH24:MI:SS.MS"Z"'),
      '@updated_at', to_char(v.updated_at AT TIME ZONE 'UTC', 'YYYY-MM-DD"T"HH24:MI:SS.MS"Z"')) AS doc
    FROM visible v
  ), matched AS MATERIALIZED (
    SELECT d.*, NULLIF(d.doc -> _sort_field, '""'::jsonb) AS sort_value
    FROM documents d
    WHERE (v_search = '' OR EXISTS (SELECT 1 FROM jsonb_each_text(d.vals) t WHERE strpos(lower(t.value), v_search) > 0))
      AND (_filters IS NULL OR private.crm_custom_filter_matches(d.doc, _filters))
  ), page AS (
    SELECT m.*, row_number() OVER (ORDER BY
      m.sort_value IS NULL,
      CASE WHEN NOT _sort_desc AND jsonb_typeof(m.sort_value) = 'number' THEN (m.sort_value #>> '{}')::NUMERIC END,
      CASE WHEN _sort_desc AND jsonb_typeof(m.sort_value) = 'number' THEN (m.sort_value #>> '{}')::NUMERIC END DESC NULLS LAST,
      CASE WHEN NOT _sort_desc THEN lower(m.sort_value #>> '{}') END,
      CASE WHEN _sort_desc THEN lower(m.sort_value #>> '{}') END DESC NULLS LAST,
      m.updated_at DESC, m.id) AS place
    FROM matched m
    ORDER BY place LIMIT LEAST(GREATEST(COALESCE(_limit, 25), 0), 500) OFFSET GREATEST(COALESCE(_offset, 0), 0)
  )
  SELECT jsonb_build_object(
    'total', (SELECT count(*) FROM matched),
    'rows', COALESCE((SELECT jsonb_agg(jsonb_build_object(
        'id', p.id, 'values', p.vals, 'owner_id', p.owner_id, 'owner_name', owner.display_name,
        'created_by_name', creator.display_name, 'created_at', p.created_at, 'updated_at', p.updated_at,
        'can_write', p.can_write) ORDER BY p.place)
      FROM page p
      LEFT JOIN public.profiles owner ON owner.id = p.owner_id
      LEFT JOIN public.profiles creator ON creator.id = p.created_by), '[]'::jsonb),
    'groups', CASE WHEN _count_by IS NULL THEN NULL ELSE COALESCE((
      SELECT jsonb_object_agg(g.name, g.amount) FROM (
        SELECT COALESCE(m.doc ->> _count_by, '') AS name, count(*) AS amount FROM matched m GROUP BY 1) g), '{}'::jsonb) END
  ) INTO v_result;
  RETURN v_result;
END $$;

-- ---------------------------------------------------------------------------
-- Owner changes
-- ---------------------------------------------------------------------------
CREATE FUNCTION public.crm_list_custom_record_owners(_company_id UUID, _module_key TEXT)
RETURNS TABLE (user_id UUID, display_name TEXT)
LANGUAGE plpgsql STABLE SECURITY DEFINER SET search_path = '' AS $$
BEGIN
  PERFORM private.crm_assert_custom_module_session(_company_id, _module_key);
  RETURN QUERY
  SELECT m.user_id, p.display_name
  FROM public.company_members m LEFT JOIN public.profiles p ON p.id = m.user_id
  WHERE m.company_id = _company_id AND m.status = 'Active'
    AND public.crm_can_assign_record(_company_id, 'crm.custom_records.write', auth.uid(), m.user_id)
    AND public.crm_is_eligible_crm_owner(_company_id, m.user_id, 'crm.custom_records.write')
  ORDER BY p.display_name NULLS LAST, m.user_id;
END $$;

CREATE FUNCTION public.crm_assign_custom_records(_company_id UUID, _module_key TEXT, _record_ids UUID[], _owner_id UUID)
RETURNS INTEGER LANGUAGE plpgsql SECURITY DEFINER SET search_path = '' AS $$
DECLARE
  v_wanted INTEGER := (SELECT count(DISTINCT ids.id) FROM unnest(_record_ids) AS ids(id));
  v_changed INTEGER;
BEGIN
  PERFORM private.crm_assert_custom_module_session(_company_id, _module_key);
  IF v_wanted NOT BETWEEN 1 AND 50 THEN
    RAISE EXCEPTION 'Choose between 1 and 50 records' USING ERRCODE = '22023';
  END IF;
  IF NOT COALESCE(public.crm_is_eligible_crm_owner(_company_id, _owner_id, 'crm.custom_records.write'), false) THEN
    RAISE EXCEPTION 'That person cannot own records in this module' USING ERRCODE = '42501';
  END IF;
  -- crm_guard_custom_record_owner then checks each change of owner.
  UPDATE public.crm_custom_records r SET owner_id = _owner_id
  WHERE r.company_id = _company_id AND r.module_key = _module_key AND r.id = ANY (_record_ids)
    AND public.crm_has_permission(_company_id, 'crm.custom_records.write', r.owner_id);
  GET DIAGNOSTICS v_changed = ROW_COUNT;
  IF v_changed <> v_wanted THEN
    RAISE EXCEPTION 'You cannot edit all of these records' USING ERRCODE = '42501';
  END IF;
  RETURN v_changed;
END $$;

-- ---------------------------------------------------------------------------
-- Notes on custom records
-- ---------------------------------------------------------------------------
CREATE FUNCTION public.crm_custom_record_allowed(_company_id UUID, _record_id UUID, _write BOOLEAN)
RETURNS BOOLEAN LANGUAGE sql STABLE SECURITY DEFINER SET search_path = '' AS $$
  SELECT EXISTS (
    SELECT 1 FROM public.crm_custom_records r
    WHERE r.id = _record_id AND r.company_id = _company_id AND public.crm_is_member(_company_id)
      AND public.crm_has_permission(_company_id,
        CASE WHEN _write THEN 'crm.custom_records.write' ELSE 'crm.custom_records.read' END, r.owner_id))
$$;

ALTER TABLE public.crm_notes
  ADD COLUMN custom_record_id UUID REFERENCES public.crm_custom_records(id) ON DELETE CASCADE,
  DROP CONSTRAINT crm_notes_check,
  ADD CONSTRAINT crm_notes_check CHECK (
    CASE WHEN custom_record_id IS NULL THEN num_nonnulls(lead_id, contact_id, customer_id, deal_id) >= 1
      ELSE num_nonnulls(lead_id, contact_id, customer_id, deal_id) = 0 END);
CREATE INDEX crm_notes_custom_record_idx ON public.crm_notes (custom_record_id, created_at DESC)
  WHERE custom_record_id IS NOT NULL;

CREATE FUNCTION public.crm_validate_note_custom_record()
RETURNS TRIGGER LANGUAGE plpgsql SECURITY DEFINER SET search_path = '' AS $$
BEGIN
  IF TG_OP = 'UPDATE' THEN
    NEW.custom_record_id := OLD.custom_record_id;
  ELSIF NEW.custom_record_id IS NOT NULL AND NOT EXISTS (
    SELECT 1 FROM public.crm_custom_records r WHERE r.id = NEW.custom_record_id AND r.company_id = NEW.company_id) THEN
    RAISE EXCEPTION 'Linked record does not belong to this company' USING ERRCODE = '42501';
  END IF;
  RETURN NEW;
END $$;
CREATE TRIGGER crm_notes_validate_custom_record BEFORE INSERT OR UPDATE ON public.crm_notes
  FOR EACH ROW EXECUTE FUNCTION public.crm_validate_note_custom_record();

-- These sit beside the existing note policies, which never match a custom record's note.
CREATE POLICY crm_notes_custom_select ON public.crm_notes FOR SELECT TO authenticated
  USING (custom_record_id IS NOT NULL AND public.crm_custom_record_allowed(company_id, custom_record_id, false));
CREATE POLICY crm_notes_custom_insert ON public.crm_notes FOR INSERT TO authenticated
  WITH CHECK (custom_record_id IS NOT NULL AND created_by = (SELECT auth.uid())
    AND public.crm_custom_record_allowed(company_id, custom_record_id, true));
CREATE POLICY crm_notes_custom_update ON public.crm_notes FOR UPDATE TO authenticated
  USING (custom_record_id IS NOT NULL AND public.crm_custom_record_allowed(company_id, custom_record_id, false)
    AND (created_by = (SELECT auth.uid()) OR public.crm_is_company_admin(company_id) OR public.crm_has_permission(company_id, 'crm.profiles.manage', NULL)))
  WITH CHECK (custom_record_id IS NOT NULL AND public.crm_custom_record_allowed(company_id, custom_record_id, false)
    AND (created_by = (SELECT auth.uid()) OR public.crm_is_company_admin(company_id) OR public.crm_has_permission(company_id, 'crm.profiles.manage', NULL)));
CREATE POLICY crm_notes_custom_delete ON public.crm_notes FOR DELETE TO authenticated
  USING (custom_record_id IS NOT NULL AND public.crm_custom_record_allowed(company_id, custom_record_id, false)
    AND (created_by = (SELECT auth.uid()) OR public.crm_is_company_admin(company_id) OR public.crm_has_permission(company_id, 'crm.profiles.manage', NULL)));

-- ---------------------------------------------------------------------------
-- Delete and restore
-- ---------------------------------------------------------------------------
ALTER TABLE public.crm_recycle_bin
  DROP CONSTRAINT crm_recycle_bin_module_key_check,
  ADD CONSTRAINT crm_recycle_bin_module_key_check
    CHECK (module_key IN ('leads', 'contacts', 'deals', 'activities', 'notes', 'custom_records'));

CREATE FUNCTION public.crm_delete_custom_records(_company_id UUID, _module_key TEXT, _record_ids UUID[])
RETURNS INTEGER LANGUAGE plpgsql SECURITY DEFINER SET search_path = '' AS $$
DECLARE
  v_wanted INTEGER := (SELECT count(DISTINCT ids.id) FROM unnest(_record_ids) AS ids(id));
  v_changed INTEGER;
BEGIN
  PERFORM private.crm_assert_custom_module_session(_company_id, _module_key);
  IF NOT public.crm_has_permission(_company_id, 'crm.customize', NULL) THEN
    RAISE EXCEPTION 'Only a CRM administrator can delete these records' USING ERRCODE = '42501';
  END IF;
  IF v_wanted NOT BETWEEN 1 AND 50 THEN
    RAISE EXCEPTION 'Choose between 1 and 50 records' USING ERRCODE = '22023';
  END IF;
  PERFORM 1 FROM public.crm_custom_records r
  WHERE r.company_id = _company_id AND r.module_key = _module_key AND r.id = ANY (_record_ids) FOR UPDATE;
  -- The notes travel with the record, so restoring brings both back as one item.
  INSERT INTO public.crm_recycle_bin (company_id, module_key, original_id, label, snapshot, deleted_by)
  SELECT r.company_id, 'custom_records', r.id, left(r."values" ->> 'title', 120),
    to_jsonb(r) || jsonb_build_object('notes', COALESCE((SELECT jsonb_agg(to_jsonb(n)) FROM public.crm_notes n WHERE n.custom_record_id = r.id), '[]'::jsonb)),
    auth.uid()
  FROM public.crm_custom_records r
  WHERE r.company_id = _company_id AND r.module_key = _module_key AND r.id = ANY (_record_ids);
  DELETE FROM public.crm_custom_records r
  WHERE r.company_id = _company_id AND r.module_key = _module_key AND r.id = ANY (_record_ids);
  GET DIAGNOSTICS v_changed = ROW_COUNT;
  IF v_changed <> v_wanted THEN
    RAISE EXCEPTION 'Some of these records no longer exist' USING ERRCODE = 'P0002';
  END IF;
  RETURN v_changed;
END $$;

-- As before, but a note removed along with its record is not listed a second time on its own.
CREATE OR REPLACE FUNCTION public.crm_capture_deleted_note()
RETURNS TRIGGER LANGUAGE plpgsql SECURITY DEFINER SET search_path = '' AS $$
BEGIN
  -- Only a person's own deletion is recoverable; cascades and server maintenance are not captured.
  IF auth.uid() IS NOT NULL AND EXISTS (SELECT 1 FROM public.companies c WHERE c.id = OLD.company_id)
     AND (OLD.custom_record_id IS NULL OR EXISTS (SELECT 1 FROM public.crm_custom_records r WHERE r.id = OLD.custom_record_id)) THEN
    INSERT INTO public.crm_recycle_bin (company_id, module_key, original_id, label, snapshot, deleted_by)
    VALUES (OLD.company_id, 'notes', OLD.id, left(COALESCE(NULLIF(btrim(OLD.title), ''), OLD.body), 120), to_jsonb(OLD), auth.uid());
  END IF;
  RETURN NULL;
END $$;

-- Same checks as before, plus custom records.
CREATE OR REPLACE FUNCTION public.crm_restore_recycle_bin_item(_item_id UUID)
RETURNS UUID LANGUAGE plpgsql SECURITY DEFINER SET search_path = '' AS $$
DECLARE
  v_item public.crm_recycle_bin%ROWTYPE;
  v_record public.crm_custom_records%ROWTYPE;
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

  IF v_item.module_key = 'notes' THEN
    -- crm_notes_validate_tenant re-checks that every linked record still exists in this company.
    INSERT INTO public.crm_notes
    SELECT * FROM jsonb_populate_record(NULL::public.crm_notes, v_item.snapshot || jsonb_build_object('company_id', v_item.company_id));
  ELSIF v_item.module_key = 'custom_records' THEN
    v_record := jsonb_populate_record(NULL::public.crm_custom_records, v_item.snapshot || jsonb_build_object('company_id', v_item.company_id));
    -- The old owner may have left; the person restoring it then takes it over.
    IF NOT EXISTS (SELECT 1 FROM public.company_members m WHERE m.company_id = v_item.company_id AND m.user_id = v_record.owner_id AND m.status = 'Active') THEN
      v_record.owner_id := auth.uid();
    END IF;
    INSERT INTO public.crm_custom_records SELECT v_record.*;
    INSERT INTO public.crm_notes
    SELECT n.* FROM jsonb_populate_recordset(NULL::public.crm_notes, COALESCE(v_item.snapshot -> 'notes', '[]'::jsonb)) n;
  ELSE
    RAISE EXCEPTION 'This kind of item cannot be restored';
  END IF;
  UPDATE public.crm_recycle_bin SET restored_at = now() WHERE id = _item_id;
  RETURN v_item.original_id;
END $$;

REVOKE ALL ON FUNCTION
  private.crm_assert_custom_module_session(UUID, TEXT),
  private.crm_custom_condition_matches(JSONB, TEXT, JSONB),
  private.crm_custom_filter_matches(JSONB, JSONB, INTEGER),
  public.crm_validate_note_custom_record(),
  public.crm_capture_deleted_note(),
  public.crm_query_custom_records(UUID, TEXT, TEXT, JSONB, TEXT, BOOLEAN, INTEGER, INTEGER, UUID, TEXT),
  public.crm_list_custom_record_owners(UUID, TEXT),
  public.crm_assign_custom_records(UUID, TEXT, UUID[], UUID),
  public.crm_delete_custom_records(UUID, TEXT, UUID[]),
  public.crm_custom_record_allowed(UUID, UUID, BOOLEAN),
  public.crm_restore_recycle_bin_item(UUID)
FROM PUBLIC, anon, authenticated;
GRANT EXECUTE ON FUNCTION
  public.crm_query_custom_records(UUID, TEXT, TEXT, JSONB, TEXT, BOOLEAN, INTEGER, INTEGER, UUID, TEXT),
  public.crm_list_custom_record_owners(UUID, TEXT),
  public.crm_assign_custom_records(UUID, TEXT, UUID[], UUID),
  public.crm_delete_custom_records(UUID, TEXT, UUID[]),
  public.crm_custom_record_allowed(UUID, UUID, BOOLEAN),
  public.crm_restore_recycle_bin_item(UUID)
TO authenticated;

COMMIT;
