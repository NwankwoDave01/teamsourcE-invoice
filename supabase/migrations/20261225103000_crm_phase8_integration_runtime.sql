-- TS-Flow Enterprise CRM — Phase 8: runtime for webhooks, API tokens, webforms and retention.
-- Phase 7 stored the settings for these features; this migration makes them do something.
-- NOTE: Do NOT apply directly to live production without independent review.
-- Strictly CRM-only. Requires the Phase 5, 6 and 7 migrations.
BEGIN;

-- ---------------------------------------------------------------------------
-- 1) Shared: which columns of a record may leave the system
-- ---------------------------------------------------------------------------
CREATE OR REPLACE FUNCTION private.crm_public_record(_module_key TEXT, _record JSONB)
RETURNS JSONB
LANGUAGE SQL
IMMUTABLE
SET search_path = ''
AS $$
  SELECT COALESCE(jsonb_object_agg(e.key, e.value), '{}'::JSONB)
  FROM jsonb_each(_record) AS e
  WHERE e.key = ANY (CASE _module_key
    WHEN 'leads' THEN ARRAY['id', 'full_name', 'business_name', 'email', 'phone', 'source', 'status', 'score', 'assigned_user_id', 'follow_up_at', 'converted_at', 'created_at', 'updated_at']
    WHEN 'contacts' THEN ARRAY['id', 'customer_id', 'full_name', 'job_title', 'department', 'email', 'phone', 'assigned_user_id', 'is_primary', 'is_active', 'created_at', 'updated_at']
    WHEN 'deals' THEN ARRAY['id', 'title', 'account_id', 'contact_id', 'pipeline_id', 'stage_id', 'owner_id', 'amount', 'currency', 'expected_close_date', 'created_at', 'updated_at']
    ELSE ARRAY[]::TEXT[]
  END);
$$;
REVOKE ALL ON FUNCTION private.crm_public_record(TEXT, JSONB) FROM PUBLIC, anon, authenticated;

CREATE TABLE private.crm_rate_limits (
  bucket TEXT PRIMARY KEY,
  window_start TIMESTAMPTZ NOT NULL DEFAULT now(),
  hits INTEGER NOT NULL DEFAULT 1
);
REVOKE ALL ON TABLE private.crm_rate_limits FROM PUBLIC, anon, authenticated, service_role;

-- Counts this call and reports whether the caller is still within the limit.
CREATE OR REPLACE FUNCTION private.crm_within_rate_limit(_bucket TEXT, _max INTEGER, _window INTERVAL)
RETURNS BOOLEAN
LANGUAGE SQL
SECURITY DEFINER
SET search_path = ''
AS $$
  INSERT INTO private.crm_rate_limits AS r (bucket) VALUES (_bucket)
  ON CONFLICT (bucket) DO UPDATE SET
    hits = CASE WHEN r.window_start <= now() - _window THEN 1 ELSE r.hits + 1 END,
    window_start = CASE WHEN r.window_start <= now() - _window THEN now() ELSE r.window_start END
  RETURNING hits <= _max;
$$;
REVOKE ALL ON FUNCTION private.crm_within_rate_limit(TEXT, INTEGER, INTERVAL) FROM PUBLIC, anon, authenticated;

-- ---------------------------------------------------------------------------
-- 2) Webhooks: signing secrets, transactional outbox, claim/complete for the worker
-- ---------------------------------------------------------------------------
ALTER TABLE public.crm_webhooks
  ADD COLUMN signing_secret_id UUID,
  ADD CONSTRAINT crm_webhooks_event_types_check CHECK (
    cardinality(event_types) >= 1 AND event_types <@ ARRAY[
      'lead.created', 'lead.updated', 'lead.status_changed', 'contact.created', 'contact.updated',
      'deal.created', 'deal.updated', 'deal.stage_changed']::TEXT[]);

ALTER TABLE public.crm_webhook_deliveries
  ALTER COLUMN delivered_at DROP NOT NULL,
  ALTER COLUMN delivered_at DROP DEFAULT,
  ADD COLUMN payload JSONB NOT NULL DEFAULT '{}'::JSONB,
  ADD COLUMN status TEXT NOT NULL DEFAULT 'pending' CHECK (status IN ('pending', 'delivering', 'succeeded', 'failed')),
  ADD COLUMN attempts INTEGER NOT NULL DEFAULT 0,
  ADD COLUMN next_attempt_at TIMESTAMPTZ NOT NULL DEFAULT now(),
  ADD COLUMN locked_at TIMESTAMPTZ,
  ADD COLUMN created_at TIMESTAMPTZ NOT NULL DEFAULT now();
