-- Plans. Basic is invoicing. Pro adds Sales (CRM) and Accounting. Invoicing never depends on the plan.
CREATE TABLE public.company_plans (
  company_id uuid PRIMARY KEY REFERENCES public.companies(id) ON DELETE CASCADE,
  plan text NOT NULL DEFAULT 'basic' CHECK (plan IN ('basic', 'pro')),
  -- The last day paid for. On Pro, the company goes back to Basic the day after.
  renews_on date,
  trial_started_at timestamptz,
  trial_ends_at timestamptz,
  -- Empty until the software owner chooses a plan for the company.
  chosen_at timestamptz,
  updated_by uuid,
  updated_at timestamptz NOT NULL DEFAULT now(),
  CHECK (trial_ends_at IS NULL OR trial_started_at IS NOT NULL)
);

CREATE TABLE public.plan_prices (
  singleton boolean PRIMARY KEY DEFAULT true CHECK (singleton),
  basic_setup numeric(14, 2) NOT NULL CHECK (basic_setup >= 0),
  basic_year numeric(14, 2) NOT NULL CHECK (basic_year >= 0),
  pro_month numeric(14, 2) NOT NULL CHECK (pro_month >= 0),
  pro_year numeric(14, 2) NOT NULL CHECK (pro_year >= 0),
  shown_to_customers boolean NOT NULL DEFAULT false,
  updated_by uuid,
  updated_at timestamptz NOT NULL DEFAULT now()
);

CREATE TABLE public.plan_payments (
  -- Made by the browser once for each payment, so sending it twice records it once.
  id uuid PRIMARY KEY,
  company_id uuid NOT NULL REFERENCES public.companies(id) ON DELETE CASCADE,
  plan text NOT NULL CHECK (plan IN ('basic', 'pro')),
  amount numeric(14, 2) NOT NULL CHECK (amount > 0),
  paid_on date NOT NULL,
  covers_until date NOT NULL,
  note text CHECK (char_length(note) <= 500),
  recorded_by uuid NOT NULL,
  created_at timestamptz NOT NULL DEFAULT now(),
  CHECK (covers_until >= paid_on)
);
CREATE INDEX plan_payments_company_idx ON public.plan_payments (company_id, paid_on DESC);

-- Companies already here keep everything until a plan is chosen for them.
INSERT INTO public.company_plans (company_id, plan) SELECT id, 'pro' FROM public.companies;
-- Starting figures only. Customers do not see them until the software owner shows them.
INSERT INTO public.plan_prices (basic_setup, basic_year, pro_month, pro_year) VALUES (50000, 120000, 25000, 250000);

CREATE FUNCTION private.start_company_on_basic() RETURNS trigger LANGUAGE plpgsql SECURITY DEFINER SET search_path TO '' AS $$
BEGIN
  INSERT INTO public.company_plans (company_id, plan, chosen_at) VALUES (NEW.id, 'basic', now()) ON CONFLICT DO NOTHING;
  RETURN NEW;
END $$;
CREATE TRIGGER trg_start_company_on_basic AFTER INSERT ON public.companies FOR EACH ROW EXECUTE FUNCTION private.start_company_on_basic();

-- Dates are Nigerian days.
CREATE FUNCTION private.plan_today() RETURNS date LANGUAGE sql STABLE SET search_path TO '' AS $$ SELECT (now() AT TIME ZONE 'Africa/Lagos')::date $$;

-- The one place that decides whether a company has Sales and Accounting today.
CREATE FUNCTION private.company_has_pro(_company_id uuid) RETURNS boolean LANGUAGE sql STABLE SECURITY DEFINER SET search_path TO '' AS $$
  SELECT EXISTS (
    SELECT 1 FROM public.company_plans p WHERE p.company_id = _company_id
      AND ((p.plan = 'pro' AND (p.renews_on IS NULL OR p.renews_on >= private.plan_today())) OR p.trial_ends_at > now()))
$$;

-- Read once for each query, not once for each row.
CREATE FUNCTION private.my_pro_companies() RETURNS uuid[] LANGUAGE sql STABLE SECURITY DEFINER SET search_path TO '' AS $$
  SELECT COALESCE(array_agg(m.company_id), '{}'::uuid[]) FROM public.company_members m
  WHERE m.user_id = auth.uid() AND m.status = 'Active' AND private.company_has_pro(m.company_id)
