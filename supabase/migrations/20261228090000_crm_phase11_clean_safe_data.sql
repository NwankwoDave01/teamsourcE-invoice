-- CRM phase 11: clean, safe data.
--
-- Additions only: no existing row, profile, permission, invoice, NRS, accounting or customer data
-- changes when this runs.
--   * CRM administrators can delete leads, contacts and deals. Everything attached goes to the
--     recycle bin as one item, and restoring brings it all back.
--   * CRM administrators can find and merge duplicate leads and contacts.
--   * A company's own fields can be used to filter and sort leads, contacts and deals.
--   * Accounts can be searched, filtered, sorted and paged by the database.
-- Accounts are the customers used for invoicing, so nothing here deletes or merges them.
BEGIN;

-- ---------------------------------------------------------------------------
-- Moving or restoring records must not look like new activity
-- ---------------------------------------------------------------------------
-- tsflow.crm_record_maintenance is set only inside the functions below, for one transaction.
-- While it is on, records keep their owner, history and links, and no workflow or webhook runs.
CREATE OR REPLACE TRIGGER crm_leads_apply_assignment BEFORE INSERT ON public.crm_leads FOR EACH ROW
  WHEN (current_setting('tsflow.crm_record_maintenance', true) IS DISTINCT FROM '1')
  EXECUTE FUNCTION public.crm_apply_assignment_before_insert('leads', 'assigned_user_id');
CREATE OR REPLACE TRIGGER crm_contacts_apply_assignment BEFORE INSERT ON public.crm_contacts FOR EACH ROW
  WHEN (current_setting('tsflow.crm_record_maintenance', true) IS DISTINCT FROM '1')
  EXECUTE FUNCTION public.crm_apply_assignment_before_insert('contacts', 'assigned_user_id');
CREATE OR REPLACE TRIGGER crm_deals_apply_assignment BEFORE INSERT ON public.crm_deals FOR EACH ROW
  WHEN (current_setting('tsflow.crm_record_maintenance', true) IS DISTINCT FROM '1')
  EXECUTE FUNCTION public.crm_apply_assignment_before_insert('deals', 'owner_id');

CREATE OR REPLACE TRIGGER crm_leads_run_workflows AFTER INSERT OR UPDATE ON public.crm_leads FOR EACH ROW
  WHEN (current_setting('tsflow.crm_record_maintenance', true) IS DISTINCT FROM '1')
  EXECUTE FUNCTION public.crm_run_lead_workflows();
CREATE OR REPLACE TRIGGER crm_contacts_run_workflows AFTER INSERT ON public.crm_contacts FOR EACH ROW
  WHEN (current_setting('tsflow.crm_record_maintenance', true) IS DISTINCT FROM '1')
  EXECUTE FUNCTION public.crm_run_contact_workflows();
CREATE OR REPLACE TRIGGER crm_deals_run_workflows AFTER INSERT OR UPDATE OF stage_id ON public.crm_deals FOR EACH ROW
  WHEN (current_setting('tsflow.crm_record_maintenance', true) IS DISTINCT FROM '1')
  EXECUTE FUNCTION public.crm_run_deal_workflows();

CREATE OR REPLACE TRIGGER crm_leads_enqueue_webhooks AFTER INSERT OR UPDATE ON public.crm_leads FOR EACH ROW
  WHEN (current_setting('tsflow.crm_record_maintenance', true) IS DISTINCT FROM '1')
  EXECUTE FUNCTION public.crm_enqueue_webhook_events('leads');
CREATE OR REPLACE TRIGGER crm_contacts_enqueue_webhooks AFTER INSERT OR UPDATE ON public.crm_contacts FOR EACH ROW
  WHEN (current_setting('tsflow.crm_record_maintenance', true) IS DISTINCT FROM '1')
  EXECUTE FUNCTION public.crm_enqueue_webhook_events('contacts');
CREATE OR REPLACE TRIGGER crm_deals_enqueue_webhooks AFTER INSERT OR UPDATE ON public.crm_deals FOR EACH ROW
  WHEN (current_setting('tsflow.crm_record_maintenance', true) IS DISTINCT FROM '1')
  EXECUTE FUNCTION public.crm_enqueue_webhook_events('deals');

CREATE OR REPLACE TRIGGER trg_crm_deals_stage_history AFTER INSERT OR UPDATE OF stage_id ON public.crm_deals FOR EACH ROW
  WHEN (current_setting('tsflow.crm_record_maintenance', true) IS DISTINCT FROM '1')
  EXECUTE FUNCTION public.crm_record_deal_stage_history();
CREATE OR REPLACE TRIGGER crm_leads_copy_custom_values AFTER UPDATE OF converted_contact_id ON public.crm_leads FOR EACH ROW
  WHEN (NEW.converted_contact_id IS NOT NULL AND OLD.converted_contact_id IS DISTINCT FROM NEW.converted_contact_id
    AND current_setting('tsflow.crm_record_maintenance', true) IS DISTINCT FROM '1')
  EXECUTE FUNCTION public.crm_copy_custom_values_on_conversion();

-- These normally pin a note or file to its record for good; a merge is the one exception.
CREATE OR REPLACE TRIGGER crm_notes_validate_tenant BEFORE INSERT OR UPDATE ON public.crm_notes FOR EACH ROW
  WHEN (current_setting('tsflow.crm_record_maintenance', true) IS DISTINCT FROM '1')
  EXECUTE FUNCTION public.crm_validate_record_link_tenant();