CREATE INDEX crm_webhook_deliveries_due_idx ON public.crm_webhook_deliveries (next_attempt_at) WHERE status IN ('pending', 'delivering');
CREATE INDEX crm_webhook_deliveries_company_idx ON public.crm_webhook_deliveries (company_id, created_at DESC);

CREATE OR REPLACE FUNCTION public.crm_rotate_webhook_secret(_webhook_id UUID)
RETURNS TEXT
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = ''
AS $$
DECLARE
  v_hook public.crm_webhooks%ROWTYPE;
  v_secret TEXT := 'whsec_' || replace(gen_random_uuid()::TEXT || gen_random_uuid()::TEXT, '-', '');
BEGIN
  IF auth.uid() IS NULL
     OR NOT private.current_authenticated_session_is_active(auth.uid())
     OR (private.user_mfa_needs_aal2(auth.uid()) AND COALESCE(auth.jwt() ->> 'aal', '') <> 'aal2') THEN
    RAISE EXCEPTION 'An active MFA-verified session is required' USING ERRCODE = '42501';
  END IF;
  SELECT * INTO v_hook FROM public.crm_webhooks WHERE id = _webhook_id FOR UPDATE;
  IF NOT FOUND OR NOT COALESCE(public.crm_can_manage_shared_views(v_hook.company_id), false) THEN
    RAISE EXCEPTION 'Webhook not found or not permitted' USING ERRCODE = '42501';
  END IF;

  IF v_hook.signing_secret_id IS NULL THEN
    UPDATE public.crm_webhooks
    SET signing_secret_id = vault.create_secret(v_secret, 'crm_webhook_' || _webhook_id::TEXT, 'CRM webhook signing secret')
    WHERE id = _webhook_id;
  ELSE
    PERFORM vault.update_secret(v_hook.signing_secret_id, v_secret);
  END IF;
  RETURN v_secret;
END $$;
REVOKE ALL ON FUNCTION public.crm_rotate_webhook_secret(UUID) FROM PUBLIC, anon;
GRANT EXECUTE ON FUNCTION public.crm_rotate_webhook_secret(UUID) TO authenticated;

CREATE OR REPLACE FUNCTION public.crm_drop_webhook_secret()
RETURNS TRIGGER
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = ''
AS $$
BEGIN
  DELETE FROM vault.secrets WHERE id = OLD.signing_secret_id;
  RETURN NULL;
END $$;
CREATE TRIGGER crm_webhooks_drop_secret AFTER DELETE ON public.crm_webhooks
  FOR EACH ROW EXECUTE FUNCTION public.crm_drop_webhook_secret();

-- Events are written in the same transaction as the change, so a rolled-back change
-- never sends an event and a committed one is never lost.
CREATE OR REPLACE FUNCTION public.crm_enqueue_webhook_events()
RETURNS TRIGGER
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = ''
AS $$
DECLARE
  v_module TEXT := TG_ARGV[0];
  v_entity TEXT := rtrim(TG_ARGV[0], 's');
  v_new JSONB := to_jsonb(NEW);
  v_old JSONB;
  v_events TEXT[];
BEGIN
  IF TG_OP = 'INSERT' THEN
    v_events := ARRAY[v_entity || '.created'];
  ELSE
    v_old := to_jsonb(OLD);
    IF private.crm_public_record(v_module, v_new) - 'updated_at' = private.crm_public_record(v_module, v_old) - 'updated_at' THEN
      RETURN NULL;
    END IF;
    v_events := ARRAY[v_entity || '.updated'];
    IF v_module = 'leads' AND v_new -> 'status' IS DISTINCT FROM v_old -> 'status' THEN
      v_events := v_events || 'lead.status_changed'::TEXT;
    ELSIF v_module = 'deals' AND v_new -> 'stage_id' IS DISTINCT FROM v_old -> 'stage_id' THEN
      v_events := v_events || 'deal.stage_changed'::TEXT;
    END IF;
  END IF;

  INSERT INTO public.crm_webhook_deliveries (company_id, webhook_id, event_type, payload)
  SELECT NEW.company_id, w.id, e.event, jsonb_build_object(
    'event', e.event, 'company_id', NEW.company_id, 'occurred_at', now(),
    'data', private.crm_public_record(v_module, v_new))
  FROM public.crm_webhooks w
  CROSS JOIN LATERAL unnest(v_events) AS e(event)
  WHERE w.company_id = NEW.company_id AND w.is_active AND w.signing_secret_id IS NOT NULL AND e.event = ANY (w.event_types);
  RETURN NULL;
