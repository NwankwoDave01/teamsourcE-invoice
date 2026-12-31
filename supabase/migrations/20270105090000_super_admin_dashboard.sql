-- The super admin dashboard, on its own web address. Super admins are a separate list, not a company role:
-- being on it opens the owner_* functions below and nothing else, so no company's records can be read with it.
CREATE TABLE public.software_owners (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  email text NOT NULL UNIQUE CHECK (email = lower(btrim(email)) AND char_length(email) <= 320 AND email ~ '^[^\s@]+@[^\s@]+\.[^\s@]+$'),
  name text CHECK (char_length(name) BETWEEN 1 AND 120),
  -- Filled in when the person first opens the dashboard with their phone code.
  user_id uuid UNIQUE REFERENCES auth.users(id) ON DELETE CASCADE,
  joined_at timestamptz,
  last_seen_at timestamptz,
  added_by uuid,
  added_at timestamptz NOT NULL DEFAULT now(),
  CHECK ((user_id IS NULL) = (joined_at IS NULL))
);

CREATE TABLE public.owner_changes (
  id bigint GENERATED ALWAYS AS IDENTITY PRIMARY KEY,
  at timestamptz NOT NULL DEFAULT now(),
  actor_id uuid,
  actor_name text NOT NULL,
  company_id uuid REFERENCES public.companies(id) ON DELETE SET NULL,
  kind text NOT NULL CHECK (kind IN ('plan', 'trial', 'payment', 'price', 'admin', 'phone')),
  what text NOT NULL
);
CREATE INDEX owner_changes_company_idx ON public.owner_changes (company_id, id DESC);

ALTER TABLE public.software_owners ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.owner_changes ENABLE ROW LEVEL SECURITY;
REVOKE ALL ON public.software_owners, public.owner_changes FROM PUBLIC, anon, authenticated, service_role;
-- The two-person "lost phone" reset checks who is a super admin.
GRANT SELECT ON public.software_owners TO service_role;

-- Always asks for the phone code, whatever the company setting is.
CREATE OR REPLACE FUNCTION private.assert_software_owner() RETURNS uuid LANGUAGE plpgsql STABLE SECURITY DEFINER SET search_path TO '' AS $$
DECLARE v_uid uuid := auth.uid();
BEGIN
  IF v_uid IS NULL OR NOT EXISTS (SELECT 1 FROM public.software_owners o WHERE o.user_id = v_uid)
     OR NOT private.current_authenticated_session_is_active(v_uid) OR COALESCE(auth.jwt() ->> 'aal', '') <> 'aal2' THEN
    RAISE EXCEPTION 'Only the software owner can do this' USING ERRCODE = '42501';
  END IF;
  RETURN v_uid;
END $$;

CREATE FUNCTION private.owner_note(_kind text, _company_id uuid, _what text) RETURNS void LANGUAGE sql SECURITY DEFINER SET search_path TO '' AS $$
  INSERT INTO public.owner_changes (actor_id, actor_name, company_id, kind, what)
  SELECT auth.uid(), COALESCE((SELECT o.name FROM public.software_owners o WHERE o.user_id = auth.uid()),
    (SELECT NULLIF(btrim(p.display_name), '') FROM public.profiles p WHERE p.id = auth.uid()), 'Someone'), _company_id, _kind, _what
$$;

-- The company keeps its own record as before; a trial a company starts itself is also listed for the super admins.
CREATE OR REPLACE FUNCTION private.audit_plan(_company_id uuid, _action text, _target text) RETURNS void LANGUAGE sql SECURITY DEFINER SET search_path TO '' AS $$
  INSERT INTO public.audit_logs (company_id, actor_id, actor_name, action, target, category)
  SELECT _company_id, auth.uid(), COALESCE((SELECT p.display_name FROM public.profiles p WHERE p.id = auth.uid()), 'Someone'), _action, _target, 'Settings';
  SELECT private.owner_note('trial', c.id, c.name || ' started the 14-day Pro trial') FROM public.companies c WHERE c.id = _company_id AND _action = 'Started a Pro trial';
$$;

CREATE FUNCTION private.plan_name(_company_id uuid) RETURNS text LANGUAGE sql STABLE SECURITY DEFINER SET search_path TO '' AS $$
  SELECT CASE WHEN p.plan = 'pro' AND (p.renews_on IS NULL OR p.renews_on >= private.plan_today()) THEN 'Pro'
    WHEN p.trial_ends_at > now() THEN 'the Pro trial' ELSE 'Basic' END
  FROM public.company_plans p WHERE p.company_id = _company_id