CREATE OR REPLACE TRIGGER crm_attachments_validate_tenant BEFORE INSERT OR UPDATE ON public.crm_attachments FOR EACH ROW
  WHEN (current_setting('tsflow.crm_record_maintenance', true) IS DISTINCT FROM '1')
  EXECUTE FUNCTION public.crm_validate_record_link_tenant();

-- ---------------------------------------------------------------------------
-- Shared checks
-- ---------------------------------------------------------------------------
CREATE FUNCTION private.crm_assert_record_admin(_company_id UUID, _module_key TEXT)
RETURNS VOID LANGUAGE plpgsql STABLE SET search_path = '' AS $$
BEGIN
  PERFORM private.crm_assert_record_fields_session(_company_id, _module_key);
  IF NOT COALESCE(public.crm_has_permission(_company_id, 'crm.customize', NULL), false) THEN
    RAISE EXCEPTION 'Only a CRM administrator can delete or merge records' USING ERRCODE = '42501';
  END IF;
END $$;

-- Locks the records, then refuses the whole request if any one of them may not be removed.
CREATE FUNCTION private.crm_lock_removable_records(_company_id UUID, _module_key TEXT, _ids UUID[], _merging BOOLEAN)
RETURNS VOID LANGUAGE plpgsql SET search_path = '' AS $$
DECLARE
  v_wanted INTEGER := cardinality(_ids);
  v_found INTEGER;
BEGIN
  IF _module_key = 'leads' THEN
    PERFORM 1 FROM public.crm_leads r WHERE r.company_id = _company_id AND r.id = ANY (_ids) ORDER BY r.id FOR UPDATE;
  ELSIF _module_key = 'contacts' THEN
    PERFORM 1 FROM public.crm_contacts r WHERE r.company_id = _company_id AND r.id = ANY (_ids) ORDER BY r.id FOR UPDATE;
  ELSE
    PERFORM 1 FROM public.crm_deals r WHERE r.company_id = _company_id AND r.id = ANY (_ids) ORDER BY r.id FOR UPDATE;
  END IF;
  GET DIAGNOSTICS v_found = ROW_COUNT;
  IF v_found <> v_wanted THEN
    RAISE EXCEPTION 'Some of these records no longer exist' USING ERRCODE = 'P0002';
  END IF;

  IF _module_key = 'leads' AND EXISTS (SELECT 1 FROM public.crm_leads l WHERE l.id = ANY (_ids) AND l.status = 'Converted') THEN
    RAISE EXCEPTION 'Converted leads show where a customer came from, so they cannot be deleted or merged' USING ERRCODE = '23503';
  END IF;
  -- A merge moves this link to the contact that is kept, so only a deletion would break it.
  IF _module_key = 'contacts' AND NOT _merging
     AND EXISTS (SELECT 1 FROM public.crm_leads l WHERE l.company_id = _company_id AND l.converted_contact_id = ANY (_ids)) THEN
    RAISE EXCEPTION 'A contact created from a converted lead cannot be deleted. Mark it inactive instead' USING ERRCODE = '23503';
  END IF;
  IF _module_key IN ('leads', 'deals') AND EXISTS (
    SELECT 1 FROM public.crm_approval_requests a
    WHERE a.company_id = _company_id AND a.entity_type = rtrim(_module_key, 's') AND a.entity_id = ANY (_ids) AND a.status = 'pending') THEN
    RAISE EXCEPTION 'Approve or reject the waiting approval request first' USING ERRCODE = '23503';
  END IF;
END $$;

CREATE FUNCTION private.crm_record_label(_module_key TEXT, _record JSONB)
RETURNS TEXT LANGUAGE sql IMMUTABLE SET search_path = '' AS $$
  SELECT left(CASE _module_key
    WHEN 'deals' THEN _record ->> 'title'
    WHEN 'leads' THEN COALESCE(NULLIF(btrim(_record ->> 'business_name'), ''), _record ->> 'full_name')
    ELSE _record ->> 'full_name' END, 120)
$$;

-- The record as stored, with everything attached to it under _related.
-- Files stay in storage; only their entries are kept here.
CREATE FUNCTION private.crm_record_snapshot(_module_key TEXT, _record_id UUID)
RETURNS JSONB LANGUAGE sql STABLE SET search_path = '' AS $$
  SELECT record.row_data || jsonb_build_object('_related', jsonb_build_object(
    'custom_values', (SELECT v."values" FROM public.crm_record_custom_values v WHERE v.module_key = _module_key AND v.record_id = _record_id),
    'notes', COALESCE((SELECT jsonb_agg(to_jsonb(n)) FROM public.crm_notes n
      WHERE CASE _module_key WHEN 'leads' THEN n.lead_id WHEN 'contacts' THEN n.contact_id ELSE n.deal_id END = _record_id), '[]'::jsonb),
    'attachments', COALESCE((SELECT jsonb_agg(to_jsonb(f)) FROM public.crm_attachments f
      WHERE CASE _module_key WHEN 'leads' THEN f.lead_id WHEN 'contacts' THEN f.contact_id ELSE f.deal_id END = _record_id), '[]'::jsonb),
    'activities', COALESCE((SELECT jsonb_agg(to_jsonb(a)) FROM public.crm_activities a
      WHERE CASE _module_key WHEN 'leads' THEN a.lead_id = _record_id
        WHEN 'contacts' THEN a.contact_id = _record_id AND a.deal_id IS NULL ELSE a.deal_id = _record_id END), '[]'::jsonb),
    'stage_history', COALESCE((SELECT jsonb_agg(to_jsonb(h)) FROM public.crm_deal_stage_history h
      WHERE _module_key = 'deals' AND h.deal_id = _record_id), '[]'::jsonb),
    -- A deal and its activities outlive their contact; these let a restore link them again.
    'linked_deals', COALESCE((SELECT jsonb_agg(d.id) FROM public.crm_deals d
      WHERE _module_key = 'contacts' AND d.contact_id = _record_id), '[]'::jsonb),
    'linked_activities', COALESCE((SELECT jsonb_agg(a.id) FROM public.crm_activities a
      WHERE _module_key = 'contacts' AND a.contact_id = _record_id AND a.deal_id IS NOT NULL), '[]'::jsonb)))
  FROM (
    SELECT to_jsonb(l) AS row_data FROM public.crm_leads l WHERE _module_key = 'leads' AND l.id = _record_id
    UNION ALL SELECT to_jsonb(c) FROM public.crm_contacts c WHERE _module_key = 'contacts' AND c.id = _record_id
    UNION ALL SELECT to_jsonb(d) FROM public.crm_deals d WHERE _module_key = 'deals' AND d.id = _record_id
  ) record