END $$;
CREATE TRIGGER crm_leads_enqueue_webhooks AFTER INSERT OR UPDATE ON public.crm_leads
  FOR EACH ROW EXECUTE FUNCTION public.crm_enqueue_webhook_events('leads');
CREATE TRIGGER crm_contacts_enqueue_webhooks AFTER INSERT OR UPDATE ON public.crm_contacts
  FOR EACH ROW EXECUTE FUNCTION public.crm_enqueue_webhook_events('contacts');
CREATE TRIGGER crm_deals_enqueue_webhooks AFTER INSERT OR UPDATE ON public.crm_deals
  FOR EACH ROW EXECUTE FUNCTION public.crm_enqueue_webhook_events('deals');

-- Hands a batch to one worker. A worker that dies mid-batch loses its claim after 5 minutes.
CREATE OR REPLACE FUNCTION public.crm_claim_webhook_deliveries(_limit INTEGER DEFAULT 20)
RETURNS TABLE (id UUID, target_url TEXT, signing_secret TEXT, event_type TEXT, payload JSONB, attempts INTEGER)
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = ''
AS $$
BEGIN
  RETURN QUERY
  WITH due AS (
    SELECT d.id FROM public.crm_webhook_deliveries d
    JOIN public.crm_webhooks w ON w.id = d.webhook_id
    WHERE w.is_active AND w.signing_secret_id IS NOT NULL
      AND ((d.status = 'pending' AND d.next_attempt_at <= now())
        OR (d.status = 'delivering' AND d.locked_at < now() - INTERVAL '5 minutes'))
    ORDER BY d.next_attempt_at
    LIMIT LEAST(GREATEST(COALESCE(_limit, 20), 1), 100)
    FOR UPDATE OF d SKIP LOCKED
  ), claimed AS (
    UPDATE public.crm_webhook_deliveries d
    SET status = 'delivering', locked_at = now(), attempts = d.attempts + 1
    FROM due WHERE d.id = due.id
    RETURNING d.id, d.webhook_id, d.event_type, d.payload, d.attempts
  )
  SELECT c.id, w.target_url, s.decrypted_secret, c.event_type, c.payload, c.attempts
  FROM claimed c
  JOIN public.crm_webhooks w ON w.id = c.webhook_id
  JOIN vault.decrypted_secrets s ON s.id = w.signing_secret_id;
END $$;

CREATE OR REPLACE FUNCTION public.crm_complete_webhook_delivery(
  _delivery_id UUID, _attempt INTEGER, _response_status INTEGER, _error TEXT DEFAULT NULL
)
RETURNS TEXT
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = ''
AS $$
DECLARE
  v_ok BOOLEAN := COALESCE(_response_status BETWEEN 200 AND 299, false);
  v_status TEXT;
BEGIN
  UPDATE public.crm_webhook_deliveries d
  SET status = CASE WHEN v_ok THEN 'succeeded' WHEN d.attempts >= 6 THEN 'failed' ELSE 'pending' END,
      success = v_ok,
      response_status = _response_status,
      error_message = CASE WHEN v_ok THEN NULL ELSE left(COALESCE(_error, 'HTTP ' || _response_status), 500) END,
      delivered_at = CASE WHEN v_ok THEN now() END,
      locked_at = NULL,
      next_attempt_at = now() + (ARRAY['1 minute', '5 minutes', '30 minutes', '2 hours', '12 hours', '12 hours'])[LEAST(d.attempts, 6)]::INTERVAL
  -- Matching the attempt number stops a worker that lost its claim from overwriting a newer result.
  WHERE d.id = _delivery_id AND d.status = 'delivering' AND d.attempts = _attempt
  RETURNING d.status INTO v_status;
  RETURN v_status;