$$;

CREATE FUNCTION private.apply_company_plan(p_uid uuid, p_company_id uuid, p_plan text, p_renews_on date, p_paid boolean) RETURNS void LANGUAGE plpgsql SECURITY DEFINER SET search_path TO '' AS $$
DECLARE v_name text; v_before text; v_after text;
BEGIN
  IF p_plan IS NULL OR p_plan NOT IN ('basic', 'pro', 'trial') THEN
    RAISE EXCEPTION 'Choose Basic, Pro or a trial' USING ERRCODE = '22023';
  END IF;
  IF p_plan = 'pro' AND p_renews_on < private.plan_today() THEN
    RAISE EXCEPTION 'Choose a date that has not passed' USING ERRCODE = '22023';
  END IF;
  SELECT c.name INTO v_name FROM public.companies c JOIN public.company_plans p ON p.company_id = c.id WHERE c.id = p_company_id FOR UPDATE OF p;
  IF NOT FOUND THEN RAISE EXCEPTION 'This company was not found' USING ERRCODE = 'P0002'; END IF;
  v_before := private.plan_name(p_company_id);
  UPDATE public.company_plans SET
    plan = CASE WHEN p_plan = 'pro' THEN 'pro' ELSE 'basic' END,
    renews_on = CASE WHEN p_plan = 'trial' AND plan = 'pro' THEN NULL WHEN p_plan = 'trial' THEN renews_on ELSE p_renews_on END,
    trial_started_at = CASE WHEN p_plan = 'trial' THEN now() ELSE trial_started_at END,
    trial_ends_at = CASE WHEN p_plan = 'trial' THEN now() + interval '14 days' END,
    chosen_at = now(), updated_by = p_uid, updated_at = now()
  WHERE company_id = p_company_id;
  PERFORM private.audit_plan(p_company_id, 'Changed the plan', CASE p_plan WHEN 'pro' THEN 'Pro' WHEN 'trial' THEN 'Pro trial, 14 days' ELSE 'Basic' END);
  v_after := (SELECT private.plan_name(p_company_id));
  IF v_before <> v_after THEN
    PERFORM private.owner_note('plan', p_company_id, format('Moved %s from %s to %s', v_name, v_before, v_after));
  ELSIF NOT p_paid THEN
    PERFORM private.owner_note('plan', p_company_id, format(CASE WHEN p_plan = 'trial' THEN 'Gave %s 14 more days of the Pro trial' ELSE 'Changed when %s is paid until' END, v_name));
  END IF;
END $$;

-- 'trial' gives 14 days from today, even when a trial was used before.
CREATE OR REPLACE FUNCTION public.owner_set_company_plan(p_company_id uuid, p_plan text, p_renews_on date DEFAULT NULL) RETURNS void LANGUAGE plpgsql SECURITY DEFINER SET search_path TO '' AS $$
BEGIN
  PERFORM private.apply_company_plan(private.assert_software_owner(), p_company_id, p_plan, p_renews_on, false);
END $$;

CREATE FUNCTION private.naira(_amount numeric) RETURNS text LANGUAGE sql IMMUTABLE SET search_path TO '' AS $$
  SELECT '₦' || replace(to_char(_amount, 'FM999,999,999,999,990.00'), '.00', '')
$$;

-- What a payment was for, so the list can say “Pro, one year”.
ALTER TABLE public.plan_payments ADD COLUMN term text CHECK (term IN ('month', 'year', 'first'));
DROP FUNCTION public.owner_record_plan_payment(uuid, uuid, text, numeric, date, date, text);
CREATE FUNCTION public.owner_record_plan_payment(p_id uuid, p_company_id uuid, p_plan text, p_amount numeric, p_paid_on date, p_covers_until date, p_note text DEFAULT NULL, p_term text DEFAULT NULL)
RETURNS void LANGUAGE plpgsql SECURITY DEFINER SET search_path TO '' AS $$
DECLARE v_uid uuid := private.assert_software_owner();
BEGIN
  IF p_paid_on IS NULL OR p_paid_on > private.plan_today() THEN
    RAISE EXCEPTION 'The payment date cannot be in the future' USING ERRCODE = '22023';
  END IF;
  IF p_covers_until IS NULL OR p_covers_until < private.plan_today() THEN
    RAISE EXCEPTION 'Choose a date that has not passed' USING ERRCODE = '22023';
  END IF;
  INSERT INTO public.plan_payments (id, company_id, plan, amount, paid_on, covers_until, note, term, recorded_by)
  VALUES (p_id, p_company_id, p_plan, p_amount, p_paid_on, p_covers_until, NULLIF(btrim(p_note), ''), p_term, v_uid) ON CONFLICT (id) DO NOTHING;
  IF NOT FOUND THEN RETURN; END IF;
  PERFORM private.apply_company_plan(v_uid, p_company_id, p_plan, p_covers_until, true);
  PERFORM private.owner_note('payment', p_company_id, format('Recorded %s from %s for %s', private.naira(p_amount), (SELECT c.name FROM public.companies c WHERE c.id = p_company_id), initcap(p_plan)));