$$;

CREATE FUNCTION private.crm_audit_records(_company_id UUID, _action TEXT, _target TEXT)
RETURNS VOID LANGUAGE sql SET search_path = '' AS $$
  INSERT INTO public.audit_logs (company_id, actor_id, actor_name, action, target, category)
  VALUES (_company_id, auth.uid(), (SELECT p.display_name FROM public.profiles p WHERE p.id = auth.uid()), _action, _target, 'Customer'::public.audit_category)
$$;

-- ---------------------------------------------------------------------------
-- Delete
-- ---------------------------------------------------------------------------
CREATE FUNCTION public.crm_delete_records(_company_id UUID, _module_key TEXT, _record_ids UUID[])
RETURNS INTEGER LANGUAGE plpgsql SECURITY DEFINER SET search_path = '' AS $$
DECLARE
  v_ids UUID[] := ARRAY(SELECT DISTINCT ids.id FROM unnest(_record_ids) AS ids(id) WHERE ids.id IS NOT NULL);
  v_labels TEXT;
BEGIN
  PERFORM private.crm_assert_record_admin(_company_id, _module_key);
  IF cardinality(v_ids) NOT BETWEEN 1 AND 50 THEN
    RAISE EXCEPTION 'Choose between 1 and 50 records' USING ERRCODE = '22023';
  END IF;
  PERFORM private.crm_lock_removable_records(_company_id, _module_key, v_ids, false);

  WITH kept AS (
    INSERT INTO public.crm_recycle_bin (company_id, module_key, original_id, label, snapshot, deleted_by)
    SELECT _company_id, _module_key, s.id, private.crm_record_label(_module_key, s.snapshot), s.snapshot, auth.uid()
    FROM (SELECT ids.id, private.crm_record_snapshot(_module_key, ids.id) AS snapshot FROM unnest(v_ids) AS ids(id)) s
    RETURNING label
  )
  SELECT string_agg(kept.label, ', ') INTO v_labels FROM kept;

  IF _module_key = 'leads' THEN
    DELETE FROM public.crm_leads l WHERE l.company_id = _company_id AND l.id = ANY (v_ids);
  ELSIF _module_key = 'contacts' THEN
    UPDATE public.crm_activities a SET contact_id = NULL WHERE a.company_id = _company_id AND a.contact_id = ANY (v_ids) AND a.deal_id IS NOT NULL;
    DELETE FROM public.crm_activities a WHERE a.company_id = _company_id AND a.contact_id = ANY (v_ids);
    UPDATE public.crm_deals d SET contact_id = NULL WHERE d.company_id = _company_id AND d.contact_id = ANY (v_ids);
    DELETE FROM public.crm_contacts c WHERE c.company_id = _company_id AND c.id = ANY (v_ids);
  ELSE
    DELETE FROM public.crm_deals d WHERE d.company_id = _company_id AND d.id = ANY (v_ids);
  END IF;
  PERFORM private.crm_audit_records(_company_id, 'CRM ' || _module_key || ' moved to the recycle bin', left(v_labels, 500));
  RETURN cardinality(v_ids);
END $$;

-- As before, but notes removed along with any record are not listed a second time on their own.
CREATE OR REPLACE FUNCTION public.crm_capture_deleted_note()
RETURNS TRIGGER LANGUAGE plpgsql SECURITY DEFINER SET search_path = '' AS $$
BEGIN
  -- Only a person's own deletion is recoverable; cascades and server maintenance are not captured.
  IF auth.uid() IS NOT NULL AND EXISTS (SELECT 1 FROM public.companies c WHERE c.id = OLD.company_id)
     AND (OLD.custom_record_id IS NULL OR EXISTS (SELECT 1 FROM public.crm_custom_records r WHERE r.id = OLD.custom_record_id))
     AND (OLD.lead_id IS NULL OR EXISTS (SELECT 1 FROM public.crm_leads l WHERE l.id = OLD.lead_id))
     AND (OLD.contact_id IS NULL OR EXISTS (SELECT 1 FROM public.crm_contacts c WHERE c.id = OLD.contact_id))
     AND (OLD.deal_id IS NULL OR EXISTS (SELECT 1 FROM public.crm_deals d WHERE d.id = OLD.deal_id)) THEN
    INSERT INTO public.crm_recycle_bin (company_id, module_key, original_id, label, snapshot, deleted_by)
    VALUES (OLD.company_id, 'notes', OLD.id, left(COALESCE(NULLIF(btrim(OLD.title), ''), OLD.body), 120), to_jsonb(OLD), auth.uid());
  END IF;
  RETURN NULL;