END $$;

-- ---------------------------------------------------------------------------
-- 3) API tokens: one entry point that authenticates the token and enforces its scope and tenant
-- ---------------------------------------------------------------------------
ALTER TABLE public.crm_api_tokens ADD COLUMN last_used_at TIMESTAMPTZ;
GRANT SELECT (last_used_at) ON TABLE public.crm_api_tokens TO authenticated;

CREATE OR REPLACE FUNCTION public.crm_api_request(
  _token_hash TEXT, _operation TEXT, _resource TEXT, _params JSONB DEFAULT '{}'::JSONB
)
RETURNS JSONB
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = ''
AS $$
DECLARE
  v_token public.crm_api_tokens%ROWTYPE;
  v_limit INTEGER;
  v_rows JSONB;
  v_lead public.crm_leads%ROWTYPE;
  v_after UUID;
  v_since TIMESTAMPTZ;
BEGIN
  -- A token stops working with its creator's membership, so a leaver keeps no access.
  SELECT t.* INTO v_token FROM public.crm_api_tokens t
  WHERE t.token_hash = _token_hash AND t.revoked_at IS NULL AND (t.expires_at IS NULL OR t.expires_at > now())
    AND EXISTS (SELECT 1 FROM public.company_members m
      WHERE m.company_id = t.company_id AND m.user_id = t.created_by AND m.status = 'Active');
  IF NOT FOUND THEN
    RETURN jsonb_build_object('status', 401, 'body', jsonb_build_object('error', 'Invalid, expired or revoked API token'));
  END IF;
  IF NOT private.crm_within_rate_limit('api:' || v_token.id, 120, INTERVAL '1 minute') THEN
    RETURN jsonb_build_object('status', 429, 'body', jsonb_build_object('error', 'Rate limit exceeded: 120 requests per minute'));
  END IF;
  UPDATE public.crm_api_tokens SET last_used_at = now()
  WHERE id = v_token.id AND (last_used_at IS NULL OR last_used_at < now() - INTERVAL '1 minute');

  IF _resource NOT IN ('leads', 'contacts', 'deals') THEN
    RETURN jsonb_build_object('status', 404, 'body', jsonb_build_object('error', 'Unknown resource'));
  END IF;

  IF _operation = 'list' THEN
    IF NOT 'crm.read' = ANY (v_token.scopes) THEN
      RETURN jsonb_build_object('status', 403, 'body', jsonb_build_object('error', 'This token lacks the crm.read scope'));
    END IF;
    IF NOT pg_input_is_valid(COALESCE(_params ->> 'limit', '50'), 'integer')
       OR NOT pg_input_is_valid(COALESCE(_params ->> 'after', '00000000-0000-0000-0000-000000000000'), 'uuid')
       OR NOT pg_input_is_valid(COALESCE(_params ->> 'updated_since', '-infinity'), 'timestamptz') THEN
      RETURN jsonb_build_object('status', 400, 'body', jsonb_build_object('error', 'Invalid limit, after or updated_since'));
    END IF;
    v_limit := LEAST(GREATEST(COALESCE((_params ->> 'limit')::INTEGER, 50), 1), 100);
    v_after := (_params ->> 'after')::UUID;
    v_since := (_params ->> 'updated_since')::TIMESTAMPTZ;
    EXECUTE format(
      'SELECT COALESCE(jsonb_agg(private.crm_public_record(%L, to_jsonb(r)) ORDER BY r.id), ''[]''::JSONB) FROM ('
      'SELECT * FROM public.%I t WHERE t.company_id = $1 AND ($2 IS NULL OR t.id > $2) AND ($3 IS NULL OR t.updated_at >= $3) '
      'ORDER BY t.id LIMIT $4) r', _resource, 'crm_' || _resource)
      INTO v_rows USING v_token.company_id, v_after, v_since, v_limit;
    RETURN jsonb_build_object('status', 200, 'body', jsonb_build_object(
      'data', v_rows,
      'next_after', CASE WHEN jsonb_array_length(v_rows) = v_limit THEN v_rows -> -1 -> 'id' END));
  END IF;

  IF _operation = 'create' AND _resource = 'leads' THEN
    IF NOT 'crm.write' = ANY (v_token.scopes) THEN
      RETURN jsonb_build_object('status', 403, 'body', jsonb_build_object('error', 'This token lacks the crm.write scope'));
    END IF;
    BEGIN
      -- No owner is accepted from the caller: assignment rules decide, as for any other new lead.
      INSERT INTO public.crm_leads (company_id, full_name, business_name, email, phone, tin, source, notes, created_by)
      VALUES (v_token.company_id, btrim(_params ->> 'full_name'), NULLIF(btrim(_params ->> 'business_name'), ''),
        NULLIF(btrim(_params ->> 'email'), ''), NULLIF(btrim(_params ->> 'phone'), ''), NULLIF(btrim(_params ->> 'tin'), ''),
        COALESCE(NULLIF(btrim(_params ->> 'source'), ''), 'Other'), left(NULLIF(btrim(_params ->> 'notes'), ''), 10000), v_token.created_by)
      RETURNING * INTO v_lead;
    EXCEPTION
      WHEN unique_violation THEN
        RETURN jsonb_build_object('status', 409, 'body', jsonb_build_object('error', 'An open lead with this email already exists'));
      WHEN check_violation OR not_null_violation THEN
        RETURN jsonb_build_object('status', 422, 'body', jsonb_build_object('error', 'full_name is required, and every field must be within its allowed length and values'));
    END;
    RETURN jsonb_build_object('status', 201, 'body', jsonb_build_object('data', private.crm_public_record('leads', to_jsonb(v_lead))));
  END IF;

  RETURN jsonb_build_object('status', 405, 'body', jsonb_build_object('error', 'This operation is not supported for this resource'));