$$;

CREATE FUNCTION private.assert_software_owner() RETURNS uuid LANGUAGE plpgsql STABLE SECURITY DEFINER SET search_path TO '' AS $$
DECLARE v_uid uuid := auth.uid();
BEGIN
  IF v_uid IS NULL OR NOT public.is_super_admin(v_uid) OR NOT private.current_authenticated_session_is_active(v_uid)
     OR (private.user_mfa_needs_aal2(v_uid) AND COALESCE(auth.jwt() ->> 'aal', '') <> 'aal2') THEN
    RAISE EXCEPTION 'Only the software owner can do this' USING ERRCODE = '42501';
  END IF;
  RETURN v_uid;
END $$;

CREATE FUNCTION private.audit_plan(_company_id uuid, _action text, _target text) RETURNS void LANGUAGE sql SECURITY DEFINER SET search_path TO '' AS $$
  INSERT INTO public.audit_logs (company_id, actor_id, actor_name, action, target, category)
  SELECT _company_id, auth.uid(), COALESCE((SELECT p.display_name FROM public.profiles p WHERE p.id = auth.uid()), 'Someone'), _action, _target, 'Settings'
$$;

-- What a company may use today. Every member can ask; only the dates and state come back.
CREATE FUNCTION public.company_plan_state(p_company_id uuid) RETURNS jsonb LANGUAGE plpgsql STABLE SECURITY DEFINER SET search_path TO '' AS $$
DECLARE v public.company_plans%ROWTYPE;
BEGIN
  IF auth.uid() IS NULL OR NOT public.is_company_member(auth.uid(), p_company_id) THEN
    RAISE EXCEPTION 'You do not belong to this company' USING ERRCODE = '42501';
  END IF;
  SELECT * INTO v FROM public.company_plans WHERE company_id = p_company_id;
  RETURN jsonb_build_object(
    'pro', private.company_has_pro(p_company_id),
    'plan', COALESCE(v.plan, 'basic'),
    'renews_on', v.renews_on,
    'trial_ends_at', v.trial_ends_at,
    'trial_used', v.trial_started_at IS NOT NULL);
END $$;

-- A company administrator can try Pro once.
CREATE FUNCTION public.company_start_pro_trial(p_company_id uuid) RETURNS void LANGUAGE plpgsql SECURITY DEFINER SET search_path TO '' AS $$
BEGIN
  IF auth.uid() IS NULL OR NOT public.is_company_member(auth.uid(), p_company_id) OR NOT public.has_role(auth.uid(), 'company_admin', p_company_id) THEN
    RAISE EXCEPTION 'Only a company administrator can start the trial' USING ERRCODE = '42501';
  END IF;
  PERFORM 1 FROM public.company_plans WHERE company_id = p_company_id FOR UPDATE;
  IF private.company_has_pro(p_company_id) THEN
    RAISE EXCEPTION 'This company already has Pro' USING ERRCODE = '22023';
  END IF;
  UPDATE public.company_plans SET trial_started_at = now(), trial_ends_at = now() + interval '14 days', updated_by = auth.uid(), updated_at = now()
  WHERE company_id = p_company_id AND trial_started_at IS NULL;
  IF NOT FOUND THEN
    RAISE EXCEPTION 'The free trial has already been used' USING ERRCODE = '22023';
  END IF;
  PERFORM private.audit_plan(p_company_id, 'Started a Pro trial', '14 days');
END $$;