END $$;

-- ---------------------------------------------------------------------------
-- Restore
-- ---------------------------------------------------------------------------
-- Clears links to records that have since gone, so one missing record cannot block the rest.
CREATE FUNCTION private.crm_without_missing_links(_company_id UUID, _row JSONB)
RETURNS JSONB LANGUAGE sql STABLE SET search_path = '' AS $$
  SELECT _row
    || CASE WHEN _row ->> 'lead_id' IS NOT NULL AND NOT EXISTS (SELECT 1 FROM public.crm_leads l WHERE l.company_id = _company_id AND l.id = (_row ->> 'lead_id')::UUID) THEN '{"lead_id":null}'::jsonb ELSE '{}'::jsonb END
    || CASE WHEN _row ->> 'contact_id' IS NOT NULL AND NOT EXISTS (SELECT 1 FROM public.crm_contacts c WHERE c.company_id = _company_id AND c.id = (_row ->> 'contact_id')::UUID) THEN '{"contact_id":null}'::jsonb ELSE '{}'::jsonb END
    || CASE WHEN _row ->> 'deal_id' IS NOT NULL AND NOT EXISTS (SELECT 1 FROM public.crm_deals d WHERE d.company_id = _company_id AND d.id = (_row ->> 'deal_id')::UUID) THEN '{"deal_id":null}'::jsonb ELSE '{}'::jsonb END
$$;

CREATE FUNCTION private.crm_restore_record(_company_id UUID, _module_key TEXT, _snapshot JSONB)
RETURNS VOID LANGUAGE plpgsql SET search_path = '' AS $$
DECLARE
  v_related JSONB := COALESCE(_snapshot -> '_related', '{}'::jsonb);
  v_row JSONB := (_snapshot - '_related') || jsonb_build_object('company_id', _company_id);
  v_owner_key TEXT := CASE _module_key WHEN 'deals' THEN 'owner_id' ELSE 'assigned_user_id' END;
  v_id UUID := (_snapshot ->> 'id')::UUID;
  v_constraint TEXT;
BEGIN
  PERFORM set_config('tsflow.crm_record_maintenance', '1', true);
  -- The old owner may have left; the person restoring it then takes it over.
  IF v_row ->> v_owner_key IS NOT NULL AND NOT EXISTS (
    SELECT 1 FROM public.company_members m WHERE m.company_id = _company_id AND m.user_id = (v_row ->> v_owner_key)::UUID AND m.status = 'Active') THEN
    v_row := v_row || jsonb_build_object(v_owner_key, auth.uid());
  END IF;

  IF _module_key = 'leads' THEN
    INSERT INTO public.crm_leads SELECT r.* FROM jsonb_populate_record(NULL::public.crm_leads, v_row) r;
  ELSIF _module_key = 'contacts' THEN
    IF v_row ->> 'source_lead_id' IS NOT NULL AND (
      NOT EXISTS (SELECT 1 FROM public.crm_leads l WHERE l.id = (v_row ->> 'source_lead_id')::UUID)
      OR EXISTS (SELECT 1 FROM public.crm_contacts c WHERE c.source_lead_id = (v_row ->> 'source_lead_id')::UUID)) THEN
      v_row := v_row || '{"source_lead_id":null}'::jsonb;
    END IF;
    IF EXISTS (SELECT 1 FROM public.crm_contacts c WHERE c.company_id = _company_id AND c.customer_id = (v_row ->> 'customer_id')::UUID AND c.is_primary AND c.is_active) THEN
      v_row := v_row || '{"is_primary":false}'::jsonb;
    END IF;
    INSERT INTO public.crm_contacts SELECT r.* FROM jsonb_populate_record(NULL::public.crm_contacts, v_row) r;
    UPDATE public.crm_deals d SET contact_id = v_id
    WHERE d.company_id = _company_id AND d.contact_id IS NULL AND d.account_id = (v_row ->> 'customer_id')::UUID
      AND d.id IN (SELECT e.value::UUID FROM jsonb_array_elements_text(v_related -> 'linked_deals') e);
    UPDATE public.crm_activities a SET contact_id = v_id
    WHERE a.company_id = _company_id AND a.contact_id IS NULL AND a.customer_id = (v_row ->> 'customer_id')::UUID
      AND a.id IN (SELECT e.value::UUID FROM jsonb_array_elements_text(v_related -> 'linked_activities') e);
  ELSE
    INSERT INTO public.crm_deals SELECT r.* FROM jsonb_populate_record(NULL::public.crm_deals, private.crm_without_missing_links(_company_id, v_row)) r;
    INSERT INTO public.crm_deal_stage_history
    SELECT h.* FROM jsonb_populate_recordset(NULL::public.crm_deal_stage_history, v_related -> 'stage_history') h
    WHERE EXISTS (SELECT 1 FROM public.crm_pipeline_stages s WHERE s.id = h.to_stage_id)
      AND (h.from_stage_id IS NULL OR EXISTS (SELECT 1 FROM public.crm_pipeline_stages s WHERE s.id = h.from_stage_id));
  END IF;

  INSERT INTO public.crm_activities
  SELECT a.* FROM jsonb_array_elements(v_related -> 'activities') e,
    jsonb_populate_record(NULL::public.crm_activities, private.crm_without_missing_links(_company_id, e.value)) a;
  INSERT INTO public.crm_notes
  SELECT n.* FROM jsonb_array_elements(v_related -> 'notes') e,
    jsonb_populate_record(NULL::public.crm_notes, private.crm_without_missing_links(_company_id, e.value)) n;
  INSERT INTO public.crm_attachments
  SELECT f.* FROM jsonb_array_elements(v_related -> 'attachments') e,
    jsonb_populate_record(NULL::public.crm_attachments, private.crm_without_missing_links(_company_id, e.value)) f;
  IF jsonb_typeof(v_related -> 'custom_values') = 'object' THEN
    INSERT INTO public.crm_record_custom_values (company_id, module_key, record_id, "values", updated_by)
    VALUES (_company_id, _module_key, v_id, v_related -> 'custom_values', auth.uid());
  END IF;
  PERFORM set_config('tsflow.crm_record_maintenance', '0', true);