END $$;

CREATE OR REPLACE FUNCTION public.owner_save_plan_prices(p_basic_setup numeric, p_basic_year numeric, p_pro_month numeric, p_pro_year numeric, p_shown boolean)
RETURNS void LANGUAGE plpgsql SECURITY DEFINER SET search_path TO '' AS $$
DECLARE v_uid uuid := private.assert_software_owner(); v public.plan_prices%ROWTYPE; v_what text;
BEGIN
  SELECT * INTO v FROM public.plan_prices WHERE singleton FOR UPDATE;
  UPDATE public.plan_prices SET basic_setup = p_basic_setup, basic_year = p_basic_year, pro_month = p_pro_month, pro_year = p_pro_year,
    shown_to_customers = p_shown, updated_by = v_uid, updated_at = now() WHERE singleton;
  v_what := concat_ws(', ',
    CASE WHEN v.basic_setup <> p_basic_setup THEN format('Basic set-up from %s to %s', private.naira(v.basic_setup), private.naira(p_basic_setup)) END,
    CASE WHEN v.basic_year <> p_basic_year THEN format('Basic a year from %s to %s', private.naira(v.basic_year), private.naira(p_basic_year)) END,
    CASE WHEN v.pro_month <> p_pro_month THEN format('Pro a month from %s to %s', private.naira(v.pro_month), private.naira(p_pro_month)) END,
    CASE WHEN v.pro_year <> p_pro_year THEN format('Pro a year from %s to %s', private.naira(v.pro_year), private.naira(p_pro_year)) END);
  IF v_what <> '' THEN PERFORM private.owner_note('price', NULL, 'Changed ' || v_what); END IF;
  IF v.shown_to_customers <> p_shown THEN
    PERFORM private.owner_note('price', NULL, CASE WHEN p_shown THEN 'Showed the prices to customers' ELSE 'Hid the prices from customers' END);
  END IF;
END $$;

-- Asked first by the dashboard. The person joins the list when they arrive with their phone code and a confirmed email.
CREATE FUNCTION public.owner_me() RETURNS jsonb LANGUAGE plpgsql SECURITY DEFINER SET search_path TO '' AS $$
DECLARE v_uid uuid := auth.uid(); v public.software_owners%ROWTYPE;
BEGIN
  IF v_uid IS NULL OR NOT private.current_authenticated_session_is_active(v_uid) THEN
    RAISE EXCEPTION 'Sign in again' USING ERRCODE = '42501';
  END IF;
  SELECT o.* INTO v FROM public.software_owners o
  WHERE o.user_id = v_uid OR (o.user_id IS NULL AND o.email = (SELECT lower(u.email) FROM auth.users u WHERE u.id = v_uid AND u.email_confirmed_at IS NOT NULL))
  ORDER BY o.user_id NULLS LAST LIMIT 1;
  IF NOT FOUND THEN RETURN jsonb_build_object('owner', false); END IF;
  IF COALESCE(auth.jwt() ->> 'aal', '') <> 'aal2' THEN RETURN jsonb_build_object('owner', true, 'needs_code', true); END IF;
  UPDATE public.software_owners SET user_id = v_uid, joined_at = COALESCE(joined_at, now()), last_seen_at = now(),
    name = COALESCE(name, (SELECT NULLIF(left(btrim(p.display_name), 120), '') FROM public.profiles p WHERE p.id = v_uid)) WHERE id = v.id RETURNING * INTO v;
  RETURN jsonb_build_object('owner', true, 'needs_code', false, 'id', v.id, 'name', COALESCE(v.name, v.email), 'email', v.email);
END $$;

