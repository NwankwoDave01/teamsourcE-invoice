-- CRM phase 9: custom fields on Leads, Contacts and Deals.
--
-- Additions only: no existing row, profile, invoice, NRS, accounting or customer data changes.
--   * Values live in their own table. crm_leads, crm_contacts and crm_deals are read whole by the
--     browser, so a column there would expose fields an administrator restricted by profile.
--   * The table has no direct client access. The functions below apply the record's own
--     read/write rules first, then the field rules.
BEGIN;

CREATE TABLE public.crm_record_custom_values (
  company_id UUID NOT NULL REFERENCES public.companies(id) ON DELETE CASCADE,
  module_key TEXT NOT NULL CHECK (module_key IN ('leads', 'contacts', 'deals')),
  record_id UUID NOT NULL,
  "values" JSONB NOT NULL DEFAULT '{}'::jsonb
    CHECK (jsonb_typeof("values") = 'object' AND pg_column_size("values") <= 65536),
  updated_by UUID REFERENCES auth.users(id) ON DELETE SET NULL,
  updated_at TIMESTAMPTZ NOT NULL DEFAULT now(),
  PRIMARY KEY (module_key, record_id)
);
CREATE INDEX crm_record_custom_values_company_idx
  ON public.crm_record_custom_values (company_id, module_key);
ALTER TABLE public.crm_record_custom_values ENABLE ROW LEVEL SECURITY;
REVOKE ALL ON public.crm_record_custom_values FROM PUBLIC, anon, authenticated;
GRANT ALL ON public.crm_record_custom_values TO service_role;

-- These names now mean the standard record types.
ALTER TABLE public.crm_custom_modules
  ADD CONSTRAINT crm_custom_modules_reserved_key_check
  CHECK (module_key NOT IN ('leads', 'contacts', 'deals'));

-- Same rules as phase 4, plus the three standard record types.
CREATE OR REPLACE FUNCTION public.crm_validate_custom_field()
RETURNS TRIGGER LANGUAGE plpgsql SECURITY DEFINER SET search_path = ''
AS $$
DECLARE
  v_standard BOOLEAN := NEW.module_key IN ('leads', 'contacts', 'deals');