EXCEPTION
  WHEN unique_violation THEN
    GET STACKED DIAGNOSTICS v_constraint = CONSTRAINT_NAME;
    IF v_constraint = 'crm_leads_company_email_unique' THEN
      RAISE EXCEPTION 'Another lead now uses this email address. Change that one first, then restore this one' USING ERRCODE = '23505';
    END IF;
    RAISE EXCEPTION 'This record is already in your CRM' USING ERRCODE = '23505';
  WHEN foreign_key_violation THEN
    RAISE EXCEPTION 'This record cannot be restored because the account or stage it belonged to no longer exists' USING ERRCODE = '23503';
END $$;

-- Same checks as before, plus leads, contacts and deals.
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
  ELSIF v_item.module_key IN ('leads', 'contacts', 'deals') THEN
    PERFORM private.crm_assert_record_admin(v_item.company_id, v_item.module_key);
    PERFORM private.crm_restore_record(v_item.company_id, v_item.module_key, v_item.snapshot);
    PERFORM private.crm_audit_records(v_item.company_id, 'CRM ' || v_item.module_key || ' restored from the recycle bin', v_item.label);
  ELSE
    RAISE EXCEPTION 'This kind of item cannot be restored';
  END IF;
  UPDATE public.crm_recycle_bin SET restored_at = now() WHERE id = _item_id;
  RETURN v_item.original_id;
END $$;

-- ---------------------------------------------------------------------------
-- Duplicates
-- ---------------------------------------------------------------------------
-- 0803 123 4567 and +234 803 123 4567 are the same phone, so only the last ten digits count.
CREATE FUNCTION private.crm_phone_key(_phone TEXT)
RETURNS TEXT LANGUAGE sql IMMUTABLE SET search_path = '' AS $$
  SELECT CASE WHEN char_length(d.digits) >= 7 THEN right(d.digits, 10) END
  FROM (SELECT regexp_replace(COALESCE(_phone, ''), '[^0-9]', '', 'g') AS digits) d
$$;
CREATE FUNCTION private.crm_text_key(_text TEXT)
RETURNS TEXT LANGUAGE sql IMMUTABLE SET search_path = '' AS $$
  SELECT NULLIF(lower(btrim(regexp_replace(COALESCE(_text, ''), '[[:space:]]+', ' ', 'g'))), '')
$$;

-- Returns {total, groups: [{reasons, ids}]}. Contacts are compared only inside one account, because
-- a deal must stay with a contact of its own account.
CREATE FUNCTION public.crm_find_duplicate_records(_company_id UUID, _module_key TEXT)
RETURNS JSONB LANGUAGE plpgsql STABLE SECURITY DEFINER SET search_path = '' AS $$
DECLARE
  v_result JSONB;
BEGIN
  PERFORM private.crm_assert_record_admin(_company_id, _module_key);
  WITH keys AS (
    SELECT l.id, l.created_at, k.reason, k.key
    FROM public.crm_leads l CROSS JOIN LATERAL (VALUES
      ('email', private.crm_text_key(l.email)),
      ('phone', private.crm_phone_key(l.phone)),
      ('TIN', NULLIF(regexp_replace(upper(COALESCE(l.tin, '')), '[^A-Z0-9]', '', 'g'), '')),
      ('name', private.crm_text_key(l.full_name) || '|' || private.crm_text_key(l.business_name))) k(reason, key)
    WHERE _module_key = 'leads' AND l.company_id = _company_id AND l.status <> 'Converted' AND k.key IS NOT NULL
    UNION ALL
    SELECT c.id, c.created_at, k.reason, c.customer_id::TEXT || '|' || k.key
    FROM public.crm_contacts c CROSS JOIN LATERAL (VALUES
      ('email', private.crm_text_key(c.email)),
      ('phone', private.crm_phone_key(c.phone)),
      ('name', private.crm_text_key(c.full_name))) k(reason, key)
    WHERE _module_key = 'contacts' AND c.company_id = _company_id AND k.key IS NOT NULL
  ), matches AS (
    SELECT k.reason, array_agg(k.id ORDER BY k.created_at, k.id) AS ids FROM keys k GROUP BY k.reason, k.key HAVING count(*) > 1
  ), sets AS (
    SELECT m.ids, array_agg(DISTINCT m.reason ORDER BY m.reason) AS reasons FROM matches m GROUP BY m.ids
  )
  SELECT jsonb_build_object('total', (SELECT count(*) FROM sets), 'groups', COALESCE((
    SELECT jsonb_agg(jsonb_build_object('reasons', to_jsonb(s.reasons), 'ids', to_jsonb(s.ids[1:5]), 'size', cardinality(s.ids)))
    FROM (SELECT * FROM sets ORDER BY cardinality(sets.reasons) DESC, sets.ids LIMIT 100) s), '[]'::jsonb)) INTO v_result;
  RETURN v_result;
END $$;