-- Counts only. Nothing inside an invoice, customer or account is ever returned.
CREATE FUNCTION public.owner_companies() RETURNS jsonb LANGUAGE plpgsql STABLE SECURITY DEFINER SET search_path TO '' AS $$
BEGIN
  PERFORM private.assert_software_owner();
  RETURN COALESCE((SELECT jsonb_agg(jsonb_build_object('id', c.id, 'name', c.name, 'tin', c.tin, 'status', c.status, 'created_at', c.created_at,
      'people', COALESCE(m.n, 0), 'invoices', COALESCE(i.n, 0), 'signed', COALESCE(i.signed, 0),
      'plan', p.plan, 'renews_on', p.renews_on, 'trial_started_at', p.trial_started_at, 'trial_ends_at', p.trial_ends_at, 'chosen_at', p.chosen_at) ORDER BY lower(c.name))
    FROM public.companies c JOIN public.company_plans p ON p.company_id = c.id
    LEFT JOIN (SELECT company_id, count(*) n FROM public.company_members WHERE status = 'Active' GROUP BY 1) m ON m.company_id = c.id
    LEFT JOIN (SELECT company_id, count(*) n, count(*) FILTER (WHERE nrs_signed_at IS NOT NULL AND irn IS NOT NULL) signed FROM public.invoices GROUP BY 1) i ON i.company_id = c.id), '[]'::jsonb);
END $$;

CREATE FUNCTION public.owner_company(p_company_id uuid) RETURNS jsonb LANGUAGE plpgsql STABLE SECURITY DEFINER SET search_path TO '' AS $$
BEGIN
  PERFORM private.assert_software_owner();
  RETURN jsonb_build_object(
    'people', COALESCE((SELECT jsonb_agg(jsonb_build_object('id', m.user_id, 'name', COALESCE(NULLIF(btrim(p.display_name), ''), u.email, 'Someone'), 'role', r.role,
        'phone_code', EXISTS (SELECT 1 FROM auth.mfa_factors f WHERE f.user_id = m.user_id AND f.factor_type = 'totp' AND f.status = 'verified'))
        ORDER BY CASE r.role WHEN 'company_admin' THEN 0 WHEN 'finance_officer' THEN 1 ELSE 2 END, lower(p.display_name))
      FROM public.company_members m LEFT JOIN public.profiles p ON p.id = m.user_id LEFT JOIN auth.users u ON u.id = m.user_id
      LEFT JOIN LATERAL (SELECT x.role::text AS role FROM public.user_roles x WHERE x.user_id = m.user_id AND x.company_id = m.company_id
        ORDER BY CASE x.role::text WHEN 'company_admin' THEN 0 WHEN 'finance_officer' THEN 1 ELSE 2 END LIMIT 1) r ON true
      WHERE m.company_id = p_company_id AND m.status = 'Active'), '[]'::jsonb),
    'payments', COALESCE((SELECT jsonb_agg(jsonb_build_object('id', y.id, 'plan', y.plan, 'amount', y.amount, 'paid_on', y.paid_on, 'covers_until', y.covers_until, 'note', y.note, 'term', y.term)
      ORDER BY y.paid_on DESC, y.created_at DESC) FROM public.plan_payments y WHERE y.company_id = p_company_id), '[]'::jsonb),
    'changes', COALESCE((SELECT jsonb_agg(jsonb_build_object('id', h.id, 'at', h.at, 'by', h.actor_name, 'kind', h.kind, 'what', h.what) ORDER BY h.id DESC)
      FROM (SELECT * FROM public.owner_changes WHERE company_id = p_company_id AND kind <> 'payment' ORDER BY id DESC LIMIT 20) h), '[]'::jsonb));
END $$;

-- Money recorded for this year, by the day it was paid.
CREATE FUNCTION public.owner_money() RETURNS jsonb LANGUAGE plpgsql STABLE SECURITY DEFINER SET search_path TO '' AS $$
DECLARE v_year integer := extract(year FROM private.plan_today());
BEGIN
  PERFORM private.assert_software_owner();
  RETURN jsonb_build_object('year', v_year,
    'months', (SELECT jsonb_agg(jsonb_build_object('basic', COALESCE(s.basic, 0), 'pro', COALESCE(s.pro, 0)) ORDER BY n)
      FROM generate_series(1, 12) n LEFT JOIN (SELECT extract(month FROM paid_on) AS month, sum(amount) FILTER (WHERE plan = 'basic') basic, sum(amount) FILTER (WHERE plan = 'pro') pro
        FROM public.plan_payments WHERE extract(year FROM paid_on) = v_year GROUP BY 1) s ON s.month = n),
    'latest', COALESCE((SELECT jsonb_agg(jsonb_build_object('id', l.id, 'company_id', l.company_id, 'company', l.name, 'plan', l.plan, 'amount', l.amount, 'paid_on', l.paid_on, 'covers_until', l.covers_until, 'term', l.term) ORDER BY l.paid_on DESC, l.created_at DESC)
      FROM (SELECT y.*, c.name FROM public.plan_payments y JOIN public.companies c ON c.id = y.company_id ORDER BY y.paid_on DESC, y.created_at DESC LIMIT 4) l), '[]'::jsonb));