END $$;

-- ---------------------------------------------------------------------------
-- 4) Public webforms
-- ---------------------------------------------------------------------------
ALTER TABLE public.crm_webforms ADD CONSTRAINT crm_webforms_fields_check CHECK (
  jsonb_typeof(fields) = 'array' AND fields ? 'full_name'
  AND fields <@ '["full_name","business_name","email","phone","notes"]'::JSONB);

CREATE OR REPLACE FUNCTION public.crm_get_public_webform(_form_id UUID)
RETURNS JSONB
LANGUAGE SQL
STABLE
SECURITY DEFINER
SET search_path = ''
AS $$
  SELECT jsonb_build_object('name', f.name, 'fields', f.fields, 'require_captcha', f.require_captcha)
  FROM public.crm_webforms f WHERE f.id = _form_id AND f.is_active;
$$;

CREATE OR REPLACE FUNCTION public.crm_submit_webform(
  _form_id UUID, _values JSONB, _captcha_verified BOOLEAN, _client_key TEXT
)
RETURNS JSONB
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = ''
AS $$
DECLARE
  v_form public.crm_webforms%ROWTYPE;
  v_clean JSONB;
BEGIN
  SELECT * INTO v_form FROM public.crm_webforms WHERE id = _form_id AND is_active;
  IF NOT FOUND THEN
    RETURN jsonb_build_object('status', 404, 'body', jsonb_build_object('error', 'This form is not available'));
  END IF;
  IF NOT private.crm_within_rate_limit('form-client:' || _form_id || ':' || COALESCE(_client_key, ''), 5, INTERVAL '10 minutes')
     OR NOT private.crm_within_rate_limit('form:' || _form_id, 300, INTERVAL '1 hour') THEN
    RETURN jsonb_build_object('status', 429, 'body', jsonb_build_object('error', 'Too many submissions. Please try again later.'));
  END IF;
  IF v_form.require_captcha AND NOT COALESCE(_captcha_verified, false) THEN
    RETURN jsonb_build_object('status', 400, 'body', jsonb_build_object('error', 'Complete the CAPTCHA and try again.'));
  END IF;

  -- Only the fields this form asks for are read; anything else a visitor sends is ignored.
  SELECT COALESCE(jsonb_object_agg(e.key, btrim(e.value)), '{}'::JSONB) INTO v_clean
  FROM jsonb_each_text(_values) AS e WHERE v_form.fields ? e.key AND NULLIF(btrim(e.value), '') IS NOT NULL;
  IF v_clean ->> 'full_name' IS NULL OR (v_clean ->> 'email' IS NULL AND v_clean ->> 'phone' IS NULL) THEN
    RETURN jsonb_build_object('status', 422, 'body', jsonb_build_object('error', 'Enter your name and an email address or phone number.'));
  END IF;

  BEGIN
    INSERT INTO public.crm_leads (company_id, full_name, business_name, email, phone, notes, source, assigned_user_id, created_by)
    VALUES (v_form.company_id, v_clean ->> 'full_name', v_clean ->> 'business_name', v_clean ->> 'email', v_clean ->> 'phone',
      left(v_clean ->> 'notes', 5000), v_form.default_source,
      CASE WHEN private.crm_is_valid_owner(v_form.company_id, v_form.assign_to_user_id, 'leads') THEN v_form.assign_to_user_id END,
      NULL);
    UPDATE public.crm_webforms SET submissions_count = submissions_count + 1 WHERE id = _form_id;
  EXCEPTION
    -- Same answer as success: a public form must not reveal who is already a lead.
    WHEN unique_violation THEN NULL;
    WHEN check_violation THEN
      RETURN jsonb_build_object('status', 422, 'body', jsonb_build_object('error', 'One of the answers is too long.'));
  END;
  RETURN jsonb_build_object('status', 200, 'body', jsonb_build_object('ok', true));