-- 'trial' gives 14 days from today, even when a trial was used before.
CREATE FUNCTION public.owner_set_company_plan(p_company_id uuid, p_plan text, p_renews_on date DEFAULT NULL) RETURNS void LANGUAGE plpgsql SECURITY DEFINER SET search_path TO '' AS $$
DECLARE v_uid uuid := private.assert_software_owner();
BEGIN
  IF p_plan IS NULL OR p_plan NOT IN ('basic', 'pro', 'trial') THEN
    RAISE EXCEPTION 'Choose Basic, Pro or a trial' USING ERRCODE = '22023';
  END IF;
  IF p_plan = 'pro' AND p_renews_on < private.plan_today() THEN
    RAISE EXCEPTION 'Choose a date that has not passed' USING ERRCODE = '22023';
  END IF;
  UPDATE public.company_plans SET
    plan = CASE WHEN p_plan = 'pro' THEN 'pro' ELSE 'basic' END,
    renews_on = CASE WHEN p_plan = 'trial' AND plan = 'pro' THEN NULL WHEN p_plan = 'trial' THEN renews_on ELSE p_renews_on END,
    trial_started_at = CASE WHEN p_plan = 'trial' THEN now() ELSE trial_started_at END,
    trial_ends_at = CASE WHEN p_plan = 'trial' THEN now() + interval '14 days' END,
    chosen_at = now(), updated_by = v_uid, updated_at = now()
  WHERE company_id = p_company_id;
  IF NOT FOUND THEN RAISE EXCEPTION 'This company was not found' USING ERRCODE = 'P0002'; END IF;
  PERFORM private.audit_plan(p_company_id, 'Changed the plan', CASE p_plan WHEN 'pro' THEN 'Pro' WHEN 'trial' THEN 'Pro trial, 14 days' ELSE 'Basic' END);
END $$;

CREATE FUNCTION public.owner_record_plan_payment(p_id uuid, p_company_id uuid, p_plan text, p_amount numeric, p_paid_on date, p_covers_until date, p_note text DEFAULT NULL)
RETURNS void LANGUAGE plpgsql SECURITY DEFINER SET search_path TO '' AS $$
DECLARE v_uid uuid := private.assert_software_owner();
BEGIN
  IF p_paid_on IS NULL OR p_paid_on > private.plan_today() THEN
    RAISE EXCEPTION 'The payment date cannot be in the future' USING ERRCODE = '22023';
  END IF;
  IF p_covers_until IS NULL OR p_covers_until < private.plan_today() THEN
    RAISE EXCEPTION 'Choose a date that has not passed' USING ERRCODE = '22023';
  END IF;
  INSERT INTO public.plan_payments (id, company_id, plan, amount, paid_on, covers_until, note, recorded_by)
  VALUES (p_id, p_company_id, p_plan, p_amount, p_paid_on, p_covers_until, NULLIF(btrim(p_note), ''), v_uid) ON CONFLICT (id) DO NOTHING;
  IF NOT FOUND THEN RETURN; END IF;
  PERFORM public.owner_set_company_plan(p_company_id, p_plan, p_covers_until);
END $$;

CREATE FUNCTION public.owner_save_plan_prices(p_basic_setup numeric, p_basic_year numeric, p_pro_month numeric, p_pro_year numeric, p_shown boolean)
RETURNS void LANGUAGE plpgsql SECURITY DEFINER SET search_path TO '' AS $$
DECLARE v_uid uuid := private.assert_software_owner();
BEGIN
  UPDATE public.plan_prices SET basic_setup = p_basic_setup, basic_year = p_basic_year, pro_month = p_pro_month, pro_year = p_pro_year,
    shown_to_customers = p_shown, updated_by = v_uid, updated_at = now() WHERE singleton;
END $$;

-- Plans, payments and prices are written only by the functions above.
ALTER TABLE public.company_plans ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.plan_prices ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.plan_payments ENABLE ROW LEVEL SECURITY;
REVOKE ALL ON public.company_plans, public.plan_prices, public.plan_payments FROM PUBLIC, anon, authenticated;
GRANT SELECT ON public.company_plans, public.plan_prices, public.plan_payments TO authenticated;
GRANT ALL ON public.company_plans, public.plan_prices, public.plan_payments TO service_role;
CREATE POLICY "Software owner sees plans" ON public.company_plans FOR SELECT TO authenticated USING (public.is_super_admin((SELECT auth.uid())));
CREATE POLICY "Software owner sees payments" ON public.plan_payments FOR SELECT TO authenticated USING (public.is_super_admin((SELECT auth.uid())));
CREATE POLICY "Prices are seen once shown" ON public.plan_prices FOR SELECT TO authenticated USING (shown_to_customers OR public.is_super_admin((SELECT auth.uid())));
DO $$
DECLARE t text;
BEGIN
  FOREACH t IN ARRAY ARRAY['company_plans', 'plan_prices', 'plan_payments'] LOOP
    EXECUTE format($p$CREATE POLICY tsflow_mfa_aal2_gate ON public.%I AS RESTRICTIVE FOR ALL TO authenticated
      USING (private.current_authenticated_session_is_active((SELECT auth.uid())) AND (NOT private.user_mfa_needs_aal2((SELECT auth.uid())) OR (SELECT auth.jwt() ->> 'aal') = 'aal2'))$p$, t);
  END LOOP;