END $$;

CREATE FUNCTION public.owner_prices() RETURNS jsonb LANGUAGE plpgsql STABLE SECURITY DEFINER SET search_path TO '' AS $$
BEGIN
  PERFORM private.assert_software_owner();
  RETURN (SELECT jsonb_build_object('basic_setup', basic_setup, 'basic_year', basic_year, 'pro_month', pro_month, 'pro_year', pro_year, 'shown_to_customers', shown_to_customers) FROM public.plan_prices WHERE singleton);
END $$;

CREATE FUNCTION public.owner_admins() RETURNS jsonb LANGUAGE plpgsql STABLE SECURITY DEFINER SET search_path TO '' AS $$
DECLARE v_uid uuid := private.assert_software_owner();
BEGIN
  RETURN jsonb_build_object(
    'admins', (SELECT jsonb_agg(jsonb_build_object('id', o.id, 'user_id', o.user_id, 'name', COALESCE(o.name, o.email), 'email', o.email, 'you', o.user_id IS NOT DISTINCT FROM v_uid, 'joined', o.joined_at IS NOT NULL,
        'last_seen_at', o.last_seen_at, 'has_account', o.joined_at IS NOT NULL OR EXISTS (SELECT 1 FROM auth.users u WHERE lower(u.email) = o.email AND u.email_confirmed_at IS NOT NULL)) ORDER BY o.added_at, o.email)
      FROM public.software_owners o),
    'changes', COALESCE((SELECT jsonb_agg(jsonb_build_object('id', h.id, 'at', h.at, 'by', h.actor_name, 'kind', h.kind, 'what', h.what) ORDER BY h.id DESC)
      FROM (SELECT * FROM public.owner_changes ORDER BY id DESC LIMIT 50) h), '[]'::jsonb));
END $$;

CREATE FUNCTION public.owner_add_admin(p_email text, p_name text) RETURNS void LANGUAGE plpgsql SECURITY DEFINER SET search_path TO '' AS $$
DECLARE v_uid uuid := private.assert_software_owner(); v_email text := lower(btrim(p_email)); v_name text := NULLIF(btrim(p_name), '');
BEGIN
  IF v_email IS NULL OR char_length(v_email) > 320 OR v_email !~ '^[^\s@]+@[^\s@]+\.[^\s@]+$' THEN
    RAISE EXCEPTION 'Enter a full email address' USING ERRCODE = '22023';
  END IF;
  IF v_name IS NULL OR char_length(v_name) > 120 THEN RAISE EXCEPTION 'Enter their name' USING ERRCODE = '22023'; END IF;
  INSERT INTO public.software_owners (email, name, added_by) VALUES (v_email, v_name, v_uid) ON CONFLICT (email) DO NOTHING;
  IF NOT FOUND THEN RAISE EXCEPTION 'This email is already on the list' USING ERRCODE = '22023'; END IF;
  PERFORM private.owner_note('admin', NULL, format('Added %s (%s) as a super admin', v_name, v_email));
END $$;

CREATE FUNCTION public.owner_remove_admin(p_id uuid) RETURNS void LANGUAGE plpgsql SECURITY DEFINER SET search_path TO '' AS $$
DECLARE v public.software_owners%ROWTYPE;
BEGIN
  PERFORM private.assert_software_owner();
  -- Everyone on the list is held, so two people removing each other can never leave nobody.
  PERFORM 1 FROM public.software_owners ORDER BY id FOR UPDATE;
  PERFORM private.assert_software_owner();
  SELECT * INTO v FROM public.software_owners WHERE id = p_id;
  IF NOT FOUND THEN RETURN; END IF;
  IF v.joined_at IS NOT NULL AND NOT EXISTS (SELECT 1 FROM public.software_owners o WHERE o.id <> p_id AND o.joined_at IS NOT NULL) THEN
    RAISE EXCEPTION 'The last super admin cannot be removed' USING ERRCODE = '22023';
  END IF;
  PERFORM private.owner_note('admin', NULL, format('Removed %s (%s) as a super admin', COALESCE(v.name, v.email), v.email));
  DELETE FROM public.software_owners WHERE id = p_id;