END $$;

-- ---------------------------------------------------------------------------
-- 5) Retention. Limited to operational logs and to deactivating dormant contacts:
--    leads, deals and activities are business records and are never removed automatically.
-- ---------------------------------------------------------------------------
ALTER TABLE public.crm_retention_policies
  ADD COLUMN last_run_at TIMESTAMPTZ,
  ADD COLUMN last_affected INTEGER;
REVOKE INSERT, UPDATE ON TABLE public.crm_retention_policies FROM authenticated;
GRANT INSERT (company_id, module_key, retain_days, auto_archive), UPDATE (company_id, module_key, retain_days, auto_archive)
  ON TABLE public.crm_retention_policies TO authenticated;

CREATE OR REPLACE FUNCTION private.crm_apply_retention_policies()
RETURNS INTEGER
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = ''
AS $$
DECLARE
  v_policy public.crm_retention_policies%ROWTYPE;
  v_cutoff TIMESTAMPTZ;
  v_count INTEGER;
  v_total INTEGER := 0;
BEGIN
  FOR v_policy IN SELECT * FROM public.crm_retention_policies WHERE auto_archive LOOP
    v_cutoff := now() - make_interval(days => v_policy.retain_days);
    CASE v_policy.module_key
      WHEN 'contacts' THEN
        UPDATE public.crm_contacts c SET is_active = false
        WHERE c.company_id = v_policy.company_id AND c.is_active AND c.updated_at < v_cutoff
          AND NOT EXISTS (SELECT 1 FROM public.crm_activities a WHERE a.contact_id = c.id
            AND (a.completed_at IS NULL OR a.updated_at >= v_cutoff))
          AND NOT EXISTS (SELECT 1 FROM public.crm_deals d JOIN public.crm_pipeline_stages s ON s.id = d.stage_id
            WHERE d.contact_id = c.id AND NOT s.is_won AND NOT s.is_lost);
      WHEN 'recycle_bin' THEN
        DELETE FROM public.crm_recycle_bin b WHERE b.company_id = v_policy.company_id AND b.deleted_at < v_cutoff;
      WHEN 'workflow_runs' THEN
        -- Successful runs of run-once workflows are what stops them running again; keep those.
        DELETE FROM public.crm_workflow_runs r WHERE r.company_id = v_policy.company_id AND r.executed_at < v_cutoff
          AND NOT (r.status IN ('succeeded', 'skipped') AND EXISTS (
            SELECT 1 FROM public.crm_workflows w WHERE w.id = r.workflow_id AND NOT w.allow_reentry));
      WHEN 'webhook_deliveries' THEN
        DELETE FROM public.crm_webhook_deliveries d WHERE d.company_id = v_policy.company_id
          AND d.created_at < v_cutoff AND d.status IN ('succeeded', 'failed');
    END CASE;
    GET DIAGNOSTICS v_count = ROW_COUNT;
    v_total := v_total + v_count;
    UPDATE public.crm_retention_policies SET last_run_at = now(), last_affected = v_count
    WHERE company_id = v_policy.company_id AND module_key = v_policy.module_key;
  END LOOP;
  DELETE FROM private.crm_rate_limits WHERE window_start < now() - INTERVAL '1 day';
  RETURN v_total;