-- _choices says which record each detail comes from: {"email": "<record id>", "cf:branch": "<record id>"}.
-- Anything not listed stays as it is on the kept record, so no value can be made up here.
CREATE FUNCTION public.crm_merge_records(_company_id UUID, _module_key TEXT, _keep_id UUID, _merge_ids UUID[], _choices JSONB DEFAULT '{}')
RETURNS INTEGER LANGUAGE plpgsql SECURITY DEFINER SET search_path = '' AS $$
DECLARE
  v_ids UUID[] := ARRAY(SELECT DISTINCT ids.id FROM unnest(_merge_ids) AS ids(id) WHERE ids.id IS NOT NULL AND ids.id <> _keep_id);
  v_all UUID[] := v_ids || _keep_id;
  v_allowed TEXT[] := CASE _module_key
    WHEN 'leads' THEN ARRAY['full_name', 'business_name', 'email', 'phone', 'tin', 'source', 'status', 'assigned_user_id', 'follow_up_at', 'notes']
    WHEN 'contacts' THEN ARRAY['full_name', 'job_title', 'department', 'email', 'phone', 'assigned_user_id', 'notes'] END;
  v_snapshots JSONB;
  v_choice RECORD;
  v_new JSONB := '{}';
  v_custom JSONB;
  v_active BOOLEAN;
  v_primary BOOLEAN;
  v_source_lead UUID;