END $$;

-- A lost phone: one super admin asks, another agrees. The reset itself is done by the server; this only shows and records it.
CREATE FUNCTION public.owner_phone_requests() RETURNS jsonb LANGUAGE plpgsql STABLE SECURITY DEFINER SET search_path TO '' AS $$
DECLARE v_uid uuid := private.assert_software_owner();
BEGIN
  RETURN COALESCE((SELECT jsonb_agg(jsonb_build_object('id', q.id, 'user_id', q.target_user_id, 'person', COALESCE(NULLIF(btrim(p.display_name), ''), u.email, 'Someone'),
      'asked_by', COALESCE(o.name, o.email, 'Someone'), 'mine', q.requested_by = v_uid, 'about_me', q.target_user_id = v_uid, 'reason', q.reason, 'expires_at', q.expires_at) ORDER BY q.created_at)
    FROM public.mfa_recovery_requests q LEFT JOIN auth.users u ON u.id = q.target_user_id LEFT JOIN public.profiles p ON p.id = q.target_user_id
    LEFT JOIN public.software_owners o ON o.user_id = q.requested_by WHERE q.status = 'pending' AND q.expires_at > now()), '[]'::jsonb);
END $$;

CREATE FUNCTION private.note_phone_reset() RETURNS trigger LANGUAGE plpgsql SECURITY DEFINER SET search_path TO '' AS $$
DECLARE v_actor uuid := CASE WHEN NEW.status = 'completed' THEN NEW.approved_by ELSE NEW.requested_by END;
BEGIN
  INSERT INTO public.owner_changes (actor_id, actor_name, kind, what)
  SELECT v_actor, COALESCE((SELECT COALESCE(o.name, o.email) FROM public.software_owners o WHERE o.user_id = v_actor), 'Someone'), 'phone',
    format(CASE WHEN NEW.status = 'completed' THEN 'Agreed to reset the lost phone of %s' ELSE 'Asked to reset the lost phone of %s' END,
      COALESCE((SELECT NULLIF(btrim(p.display_name), '') FROM public.profiles p WHERE p.id = NEW.target_user_id), 'someone'));
  RETURN NULL;
END $$;
CREATE TRIGGER trg_note_phone_request AFTER INSERT ON public.mfa_recovery_requests FOR EACH ROW WHEN (NEW.status = 'pending') EXECUTE FUNCTION private.note_phone_reset();
CREATE TRIGGER trg_note_phone_reset AFTER UPDATE OF status ON public.mfa_recovery_requests FOR EACH ROW WHEN (NEW.status = 'completed' AND OLD.status <> 'completed') EXECUTE FUNCTION private.note_phone_reset();

-- The dashboard reads through the functions above, so the browser needs no way into these tables.
DROP POLICY "Software owner sees plans" ON public.company_plans;
DROP POLICY "Software owner sees payments" ON public.plan_payments;
DROP POLICY "Prices are seen once shown" ON public.plan_prices;
CREATE POLICY "Prices are seen once shown" ON public.plan_prices FOR SELECT TO authenticated USING (shown_to_customers);
REVOKE SELECT ON public.company_plans, public.plan_payments FROM authenticated;

REVOKE ALL ON FUNCTION private.owner_note(text, uuid, text), private.plan_name(uuid), private.naira(numeric), private.apply_company_plan(uuid, uuid, text, date, boolean), private.note_phone_reset()
  FROM PUBLIC, anon, authenticated, service_role;
REVOKE ALL ON FUNCTION public.owner_me(), public.owner_companies(), public.owner_company(uuid), public.owner_money(), public.owner_prices(), public.owner_admins(),
  public.owner_add_admin(text, text), public.owner_remove_admin(uuid), public.owner_phone_requests(), public.owner_record_plan_payment(uuid, uuid, text, numeric, date, date, text, text) FROM PUBLIC, anon;
GRANT EXECUTE ON FUNCTION public.owner_me(), public.owner_companies(), public.owner_company(uuid), public.owner_money(), public.owner_prices(), public.owner_admins(),
  public.owner_add_admin(text, text), public.owner_remove_admin(uuid), public.owner_phone_requests(), public.owner_record_plan_payment(uuid, uuid, text, numeric, date, date, text, text) TO authenticated;