BEGIN
  IF auth.uid() IS NULL OR NOT private.current_authenticated_session_is_active(auth.uid()) OR (private.user_mfa_needs_aal2(auth.uid()) AND COALESCE(auth.jwt()->>'aal','')<>'aal2') THEN RAISE EXCEPTION 'An active MFA-verified session is required' USING ERRCODE='42501'; END IF;
  IF NOT public.crm_has_permission(NEW.company_id,'crm.customize',NULL) THEN RAISE EXCEPTION 'CRM customization is not permitted' USING ERRCODE='42501'; END IF;
  IF NOT v_standard AND NOT EXISTS(SELECT 1 FROM public.crm_custom_modules m WHERE m.company_id=NEW.company_id AND m.module_key=NEW.module_key) THEN RAISE EXCEPTION 'Custom module does not exist in this company'; END IF;
  IF NEW.field_key='title' THEN RAISE EXCEPTION 'The title key is reserved for the record title'; END IF;
  IF NEW.field_type='select' AND (jsonb_array_length(NEW.options)=0 OR EXISTS(SELECT 1 FROM jsonb_array_elements(NEW.options) AS items(option) WHERE jsonb_typeof(items.option)<>'string' OR btrim(items.option#>>'{}')='')) THEN RAISE EXCEPTION 'Select fields require non-empty text options'; END IF;
  IF NEW.field_type<>'select' AND NEW.options<>'[]'::jsonb THEN RAISE EXCEPTION 'Options are only valid for select fields'; END IF;

  IF v_standard THEN
    IF TG_OP='UPDATE' THEN
      -- Block a value being saved with the old rule while the rule changes.
      PERFORM pg_advisory_xact_lock(hashtextextended('crm_record_fields:'||NEW.company_id::text||':'||NEW.module_key, 0));
      IF NEW.field_type IS DISTINCT FROM OLD.field_type AND EXISTS (SELECT 1 FROM public.crm_record_custom_values r WHERE r.company_id=NEW.company_id AND r.module_key=NEW.module_key AND r."values" ? NEW.field_key) THEN RAISE EXCEPTION 'Field type cannot change while records contain values'; END IF;
      IF NEW.field_type='select' AND EXISTS (SELECT 1 FROM public.crm_record_custom_values r WHERE r.company_id=NEW.company_id AND r.module_key=NEW.module_key AND r."values" ? NEW.field_key AND NOT (NEW.options ? (r."values"->>NEW.field_key))) THEN RAISE EXCEPTION 'Select options cannot remove a value used by a record'; END IF;
    END IF;
    -- Making a field required applies the next time each record is saved, so leads and deals that
    -- predate the field never block it.
    RETURN NEW;
  END IF;

  IF TG_OP='UPDATE' AND NEW.field_type IS DISTINCT FROM OLD.field_type AND EXISTS (SELECT 1 FROM public.crm_custom_records r WHERE r.company_id=NEW.company_id AND r.module_key=NEW.module_key AND r."values"->NEW.field_key IS NOT NULL AND r."values"->NEW.field_key<>'null'::jsonb) THEN RAISE EXCEPTION 'Field type cannot change while records contain values'; END IF;
  IF NEW.field_type='select' AND EXISTS (SELECT 1 FROM public.crm_custom_records r WHERE r.company_id=NEW.company_id AND r.module_key=NEW.module_key AND r."values"->NEW.field_key IS NOT NULL AND r."values"->NEW.field_key<>'null'::jsonb AND NOT (NEW.options ? (r."values"->>NEW.field_key))) THEN RAISE EXCEPTION 'Select options cannot remove a value used by a record'; END IF;
  IF NEW.is_required AND EXISTS (SELECT 1 FROM public.crm_custom_records r WHERE r.company_id=NEW.company_id AND r.module_key=NEW.module_key AND (r."values"->NEW.field_key IS NULL OR r."values"->NEW.field_key='null'::jsonb OR (jsonb_typeof(r."values"->NEW.field_key)='string' AND btrim(r."values"->>NEW.field_key)=''))) THEN RAISE EXCEPTION 'Existing records do not satisfy this required field'; END IF;
  RETURN NEW;
END $$;

-- True when a non-empty JSON value fits the field.
CREATE FUNCTION private.crm_custom_value_is_valid(_field_type TEXT, _options JSONB, _value JSONB)
RETURNS BOOLEAN LANGUAGE sql STABLE SET search_path = '' AS $$
  SELECT COALESCE(CASE _field_type
    WHEN 'text' THEN jsonb_typeof(_value) = 'string' AND char_length(_value #>> '{}') <= 5000
    WHEN 'number' THEN jsonb_typeof(_value) = 'number'
    WHEN 'boolean' THEN jsonb_typeof(_value) = 'boolean'
    WHEN 'date' THEN jsonb_typeof(_value) = 'string'
      AND (_value #>> '{}') ~ '^\d{4}-\d{2}-\d{2}$' AND pg_input_is_valid(_value #>> '{}', 'date')
    WHEN 'select' THEN jsonb_typeof(_value) = 'string' AND _options ? (_value #>> '{}')
    ELSE false END, false)
$$;

-- Company and owner of a standard record, or no row when it does not exist.
CREATE FUNCTION private.crm_standard_record_owner(_module_key TEXT, _record_id UUID)
RETURNS TABLE (company_id UUID, owner_id UUID) LANGUAGE sql STABLE SET search_path = '' AS $$
  SELECT l.company_id, l.assigned_user_id FROM public.crm_leads l WHERE _module_key = 'leads' AND l.id = _record_id
  UNION ALL
  SELECT c.company_id, c.assigned_user_id FROM public.crm_contacts c WHERE _module_key = 'contacts' AND c.id = _record_id
  UNION ALL
  SELECT d.company_id, d.owner_id FROM public.crm_deals d WHERE _module_key = 'deals' AND d.id = _record_id
$$;

-- The record's own access rule, exactly as the lead, contact and deal screens use it.
CREATE FUNCTION private.crm_standard_record_allowed(_company_id UUID, _module_key TEXT, _owner_id UUID, _write BOOLEAN)
RETURNS BOOLEAN LANGUAGE sql STABLE SET search_path = '' AS $$
  SELECT COALESCE(public.crm_is_member(_company_id) AND CASE _module_key
    WHEN 'leads' THEN CASE WHEN _write THEN public.crm_can_manage_lead(_company_id, _owner_id) ELSE public.crm_can_read_lead(_company_id, _owner_id) END
    WHEN 'contacts' THEN CASE WHEN _write THEN public.crm_can_manage_contact(_company_id, _owner_id) ELSE public.crm_can_read_contact(_company_id, _owner_id) END
    WHEN 'deals' THEN CASE WHEN _write THEN public.crm_can_manage_deal(_company_id, _owner_id) ELSE public.crm_can_read_deal(_company_id, _owner_id) END
    ELSE false END, false)
$$;

-- A field rule only ever narrows access. Someone with several CRM profiles keeps the most open of
-- them, someone with none keeps the record's own access, and people who can customize the CRM
-- always see every field.
CREATE FUNCTION private.crm_record_field_allowed(_company_id UUID, _module_key TEXT, _field_key TEXT, _write BOOLEAN)
RETURNS BOOLEAN LANGUAGE sql STABLE SET search_path = '' AS $$
  SELECT public.crm_has_permission(_company_id, 'crm.customize', NULL)
    OR COALESCE((
      SELECT bool_or(CASE WHEN fp.profile IS NULL THEN true WHEN _write THEN fp.can_write ELSE fp.can_read END)
      FROM public.crm_profile_assignments a
      LEFT JOIN public.crm_custom_field_permissions fp
        ON fp.company_id = a.company_id AND fp.module_key = _module_key
       AND fp.field_key = _field_key AND fp.profile = a.profile
      WHERE a.company_id = _company_id AND a.user_id = auth.uid()
    ), true)
$$;

CREATE FUNCTION private.crm_assert_record_fields_session(_company_id UUID, _module_key TEXT)
RETURNS VOID LANGUAGE plpgsql STABLE SET search_path = '' AS $$
BEGIN
  IF auth.uid() IS NULL OR NOT private.current_authenticated_session_is_active(auth.uid())
     OR (private.user_mfa_needs_aal2(auth.uid()) AND COALESCE(auth.jwt() ->> 'aal', '') <> 'aal2') THEN
    RAISE EXCEPTION 'An active MFA-verified session is required' USING ERRCODE = '42501';
  END IF;
  IF _module_key IS NULL OR _module_key NOT IN ('leads', 'contacts', 'deals') THEN
    RAISE EXCEPTION 'Custom fields are not available for this record type' USING ERRCODE = '22023';
  END IF;
  IF NOT COALESCE(public.crm_is_member(_company_id), false) THEN
    RAISE EXCEPTION 'Company access denied' USING ERRCODE = '42501';
  END IF;
END $$;

CREATE FUNCTION public.crm_list_record_fields(_company_id UUID, _module_key TEXT)
RETURNS TABLE (id UUID, field_key TEXT, label TEXT, field_type TEXT, is_required BOOLEAN, options JSONB, "position" INTEGER, can_write BOOLEAN)
LANGUAGE plpgsql STABLE SECURITY DEFINER SET search_path = '' AS $$
BEGIN
  PERFORM private.crm_assert_record_fields_session(_company_id, _module_key);
  -- Labels and pick lists can be sensitive, so only people who can open some records get them.
  IF NOT private.crm_standard_record_allowed(_company_id, _module_key, auth.uid(), false) THEN
    RAISE EXCEPTION 'Custom field read access is not permitted' USING ERRCODE = '42501';
  END IF;
  RETURN QUERY
  SELECT f.id, f.field_key, f.label, f.field_type, f.is_required, f.options, f."position",
    private.crm_record_field_allowed(_company_id, _module_key, f.field_key, true)
  FROM public.crm_custom_fields f
  WHERE f.company_id = _company_id AND f.module_key = _module_key AND NOT f.is_archived
    AND private.crm_record_field_allowed(_company_id, _module_key, f.field_key, false)
  ORDER BY f."position", f.label, f.field_key;
END $$;

CREATE FUNCTION public.crm_get_record_custom_values(_company_id UUID, _module_key TEXT, _record_ids UUID[])
RETURNS TABLE (record_id UUID, "values" JSONB)
LANGUAGE plpgsql STABLE SECURITY DEFINER SET search_path = '' AS $$
DECLARE
  v_fields TEXT[];
BEGIN
  PERFORM private.crm_assert_record_fields_session(_company_id, _module_key);
  IF COALESCE(cardinality(_record_ids), 0) > 100 THEN
    RAISE EXCEPTION 'Request at most 100 records at a time' USING ERRCODE = '22023';
  END IF;
  SELECT COALESCE(array_agg(f.field_key), ARRAY[]::TEXT[]) INTO v_fields
  FROM public.crm_custom_fields f
  WHERE f.company_id = _company_id AND f.module_key = _module_key AND NOT f.is_archived
    AND private.crm_record_field_allowed(_company_id, _module_key, f.field_key, false);

  RETURN QUERY
  SELECT v.record_id,
    COALESCE((SELECT jsonb_object_agg(e.key, e.value) FROM jsonb_each(v."values") e WHERE e.key = ANY (v_fields)), '{}'::jsonb)
  FROM public.crm_record_custom_values v
  CROSS JOIN LATERAL private.crm_standard_record_owner(_module_key, v.record_id) o
  WHERE v.company_id = _company_id AND v.module_key = _module_key AND v.record_id = ANY (_record_ids)
    AND o.company_id = _company_id
    AND private.crm_standard_record_allowed(o.company_id, _module_key, o.owner_id, false);
END $$;

-- _values holds the fields to change. An empty value clears the field.
CREATE FUNCTION public.crm_save_record_custom_values(_company_id UUID, _module_key TEXT, _record_id UUID, _values JSONB)
RETURNS JSONB LANGUAGE plpgsql SECURITY DEFINER SET search_path = '' AS $$
DECLARE
  v_owner RECORD;
  v_field RECORD;
  v_value JSONB;
  v_merged JSONB;
  v_unknown TEXT;
BEGIN
  PERFORM private.crm_assert_record_fields_session(_company_id, _module_key);
  IF _values IS NULL OR jsonb_typeof(_values) <> 'object' THEN
    RAISE EXCEPTION 'Custom field values must be an object' USING ERRCODE = '22023';
  END IF;

  SELECT * INTO v_owner FROM private.crm_standard_record_owner(_module_key, _record_id);
  IF NOT FOUND OR v_owner.company_id <> _company_id
     OR NOT private.crm_standard_record_allowed(_company_id, _module_key, v_owner.owner_id, true) THEN
    RAISE EXCEPTION 'You cannot edit this record' USING ERRCODE = '42501';
  END IF;
  -- Converted leads are read only on every screen.
  IF _module_key = 'leads' AND EXISTS (SELECT 1 FROM public.crm_leads l WHERE l.id = _record_id AND l.status = 'Converted') THEN
    RAISE EXCEPTION 'Converted leads cannot be edited' USING ERRCODE = '42501';
  END IF;

  -- Shared, so saves run side by side but never overlap a change to the field rules.
  PERFORM pg_advisory_xact_lock_shared(hashtextextended('crm_record_fields:'||_company_id::text||':'||_module_key, 0));

  SELECT k INTO v_unknown FROM jsonb_object_keys(_values) AS keys(k)
  WHERE NOT EXISTS (
    SELECT 1 FROM public.crm_custom_fields f
    WHERE f.company_id = _company_id AND f.module_key = _module_key AND f.field_key = keys.k AND NOT f.is_archived
      AND private.crm_record_field_allowed(_company_id, _module_key, f.field_key, false)
  ) LIMIT 1;
  IF v_unknown IS NOT NULL THEN
    RAISE EXCEPTION 'Unknown custom field %', v_unknown USING ERRCODE = '22023';
  END IF;

  -- Create then lock the row, so two people saving different fields keep both changes.
  INSERT INTO public.crm_record_custom_values (company_id, module_key, record_id, updated_by)
  VALUES (_company_id, _module_key, _record_id, auth.uid())
  ON CONFLICT (module_key, record_id) DO NOTHING;
  SELECT v."values" INTO v_merged FROM public.crm_record_custom_values v
  WHERE v.module_key = _module_key AND v.record_id = _record_id FOR UPDATE;

  FOR v_field IN
    SELECT f.field_key, f.label, f.field_type, f.is_required, f.options,
      private.crm_record_field_allowed(_company_id, _module_key, f.field_key, true) AS can_write
    FROM public.crm_custom_fields f
    WHERE f.company_id = _company_id AND f.module_key = _module_key AND NOT f.is_archived
  LOOP
    IF _values ? v_field.field_key THEN
      IF NOT v_field.can_write THEN
        RAISE EXCEPTION 'You cannot edit %', v_field.label USING ERRCODE = '42501';
      END IF;
      v_value := _values -> v_field.field_key;
      IF v_value = 'null'::jsonb OR (jsonb_typeof(v_value) = 'string' AND btrim(v_value #>> '{}') = '') THEN
        v_merged := v_merged - v_field.field_key;
      ELSIF private.crm_custom_value_is_valid(v_field.field_type, v_field.options, v_value) THEN
        v_merged := jsonb_set(v_merged, ARRAY[v_field.field_key], v_value, true);
      ELSE
        RAISE EXCEPTION 'Invalid value for %', v_field.label USING ERRCODE = '22023';
      END IF;
    END IF;
    -- Someone who cannot edit a required field must still be able to save the rest.
    IF v_field.is_required AND v_field.can_write AND NOT (v_merged ? v_field.field_key) THEN
      RAISE EXCEPTION '% is required', v_field.label USING ERRCODE = '23502';
    END IF;
  END LOOP;

  UPDATE public.crm_record_custom_values
  SET "values" = v_merged, updated_by = auth.uid(), updated_at = now()
  WHERE module_key = _module_key AND record_id = _record_id;

  RETURN COALESCE((
    SELECT jsonb_object_agg(e.key, e.value) FROM jsonb_each(v_merged) e
    WHERE EXISTS (
      SELECT 1 FROM public.crm_custom_fields f
      WHERE f.company_id = _company_id AND f.module_key = _module_key AND f.field_key = e.key AND NOT f.is_archived
        AND private.crm_record_field_allowed(_company_id, _module_key, f.field_key, false))
  ), '{}'::jsonb);
END $$;

-- Lead conversion: copy values whose field also exists on Contacts with the same key and type.
-- Existing contact values win, and nothing here may stop a conversion.
CREATE FUNCTION public.crm_copy_custom_values_on_conversion()
RETURNS TRIGGER LANGUAGE plpgsql SECURITY DEFINER SET search_path = '' AS $$
DECLARE
  v_copy JSONB;
BEGIN
  SELECT jsonb_object_agg(e.key, e.value) INTO v_copy
  FROM public.crm_record_custom_values v
  CROSS JOIN LATERAL jsonb_each(v."values") e
  JOIN public.crm_custom_fields lf ON lf.company_id = NEW.company_id AND lf.module_key = 'leads' AND lf.field_key = e.key AND NOT lf.is_archived
  JOIN public.crm_custom_fields cf ON cf.company_id = NEW.company_id AND cf.module_key = 'contacts' AND cf.field_key = e.key AND NOT cf.is_archived
    AND cf.field_type = lf.field_type
  WHERE v.company_id = NEW.company_id AND v.module_key = 'leads' AND v.record_id = NEW.id
    AND private.crm_custom_value_is_valid(cf.field_type, cf.options, e.value);

  IF v_copy IS NOT NULL THEN
    INSERT INTO public.crm_record_custom_values AS existing (company_id, module_key, record_id, "values", updated_by)
    VALUES (NEW.company_id, 'contacts', NEW.converted_contact_id, v_copy, auth.uid())
    ON CONFLICT (module_key, record_id) DO UPDATE
      SET "values" = EXCLUDED."values" || existing."values", updated_by = EXCLUDED.updated_by, updated_at = now();
  END IF;
  RETURN NULL;
EXCEPTION WHEN OTHERS THEN
  RAISE WARNING 'Custom field values were not copied for a converted lead (%)', SQLSTATE;
  RETURN NULL;
END $$;
CREATE TRIGGER crm_leads_copy_custom_values AFTER UPDATE OF converted_contact_id ON public.crm_leads
  FOR EACH ROW WHEN (NEW.converted_contact_id IS NOT NULL AND OLD.converted_contact_id IS DISTINCT FROM NEW.converted_contact_id)
  EXECUTE FUNCTION public.crm_copy_custom_values_on_conversion();

CREATE FUNCTION public.crm_delete_record_custom_values()
RETURNS TRIGGER LANGUAGE plpgsql SECURITY DEFINER SET search_path = '' AS $$
BEGIN
  DELETE FROM public.crm_record_custom_values v WHERE v.module_key = TG_ARGV[0] AND v.record_id = OLD.id;
  RETURN NULL;
END $$;
CREATE TRIGGER crm_leads_delete_custom_values AFTER DELETE ON public.crm_leads
  FOR EACH ROW EXECUTE FUNCTION public.crm_delete_record_custom_values('leads');
CREATE TRIGGER crm_contacts_delete_custom_values AFTER DELETE ON public.crm_contacts
  FOR EACH ROW EXECUTE FUNCTION public.crm_delete_record_custom_values('contacts');
CREATE TRIGGER crm_deals_delete_custom_values AFTER DELETE ON public.crm_deals
  FOR EACH ROW EXECUTE FUNCTION public.crm_delete_record_custom_values('deals');

REVOKE ALL ON FUNCTION
  private.crm_custom_value_is_valid(TEXT, JSONB, JSONB),
  private.crm_standard_record_owner(TEXT, UUID),
  private.crm_standard_record_allowed(UUID, TEXT, UUID, BOOLEAN),
  private.crm_record_field_allowed(UUID, TEXT, TEXT, BOOLEAN),
  private.crm_assert_record_fields_session(UUID, TEXT),
  public.crm_copy_custom_values_on_conversion(),
  public.crm_delete_record_custom_values(),
  public.crm_validate_custom_field(),
  public.crm_list_record_fields(UUID, TEXT),
  public.crm_get_record_custom_values(UUID, TEXT, UUID[]),
  public.crm_save_record_custom_values(UUID, TEXT, UUID, JSONB)
FROM PUBLIC, anon, authenticated;
GRANT EXECUTE ON FUNCTION
  public.crm_list_record_fields(UUID, TEXT),
  public.crm_get_record_custom_values(UUID, TEXT, UUID[]),
  public.crm_save_record_custom_values(UUID, TEXT, UUID, JSONB)
TO authenticated;

COMMIT;