BEGIN
  PERFORM private.crm_assert_record_admin(_company_id, _module_key);
  IF v_allowed IS NULL THEN
    RAISE EXCEPTION 'Only leads and contacts can be merged' USING ERRCODE = '22023';
  END IF;
  IF _keep_id IS NULL OR cardinality(v_ids) NOT BETWEEN 1 AND 4 THEN
    RAISE EXCEPTION 'Choose between 2 and 5 records to merge' USING ERRCODE = '22023';
  END IF;
  IF jsonb_typeof(COALESCE(_choices, 'null'::jsonb)) <> 'object' THEN
    RAISE EXCEPTION 'Malformed merge choices' USING ERRCODE = '22023';
  END IF;
  PERFORM private.crm_lock_removable_records(_company_id, _module_key, v_all, true);
  IF _module_key = 'contacts' AND (SELECT count(DISTINCT c.customer_id) FROM public.crm_contacts c WHERE c.id = ANY (v_all)) > 1 THEN
    RAISE EXCEPTION 'Only contacts of the same account can be merged' USING ERRCODE = '22023';
  END IF;

  SELECT jsonb_object_agg(ids.id, private.crm_record_snapshot(_module_key, ids.id)) INTO v_snapshots FROM unnest(v_all) AS ids(id);
  v_custom := COALESCE(v_snapshots #> ARRAY[_keep_id::TEXT, '_related', 'custom_values'], '{}'::jsonb);
  IF jsonb_typeof(v_custom) <> 'object' THEN v_custom := '{}'; END IF;
  FOR v_choice IN SELECT c.key, c.value AS record_id FROM jsonb_each_text(_choices) c LOOP
    IF v_choice.record_id IS NULL OR NOT v_snapshots ? v_choice.record_id THEN
      RAISE EXCEPTION 'Malformed merge choices' USING ERRCODE = '22023';
    ELSIF v_choice.key = ANY (v_allowed) THEN
      v_new := v_new || jsonb_build_object(v_choice.key, v_snapshots -> v_choice.record_id -> v_choice.key);
    ELSIF left(v_choice.key, 3) = 'cf:' THEN
      v_custom := jsonb_strip_nulls((v_custom - substr(v_choice.key, 4))
        || jsonb_build_object(substr(v_choice.key, 4), v_snapshots #> ARRAY[v_choice.record_id, '_related', 'custom_values', substr(v_choice.key, 4)]));
    ELSE
      RAISE EXCEPTION 'Malformed merge choices' USING ERRCODE = '22023';
    END IF;
  END LOOP;

  -- Deals really do change contact, so connected systems are told; everything else moves quietly.
  IF _module_key = 'contacts' THEN
    UPDATE public.crm_deals d SET contact_id = _keep_id WHERE d.company_id = _company_id AND d.contact_id = ANY (v_ids);
  END IF;
  PERFORM set_config('tsflow.crm_record_maintenance', '1', true);
  IF _module_key = 'leads' THEN
    UPDATE public.crm_activities a SET lead_id = _keep_id WHERE a.company_id = _company_id AND a.lead_id = ANY (v_ids);
    UPDATE public.crm_notes n SET lead_id = _keep_id WHERE n.company_id = _company_id AND n.lead_id = ANY (v_ids);
    UPDATE public.crm_attachments f SET lead_id = _keep_id WHERE f.company_id = _company_id AND f.lead_id = ANY (v_ids);
  ELSE
    UPDATE public.crm_activities a SET contact_id = _keep_id WHERE a.company_id = _company_id AND a.contact_id = ANY (v_ids);
    UPDATE public.crm_notes n SET contact_id = _keep_id WHERE n.company_id = _company_id AND n.contact_id = ANY (v_ids);
    UPDATE public.crm_attachments f SET contact_id = _keep_id WHERE f.company_id = _company_id AND f.contact_id = ANY (v_ids);
    UPDATE public.crm_leads l SET converted_contact_id = _keep_id WHERE l.company_id = _company_id AND l.converted_contact_id = ANY (v_ids);
    SELECT bool_or(c.is_active), bool_or(c.is_active AND c.is_primary),
      (array_agg(c.source_lead_id ORDER BY c.id <> _keep_id, c.created_at) FILTER (WHERE c.source_lead_id IS NOT NULL))[1]
      INTO v_active, v_primary, v_source_lead FROM public.crm_contacts c WHERE c.id = ANY (v_all);
  END IF;
  PERFORM set_config('tsflow.crm_record_maintenance', '0', true);

  -- What moved now belongs to the kept record, so only the record and its own fields go to the bin.
  INSERT INTO public.crm_recycle_bin (company_id, module_key, original_id, label, snapshot, deleted_by)
  SELECT _company_id, _module_key, ids.id, left(private.crm_record_label(_module_key, v_snapshots -> ids.id::TEXT), 111) || ' (merged)',
    ((v_snapshots -> ids.id::TEXT) - '_related') || jsonb_build_object('_related', jsonb_build_object(
      'merged_into', _keep_id, 'custom_values', v_snapshots #> ARRAY[ids.id::TEXT, '_related', 'custom_values'],
      'notes', '[]'::jsonb, 'attachments', '[]'::jsonb, 'activities', '[]'::jsonb, 'stage_history', '[]'::jsonb, 'linked_deals', '[]'::jsonb, 'linked_activities', '[]'::jsonb)),
    auth.uid()
  FROM unnest(v_ids) AS ids(id);

  -- The others go first, so the kept record can take over an email address or the primary place.
  IF _module_key = 'leads' THEN
    DELETE FROM public.crm_leads l WHERE l.company_id = _company_id AND l.id = ANY (v_ids);
    UPDATE public.crm_leads l SET full_name = n.full_name, business_name = n.business_name, email = n.email, phone = n.phone, tin = n.tin,
      source = n.source, status = n.status, assigned_user_id = n.assigned_user_id, follow_up_at = n.follow_up_at, notes = n.notes
    FROM jsonb_populate_record(NULL::public.crm_leads, ((v_snapshots -> _keep_id::TEXT) - '_related') || v_new) n
    WHERE l.id = _keep_id;
  ELSE
    DELETE FROM public.crm_contacts c WHERE c.company_id = _company_id AND c.id = ANY (v_ids);
    UPDATE public.crm_contacts c SET full_name = n.full_name, job_title = n.job_title, department = n.department, email = n.email, phone = n.phone,
      assigned_user_id = n.assigned_user_id, notes = n.notes, is_active = v_active,
      is_primary = CASE WHEN v_active THEN v_primary ELSE c.is_primary END, source_lead_id = v_source_lead
    FROM jsonb_populate_record(NULL::public.crm_contacts, ((v_snapshots -> _keep_id::TEXT) - '_related') || v_new) n
    WHERE c.id = _keep_id;
  END IF;
  IF v_custom <> '{}'::jsonb OR EXISTS (SELECT 1 FROM public.crm_record_custom_values v WHERE v.module_key = _module_key AND v.record_id = _keep_id) THEN
    INSERT INTO public.crm_record_custom_values AS existing (company_id, module_key, record_id, "values", updated_by)
    VALUES (_company_id, _module_key, _keep_id, v_custom, auth.uid())
    ON CONFLICT (module_key, record_id) DO UPDATE SET "values" = EXCLUDED."values", updated_by = EXCLUDED.updated_by, updated_at = now();
  END IF;
  PERFORM private.crm_audit_records(_company_id, 'CRM ' || _module_key || ' merged',
    left((SELECT string_agg(private.crm_record_label(_module_key, v_snapshots -> ids.id::TEXT), ', ') FROM unnest(v_ids) AS ids(id)), 400)
      || ' -> ' || private.crm_record_label(_module_key, v_snapshots -> _keep_id::TEXT));
  RETURN cardinality(v_ids);
END $$;

-- ---------------------------------------------------------------------------
-- Filtering by a company's own fields
-- ---------------------------------------------------------------------------
-- Every custom value the caller may read, for records they may read. Access depends on the record's
-- owner and the field, so both are worked out once, not once per record.
CREATE FUNCTION public.crm_readable_custom_values(_module_key TEXT)
RETURNS TABLE (record_id UUID, "values" JSONB)
LANGUAGE plpgsql STABLE SECURITY DEFINER SET search_path = '' AS $$
BEGIN
  IF auth.uid() IS NULL OR NOT private.current_authenticated_session_is_active(auth.uid())
     OR (private.user_mfa_needs_aal2(auth.uid()) AND COALESCE(auth.jwt() ->> 'aal', '') <> 'aal2') THEN
    RAISE EXCEPTION 'An active MFA-verified session is required' USING ERRCODE = '42501';
  END IF;
  RETURN QUERY
  WITH companies AS MATERIALIZED (
    SELECT m.company_id,
      -- A value without a readable field is left out: archived fields and restricted ones alike.
      ARRAY(SELECT f.field_key FROM public.crm_custom_fields f
        WHERE f.company_id = m.company_id AND f.module_key = _module_key AND NOT f.is_archived
          AND private.crm_record_field_allowed(m.company_id, _module_key, f.field_key, false)) AS readable
    FROM public.company_members m WHERE m.user_id = auth.uid() AND m.status = 'Active'
  ), records AS MATERIALIZED (
    SELECT l.id, l.company_id, l.assigned_user_id AS owner_id FROM public.crm_leads l WHERE _module_key = 'leads' AND l.company_id IN (SELECT c.company_id FROM companies c)
    UNION ALL SELECT p.id, p.company_id, p.assigned_user_id FROM public.crm_contacts p WHERE _module_key = 'contacts' AND p.company_id IN (SELECT c.company_id FROM companies c)
    UNION ALL SELECT d.id, d.company_id, d.owner_id FROM public.crm_deals d WHERE _module_key = 'deals' AND d.company_id IN (SELECT c.company_id FROM companies c)
  ), distinct_owners AS MATERIALIZED (
    SELECT DISTINCT r.company_id, r.owner_id FROM records r
  ), owners AS MATERIALIZED (
    SELECT o.company_id, o.owner_id FROM distinct_owners o
    WHERE private.crm_standard_record_allowed(o.company_id, _module_key, o.owner_id, false)
  )
  SELECT v.record_id, COALESCE((SELECT jsonb_object_agg(e.key, e.value) FROM jsonb_each(v."values") e WHERE e.key = ANY (c.readable)), '{}'::jsonb)
  FROM public.crm_record_custom_values v
  JOIN companies c ON c.company_id = v.company_id AND cardinality(c.readable) > 0
  JOIN records r ON r.id = v.record_id AND r.company_id = v.company_id
  JOIN owners o ON o.company_id = r.company_id AND o.owner_id IS NOT DISTINCT FROM r.owner_id
  WHERE v.module_key = _module_key;
END $$;

-- The usual list views with the caller's readable values beside them. Used only when a filter or
-- sort needs one of the company's own fields.
CREATE VIEW public.crm_leads_search_custom WITH (security_invoker = true) AS
  SELECT s.*, c."values" AS cf FROM public.crm_leads_search s LEFT JOIN public.crm_readable_custom_values('leads') c ON c.record_id = s.id;
CREATE VIEW public.crm_contacts_search_custom WITH (security_invoker = true) AS
  SELECT s.*, c."values" AS cf FROM public.crm_contacts_search s LEFT JOIN public.crm_readable_custom_values('contacts') c ON c.record_id = s.id;
CREATE VIEW public.crm_deals_search_custom WITH (security_invoker = true) AS
  SELECT s.*, c."values" AS cf FROM public.crm_deals_search s LEFT JOIN public.crm_readable_custom_values('deals') c ON c.record_id = s.id;

-- ---------------------------------------------------------------------------
-- Accounts list
-- ---------------------------------------------------------------------------
-- Counts follow the caller's own access: a sales rep counts only the contacts and deals they can open.
CREATE VIEW public.crm_accounts_search WITH (security_invoker = true) AS
  SELECT customer.id, customer.company_id, customer.name, customer.email, customer.phone, customer.tin, customer.city, customer.state,
    customer.status::TEXT AS status, customer.created_at, customer.updated_at,
    COALESCE(profile.classification, 'Standard') AS classification, profile.industry, profile.website, profile.account_owner_id,
    contacts.contact_count, deals.open_deal_count, deals.won_deal_count, activity.last_activity_at,
    profile.account_owner_id IS NOT NULL AS has_owner
  FROM public.customers customer
  LEFT JOIN public.crm_account_profiles profile ON profile.customer_id = customer.id AND profile.company_id = customer.company_id
  LEFT JOIN LATERAL (
    SELECT count(*)::INTEGER AS contact_count FROM public.crm_contacts c
    WHERE c.company_id = customer.company_id AND c.customer_id = customer.id AND c.is_active) contacts ON true
  LEFT JOIN LATERAL (
    SELECT count(*) FILTER (WHERE NOT s.is_won AND NOT s.is_lost)::INTEGER AS open_deal_count, count(*) FILTER (WHERE s.is_won)::INTEGER AS won_deal_count
    FROM public.crm_deals d JOIN public.crm_pipeline_stages s ON s.id = d.stage_id AND s.company_id = d.company_id
    WHERE d.company_id = customer.company_id AND d.account_id = customer.id) deals ON true
  LEFT JOIN LATERAL (
    SELECT max(COALESCE(a.completed_at, a.created_at)) AS last_activity_at FROM public.crm_activities a
    WHERE a.company_id = customer.company_id AND a.customer_id = customer.id) activity ON true;

REVOKE ALL ON public.crm_leads_search_custom, public.crm_contacts_search_custom, public.crm_deals_search_custom, public.crm_accounts_search FROM PUBLIC, anon, authenticated;
GRANT SELECT ON public.crm_leads_search_custom, public.crm_contacts_search_custom, public.crm_deals_search_custom, public.crm_accounts_search TO authenticated;

REVOKE ALL ON FUNCTION
  private.crm_assert_record_admin(UUID, TEXT),
  private.crm_lock_removable_records(UUID, TEXT, UUID[], BOOLEAN),
  private.crm_record_label(TEXT, JSONB),
  private.crm_record_snapshot(TEXT, UUID),
  private.crm_audit_records(UUID, TEXT, TEXT),
  private.crm_without_missing_links(UUID, JSONB),
  private.crm_restore_record(UUID, TEXT, JSONB),
  private.crm_phone_key(TEXT),
  private.crm_text_key(TEXT),
  public.crm_capture_deleted_note(),
  public.crm_delete_records(UUID, TEXT, UUID[]),
  public.crm_restore_recycle_bin_item(UUID),
  public.crm_find_duplicate_records(UUID, TEXT),
  public.crm_merge_records(UUID, TEXT, UUID, UUID[], JSONB),
  public.crm_readable_custom_values(TEXT)
FROM PUBLIC, anon, authenticated;
GRANT EXECUTE ON FUNCTION
  public.crm_delete_records(UUID, TEXT, UUID[]),
  public.crm_restore_recycle_bin_item(UUID),
  public.crm_find_duplicate_records(UUID, TEXT),
  public.crm_merge_records(UUID, TEXT, UUID, UUID[], JSONB),
  public.crm_readable_custom_values(TEXT)
TO authenticated;

COMMIT;