END $$;

-- Sales: every CRM rule asks one of these four, so the plan is checked here.
CREATE OR REPLACE FUNCTION public.crm_is_company_admin(_company_id uuid)
 RETURNS boolean
 LANGUAGE sql
 STABLE SECURITY DEFINER
 SET search_path TO ''
AS $function$
  SELECT auth.uid() IS NOT NULL AND private.company_has_pro(_company_id) AND EXISTS (
    SELECT 1 FROM public.company_members AS membership
    JOIN public.user_roles AS assigned_role
      ON assigned_role.user_id = membership.user_id AND assigned_role.company_id = membership.company_id
    WHERE membership.user_id = auth.uid() AND membership.company_id = _company_id
      AND membership.status = 'Active' AND assigned_role.role = 'company_admin'::public.app_role
  )
$function$;

CREATE OR REPLACE FUNCTION public.crm_is_finance_officer(_company_id uuid)
 RETURNS boolean
 LANGUAGE sql
 STABLE SECURITY DEFINER
 SET search_path TO ''
AS $function$
  SELECT auth.uid() IS NOT NULL AND private.company_has_pro(_company_id) AND EXISTS (
    SELECT 1 FROM public.company_members AS membership
    JOIN public.user_roles AS assigned_role
      ON assigned_role.user_id = membership.user_id AND assigned_role.company_id = membership.company_id
    WHERE membership.user_id = auth.uid() AND membership.company_id = _company_id
      AND membership.status = 'Active' AND assigned_role.role = 'finance_officer'::public.app_role
  )
$function$;

CREATE OR REPLACE FUNCTION public.crm_is_staff_user(_company_id uuid)
 RETURNS boolean
 LANGUAGE sql
 STABLE SECURITY DEFINER
 SET search_path TO ''
AS $function$
  SELECT auth.uid() IS NOT NULL AND private.company_has_pro(_company_id) AND EXISTS (
    SELECT 1 FROM public.company_members AS membership
    JOIN public.user_roles AS assigned_role
      ON assigned_role.user_id = membership.user_id AND assigned_role.company_id = membership.company_id
    WHERE membership.user_id = auth.uid() AND membership.company_id = _company_id
      AND membership.status = 'Active' AND assigned_role.role = 'staff_user'::public.app_role
  )
$function$;

CREATE OR REPLACE FUNCTION public.crm_has_permission(_company_id uuid, _permission text, _record_user_id uuid DEFAULT NULL::uuid)
 RETURNS boolean
 LANGUAGE sql
 STABLE SECURITY DEFINER
 SET search_path TO ''
AS $function$
 SELECT auth.uid() IS NOT NULL AND private.company_has_pro(_company_id) AND EXISTS (
   SELECT 1 FROM public.company_members m WHERE m.company_id=_company_id AND m.user_id=auth.uid() AND m.status='Active'
 ) AND (
   public.crm_is_company_admin(_company_id)
   OR EXISTS (
     SELECT 1 FROM public.company_members m JOIN public.user_roles r ON r.user_id=m.user_id AND r.company_id=m.company_id
     WHERE m.company_id=_company_id AND m.user_id=auth.uid() AND m.status='Active'
       AND r.role='finance_officer'::public.app_role AND _permission IN ('crm.leads.read','crm.contacts.read','crm.activities.read','crm.deals.read')
   )
   OR EXISTS (
     SELECT 1 FROM public.crm_profile_assignments a JOIN public.crm_profile_permissions p
       ON p.profile=a.profile AND p.module_key=a.module_key AND p.permission_key=_permission AND p.scope=a.scope
     WHERE a.company_id=_company_id AND a.user_id=auth.uid() AND (
       a.scope='company' OR (_record_user_id IS NOT NULL AND _record_user_id=auth.uid()) OR
       (a.scope='team' AND _record_user_id IS NOT NULL AND EXISTS (
         SELECT 1 FROM public.crm_team_members mine JOIN public.crm_team_members theirs
           ON theirs.company_id=mine.company_id AND theirs.team_id=mine.team_id
         WHERE mine.company_id=_company_id AND mine.user_id=auth.uid() AND theirs.user_id=_record_user_id
       ))
     )
   )
 )