END $$;
REVOKE ALL ON FUNCTION private.crm_apply_retention_policies() FROM PUBLIC, anon, authenticated, service_role;

-- ---------------------------------------------------------------------------
-- 6) Scheduling. The worker URL and its shared secret belong to the deployment, so they are read
--    from Vault (crm_worker_url, crm_worker_secret). Until both exist, events simply wait.
-- ---------------------------------------------------------------------------
CREATE OR REPLACE FUNCTION private.crm_wake_webhook_worker()
RETURNS BOOLEAN
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = ''
AS $$
DECLARE
  v_url TEXT;
  v_secret TEXT;
BEGIN
  IF NOT EXISTS (
    SELECT 1 FROM public.crm_webhook_deliveries d
    WHERE (d.status = 'pending' AND d.next_attempt_at <= now())
       OR (d.status = 'delivering' AND d.locked_at < now() - INTERVAL '5 minutes')
  ) THEN
    RETURN false;
  END IF;
  SELECT s.decrypted_secret INTO v_url FROM vault.decrypted_secrets s WHERE s.name = 'crm_worker_url';
  SELECT s.decrypted_secret INTO v_secret FROM vault.decrypted_secrets s WHERE s.name = 'crm_worker_secret';
  IF v_url IS NULL OR v_secret IS NULL THEN
    RETURN false;
  END IF;
  PERFORM net.http_post(
    url := v_url,
    body := '{}'::JSONB,
    headers := jsonb_build_object('Content-Type', 'application/json', 'Authorization', 'Bearer ' || v_secret),
    timeout_milliseconds := 5000);
  RETURN true;
END $$;
REVOKE ALL ON FUNCTION private.crm_wake_webhook_worker() FROM PUBLIC, anon, authenticated, service_role;

DO $$
DECLARE
  v_job BIGINT;
BEGIN
  FOR v_job IN SELECT jobid FROM cron.job WHERE jobname IN ('crm-webhook-worker', 'crm-retention') LOOP
    PERFORM cron.unschedule(v_job);
  END LOOP;
  PERFORM cron.schedule('crm-webhook-worker', '* * * * *', 'select private.crm_wake_webhook_worker();');
  PERFORM cron.schedule('crm-retention', '17 2 * * *', 'select private.crm_apply_retention_policies();');
END $$;

-- Routine bookkeeping (last_used_at, last_run_at) is not a settings change and must not fill the audit.
DROP TRIGGER crm_settings_audit_api_tokens ON public.crm_api_tokens;
CREATE TRIGGER crm_settings_audit_api_tokens
  AFTER INSERT OR DELETE OR UPDATE OF name, scopes, expires_at, revoked_at ON public.crm_api_tokens
  FOR EACH ROW EXECUTE FUNCTION public.crm_audit_settings_change();
DROP TRIGGER crm_settings_audit_retention_policies ON public.crm_retention_policies;
CREATE TRIGGER crm_settings_audit_retention_policies
  AFTER INSERT OR DELETE OR UPDATE OF retain_days, auto_archive ON public.crm_retention_policies
  FOR EACH ROW EXECUTE FUNCTION public.crm_audit_settings_change();

-- Server-only entry points: never callable with a browser session.
REVOKE ALL ON FUNCTION
  public.crm_claim_webhook_deliveries(INTEGER), public.crm_complete_webhook_delivery(UUID, INTEGER, INTEGER, TEXT),
  public.crm_api_request(TEXT, TEXT, TEXT, JSONB), public.crm_get_public_webform(UUID),
  public.crm_submit_webform(UUID, JSONB, BOOLEAN, TEXT),
  public.crm_enqueue_webhook_events(), public.crm_drop_webhook_secret()
FROM PUBLIC, anon, authenticated;
GRANT EXECUTE ON FUNCTION
  public.crm_claim_webhook_deliveries(INTEGER), public.crm_complete_webhook_delivery(UUID, INTEGER, INTEGER, TEXT),
  public.crm_api_request(TEXT, TEXT, TEXT, JSONB), public.crm_get_public_webform(UUID),
  public.crm_submit_webform(UUID, JSONB, BOOLEAN, TEXT)
TO service_role;

NOTIFY pgrst, 'reload schema';
COMMIT;