$function$;

-- Sales work that runs by itself, or from outside, waits while the company is on Basic. Nothing is cleaned up or lost.
CREATE OR REPLACE FUNCTION public.crm_get_public_webform(_form_id uuid)
 RETURNS jsonb
 LANGUAGE sql
 STABLE SECURITY DEFINER
 SET search_path TO ''
AS $function$
  SELECT jsonb_build_object('name', f.name, 'fields', f.fields, 'require_captcha', f.require_captcha)
  FROM public.crm_webforms f WHERE f.id = _form_id AND f.is_active AND private.company_has_pro(f.company_id);
$function$;

CREATE OR REPLACE FUNCTION public.crm_submit_webform(_form_id uuid, _values jsonb, _captcha_verified boolean, _client_key text)
 RETURNS jsonb
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO ''
AS $function$
DECLARE
  v_form public.crm_webforms%ROWTYPE;
  v_clean JSONB;
BEGIN
  SELECT * INTO v_form FROM public.crm_webforms WHERE id = _form_id AND is_active AND private.company_has_pro(company_id);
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
END $function$;

CREATE OR REPLACE FUNCTION public.crm_api_request(_token_hash text, _operation text, _resource text, _params jsonb DEFAULT '{}'::jsonb)
 RETURNS jsonb
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO ''
AS $function$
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
    AND private.company_has_pro(t.company_id)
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
END $function$;

CREATE OR REPLACE FUNCTION public.crm_claim_webhook_deliveries(_limit integer DEFAULT 20)
 RETURNS TABLE(id uuid, target_url text, signing_secret text, event_type text, payload jsonb, attempts integer)
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO ''
AS $function$
BEGIN
  RETURN QUERY
  WITH due AS (
    SELECT d.id FROM public.crm_webhook_deliveries d
    JOIN public.crm_webhooks w ON w.id = d.webhook_id
    WHERE w.is_active AND w.signing_secret_id IS NOT NULL AND private.company_has_pro(w.company_id)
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
END $function$;

CREATE OR REPLACE FUNCTION private.crm_apply_retention_policies()
 RETURNS integer
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO ''
AS $function$
DECLARE
  v_policy public.crm_retention_policies%ROWTYPE;
  v_cutoff TIMESTAMPTZ;
  v_count INTEGER;
  v_total INTEGER := 0;
BEGIN
  FOR v_policy IN SELECT * FROM public.crm_retention_policies WHERE auto_archive AND private.company_has_pro(company_id) LOOP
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
END $function$;

CREATE OR REPLACE FUNCTION private.crm_send_due_reminders()
 RETURNS integer
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO ''
AS $function$
DECLARE
  v_sent INTEGER;
BEGIN
  DELETE FROM private.crm_sent_reminders s WHERE s.remind_for < now() - interval '1 day';

  WITH due AS (
    SELECT 'activity'::TEXT AS record_kind, a.id AS record_id, a.due_at AS remind_for, a.company_id,
      COALESCE(a.assigned_user_id, a.created_by) AS recipient, a.subject AS title, a.activity_type AS label,
      CASE WHEN a.deal_id IS NOT NULL THEN '/app/crm/deals/' || a.deal_id
           WHEN a.lead_id IS NOT NULL THEN '/app/crm/leads/' || a.lead_id
           WHEN a.contact_id IS NOT NULL THEN '/app/crm/contacts/' || a.contact_id
           ELSE '/app/crm/accounts/' || a.customer_id END AS route
    FROM public.crm_activities a
    WHERE a.completed_at IS NULL AND a.remind_before_minutes IS NOT NULL
      AND a.due_at > now() - interval '1 hour' AND a.due_at <= now() + interval '1 day'
      AND private.company_has_pro(a.company_id)
      AND a.due_at - make_interval(mins => a.remind_before_minutes) <= now()
    UNION ALL
    SELECT 'lead', l.id, l.follow_up_at, l.company_id, l.assigned_user_id,
      'Follow up with ' || COALESCE(NULLIF(btrim(l.business_name), ''), l.full_name), 'Lead', '/app/crm/leads/' || l.id
    FROM public.crm_leads l
    WHERE l.follow_up_at > now() - interval '1 hour' AND l.follow_up_at <= now()
      AND l.status NOT IN ('Converted', 'Unqualified') AND private.company_has_pro(l.company_id)
  ), claimed AS (
    INSERT INTO private.crm_sent_reminders AS s (record_kind, record_id, remind_for)
    SELECT d.record_kind, d.record_id, d.remind_for FROM due d
    WHERE EXISTS (SELECT 1 FROM public.company_members m
      WHERE m.company_id = d.company_id AND m.user_id = d.recipient AND m.status = 'Active')
    ON CONFLICT (record_kind, record_id) DO UPDATE SET remind_for = EXCLUDED.remind_for
      WHERE s.remind_for IS DISTINCT FROM EXCLUDED.remind_for
    RETURNING s.record_kind, s.record_id
  ), sent AS (
    INSERT INTO public.crm_in_app_notifications (company_id, recipient_user_id, title, body, route, category)
    SELECT d.company_id, d.recipient, d.title,
      d.label || ' · ' || CASE
        WHEN t.minutes <= 0 THEN 'due now'
        WHEN t.minutes = 1 THEN 'due in 1 minute'
        WHEN t.minutes < 60 THEN 'due in ' || t.minutes || ' minutes'
        WHEN t.minutes < 90 THEN 'due in 1 hour'
        WHEN t.minutes < 1410 THEN 'due in ' || round(t.minutes / 60.0) || ' hours'
        ELSE 'due in 1 day' END,
      d.route, 'reminder'
    FROM due d
    JOIN claimed c USING (record_kind, record_id)
    -- Rounded up, so a "15 minutes before" reminder sent a few seconds late still says 15.
    CROSS JOIN LATERAL (SELECT ceil(extract(epoch FROM d.remind_for - now()) / 60)::INTEGER AS minutes) t
    RETURNING 1
  )
  SELECT count(*) INTO v_sent FROM sent;
  RETURN v_sent;
END $function$;

-- Accounting. Invoices signed while on Basic are collected when Pro returns.
CREATE OR REPLACE FUNCTION private.accounting_assert_access(p_company_id uuid, p_admin_only boolean DEFAULT false)
 RETURNS uuid
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO 'pg_catalog', 'public'
AS $function$
declare v_uid uuid := auth.uid();
begin
  if v_uid is null then raise exception 'Authentication required' using errcode='42501'; end if;
  if not public.is_company_member(v_uid,p_company_id) then
    raise exception 'Active company membership required' using errcode='42501';
  end if;
  if not private.company_has_pro(p_company_id) then
    raise exception 'Accounting is part of Pro' using errcode='42501';
  end if;
  if p_admin_only then
    if not public.has_role(v_uid,'company_admin'::public.app_role,p_company_id)
       and not public.has_role(v_uid,'super_admin'::public.app_role,null) then
      raise exception 'Company administrator permission required' using errcode='42501';
    end if;
  elsif not public.has_role(v_uid,'company_admin'::public.app_role,p_company_id)
       and not public.has_role(v_uid,'finance_officer'::public.app_role,p_company_id)
       and not public.has_role(v_uid,'super_admin'::public.app_role,null) then
    raise exception 'Accounting permission required' using errcode='42501';
  end if;
  return v_uid;
end;
$function$;

CREATE OR REPLACE FUNCTION private.accounting_process_all_pending_invoices(p_limit_per_company integer DEFAULT 25)
 RETURNS integer
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO ''
AS $function$
DECLARE
  v_company uuid;
  v_count integer;
  v_done integer := 0;
BEGIN
  IF current_user <> 'postgres' THEN RAISE EXCEPTION 'Internal scheduler execution only'; END IF;
  IF p_limit_per_company < 1 OR p_limit_per_company > 100 THEN RAISE EXCEPTION 'Batch size must be between 1 and 100'; END IF;
  PERFORM pg_catalog.set_config('request.jwt.claims', '{"role":"service_role"}', true);
  FOR v_company IN SELECT s.company_id FROM public.accounting_settings s WHERE s.accounting_enabled AND private.company_has_pro(s.company_id) ORDER BY s.company_id LOOP
    BEGIN
      PERFORM private.accounting_collect(v_company);
      SELECT count(*) INTO v_count FROM public.accounting_process_pending_invoice_postings(v_company, p_limit_per_company) r WHERE r.status = 'posted';
      v_done := v_done + v_count + private.accounting_process_pending_payments(v_company, p_limit_per_company);
    EXCEPTION WHEN OTHERS THEN
      RAISE WARNING 'Accounting was skipped for company %: %', v_company, SQLERRM;
    END;
  END LOOP;
  RETURN v_done;
END;
$function$;

DO $$
DECLARE t text;
BEGIN
  FOR t IN SELECT c.relname FROM pg_class c JOIN pg_namespace n ON n.oid = c.relnamespace
    JOIN pg_attribute a ON a.attrelid = c.oid AND a.attname = 'company_id' AND NOT a.attisdropped
    WHERE n.nspname = 'public' AND c.relkind = 'r' AND c.relname LIKE 'accounting\_%' LOOP
    EXECUTE format('CREATE POLICY accounting_needs_pro ON public.%I AS RESTRICTIVE FOR SELECT TO authenticated USING (company_id = ANY ((SELECT private.my_pro_companies())::uuid[]))', t);
  END LOOP;
END $$;

REVOKE ALL ON FUNCTION private.start_company_on_basic(), private.plan_today(), private.company_has_pro(uuid), private.my_pro_companies(),
  private.assert_software_owner(), private.audit_plan(uuid, text, text) FROM PUBLIC, anon, authenticated, service_role;
GRANT EXECUTE ON FUNCTION private.my_pro_companies() TO authenticated;
REVOKE ALL ON FUNCTION public.company_plan_state(uuid), public.company_start_pro_trial(uuid), public.owner_set_company_plan(uuid, text, date),
  public.owner_record_plan_payment(uuid, uuid, text, numeric, date, date, text), public.owner_save_plan_prices(numeric, numeric, numeric, numeric, boolean) FROM PUBLIC, anon;
GRANT EXECUTE ON FUNCTION public.company_plan_state(uuid), public.company_start_pro_trial(uuid), public.owner_set_company_plan(uuid, text, date),
  public.owner_record_plan_payment(uuid, uuid, text, numeric, date, date, text), public.owner_save_plan_prices(numeric, numeric, numeric, numeric, boolean) TO authenticated;

-- Someone removed from a company loses their sales access too. The Team page clears it on Pro; on Basic nobody can
-- reach it, and without this it would come back with the person if they were invited again after moving to Pro.
CREATE FUNCTION private.clear_sales_access_of_removed_member() RETURNS trigger LANGUAGE plpgsql SECURITY DEFINER SET search_path = '' AS $$
BEGIN
  DELETE FROM public.crm_profile_assignments a WHERE a.company_id = NEW.company_id AND a.user_id = NEW.user_id;
  DELETE FROM public.crm_team_members t WHERE t.company_id = NEW.company_id AND t.user_id = NEW.user_id;
  RETURN NULL;
END $$;
CREATE TRIGGER trg_clear_sales_access_of_removed_member AFTER UPDATE OF status ON public.company_members
  FOR EACH ROW WHEN (NEW.status = 'Disabled' AND OLD.status IS DISTINCT FROM NEW.status) EXECUTE FUNCTION private.clear_sales_access_of_removed_member();
REVOKE ALL ON FUNCTION private.clear_sales_access_of_removed_member() FROM PUBLIC, anon, authenticated, service_role;
