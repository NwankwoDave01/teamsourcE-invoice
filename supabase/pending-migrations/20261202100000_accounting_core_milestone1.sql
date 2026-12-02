-- TS-Flow Accounting Core — Milestone 1 (REVIEW DRAFT, NOT APPLIED)
-- Introduces: accounting settings (base currency), chart of accounts, fiscal years,
-- accounting periods, journal entries/lines, append-only accounting audit events,
-- transactional RPCs for the journal lifecycle, and read RPCs for GL / Trial Balance.
--
-- Debit/credit convention: every line holds exactly one positive amount, either
-- debit or credit (NUMERIC(20,4)). Asset and expense accounts are debit-normal;
-- liability, equity and income accounts are credit-normal. Signed balance =
-- debit - credit; balances are displayed on the account's normal side.
--
-- Currency: journals are recorded in the company's base currency only. Foreign-
-- currency journals and revaluation are NOT supported in this milestone and are
-- rejected rather than silently converted.
--
-- Access: authenticated users only get SELECT (RLS: active company members).
-- All writes go through SECURITY DEFINER functions that re-check membership and
-- role server-side; immutability triggers guard posted records even for
-- privileged roles. Nothing is seeded; no historic invoice is posted.
--
-- Rollback (only before any accounting data exists):
--   DROP FUNCTION public.acct_* ...; DROP TABLE public.accounting_audit_events,
--   public.journal_lines, public.journal_entries, public.accounting_periods,
--   public.fiscal_years, public.accounts, public.accounting_settings;
--   DROP TYPE public.account_type, public.normal_balance, public.period_status,
--   public.journal_status;

CREATE TYPE public.account_type AS ENUM ('asset','liability','equity','income','expense');
CREATE TYPE public.normal_balance AS ENUM ('debit','credit');
CREATE TYPE public.period_status AS ENUM ('open','closed','locked');
CREATE TYPE public.journal_status AS ENUM ('draft','submitted','approved','posted','reversed');

-- ---------------------------------------------------------------- settings
CREATE TABLE public.accounting_settings (
  company_id UUID PRIMARY KEY REFERENCES public.companies(id) ON DELETE RESTRICT,
  base_currency CHAR(3) NOT NULL CHECK (base_currency ~ '^[A-Z]{3}$'),
  currency_precision SMALLINT NOT NULL DEFAULT 2 CHECK (currency_precision BETWEEN 0 AND 4),
  next_journal_number BIGINT NOT NULL DEFAULT 1 CHECK (next_journal_number > 0),
  created_by UUID,
  created_at TIMESTAMPTZ NOT NULL DEFAULT now(),
  updated_at TIMESTAMPTZ NOT NULL DEFAULT now()
);
GRANT SELECT ON public.accounting_settings TO authenticated;
GRANT ALL ON public.accounting_settings TO service_role;
ALTER TABLE public.accounting_settings ENABLE ROW LEVEL SECURITY;
CREATE POLICY "Members view accounting settings" ON public.accounting_settings
  FOR SELECT TO authenticated USING (public.is_company_member((select auth.uid()), company_id));

-- ---------------------------------------------------------------- accounts
CREATE TABLE public.accounts (
  id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  company_id UUID NOT NULL REFERENCES public.companies(id) ON DELETE RESTRICT,
  code TEXT NOT NULL CHECK (code ~ '^[A-Za-z0-9.\-]{1,20}$'),
  name TEXT NOT NULL CHECK (length(btrim(name)) BETWEEN 1 AND 120),
  account_type public.account_type NOT NULL,
  normal_balance public.normal_balance NOT NULL,
  parent_id UUID,
  description TEXT,
  is_active BOOLEAN NOT NULL DEFAULT true,
  is_system BOOLEAN NOT NULL DEFAULT false,
  created_by UUID,
  created_at TIMESTAMPTZ NOT NULL DEFAULT now(),
  updated_at TIMESTAMPTZ NOT NULL DEFAULT now(),
  UNIQUE (company_id, code),
  UNIQUE (company_id, id),
  CHECK (parent_id IS NULL OR parent_id <> id),
  CHECK (
    (account_type IN ('asset','expense') AND normal_balance = 'debit') OR
    (account_type IN ('liability','equity','income') AND normal_balance = 'credit')
  ),
  FOREIGN KEY (company_id, parent_id) REFERENCES public.accounts(company_id, id) ON DELETE RESTRICT
);
CREATE INDEX accounts_parent_idx ON public.accounts (company_id, parent_id);
GRANT SELECT ON public.accounts TO authenticated;
GRANT ALL ON public.accounts TO service_role;
ALTER TABLE public.accounts ENABLE ROW LEVEL SECURITY;
CREATE POLICY "Members view accounts" ON public.accounts
  FOR SELECT TO authenticated USING (public.is_company_member((select auth.uid()), company_id));

-- ---------------------------------------------------------------- periods
CREATE TABLE public.fiscal_years (
  id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  company_id UUID NOT NULL REFERENCES public.companies(id) ON DELETE RESTRICT,
  name TEXT NOT NULL CHECK (length(btrim(name)) BETWEEN 1 AND 60),
  start_date DATE NOT NULL,
  end_date DATE NOT NULL,
  created_by UUID,
  created_at TIMESTAMPTZ NOT NULL DEFAULT now(),
  UNIQUE (company_id, name),
  UNIQUE (company_id, id),
  CHECK (end_date >= start_date AND end_date < start_date + INTERVAL '2 years')
);
GRANT SELECT ON public.fiscal_years TO authenticated;
GRANT ALL ON public.fiscal_years TO service_role;
ALTER TABLE public.fiscal_years ENABLE ROW LEVEL SECURITY;
CREATE POLICY "Members view fiscal years" ON public.fiscal_years
  FOR SELECT TO authenticated USING (public.is_company_member((select auth.uid()), company_id));

CREATE TABLE public.accounting_periods (
  id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  company_id UUID NOT NULL,
  fiscal_year_id UUID NOT NULL,
  name TEXT NOT NULL CHECK (length(btrim(name)) BETWEEN 1 AND 60),
  start_date DATE NOT NULL,
  end_date DATE NOT NULL,
  status public.period_status NOT NULL DEFAULT 'open',
  status_changed_by UUID,
  status_changed_at TIMESTAMPTZ,
  created_at TIMESTAMPTZ NOT NULL DEFAULT now(),
  UNIQUE (company_id, id),
  CHECK (end_date >= start_date),
  FOREIGN KEY (company_id, fiscal_year_id) REFERENCES public.fiscal_years(company_id, id) ON DELETE RESTRICT
);
CREATE INDEX accounting_periods_company_dates_idx ON public.accounting_periods (company_id, start_date);
CREATE INDEX accounting_periods_year_idx ON public.accounting_periods (company_id, fiscal_year_id);
GRANT SELECT ON public.accounting_periods TO authenticated;
GRANT ALL ON public.accounting_periods TO service_role;
ALTER TABLE public.accounting_periods ENABLE ROW LEVEL SECURITY;
CREATE POLICY "Members view accounting periods" ON public.accounting_periods
  FOR SELECT TO authenticated USING (public.is_company_member((select auth.uid()), company_id));

-- ---------------------------------------------------------------- journals
CREATE TABLE public.journal_entries (
  id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  company_id UUID NOT NULL REFERENCES public.companies(id) ON DELETE RESTRICT,
  entry_number TEXT,
  entry_date DATE NOT NULL,
  reference TEXT CHECK (reference IS NULL OR length(reference) <= 60),
  description TEXT NOT NULL CHECK (length(btrim(description)) BETWEEN 1 AND 500),
  currency CHAR(3) NOT NULL CHECK (currency ~ '^[A-Z]{3}$'),
  status public.journal_status NOT NULL DEFAULT 'draft',
  is_opening_balance BOOLEAN NOT NULL DEFAULT false,
  period_id UUID,
  reversal_of_id UUID,
  reversed_by_id UUID,
  created_by UUID,
  submitted_by UUID, submitted_at TIMESTAMPTZ,
  approved_by UUID, approved_at TIMESTAMPTZ,
  posted_by UUID, posted_at TIMESTAMPTZ,
  created_at TIMESTAMPTZ NOT NULL DEFAULT now(),
  updated_at TIMESTAMPTZ NOT NULL DEFAULT now(),
  UNIQUE (company_id, id),
  UNIQUE (company_id, entry_number),
  UNIQUE (reversal_of_id),
  FOREIGN KEY (company_id, period_id) REFERENCES public.accounting_periods(company_id, id) ON DELETE RESTRICT,
  FOREIGN KEY (company_id, reversal_of_id) REFERENCES public.journal_entries(company_id, id) ON DELETE RESTRICT,
  FOREIGN KEY (company_id, reversed_by_id) REFERENCES public.journal_entries(company_id, id) ON DELETE RESTRICT,
  CHECK (status NOT IN ('posted','reversed') OR (entry_number IS NOT NULL AND period_id IS NOT NULL AND posted_at IS NOT NULL)),
  CHECK ((status = 'reversed') = (reversed_by_id IS NOT NULL))
);
CREATE INDEX journal_entries_company_date_idx ON public.journal_entries (company_id, entry_date DESC);
CREATE INDEX journal_entries_status_idx ON public.journal_entries (company_id, status);
GRANT SELECT ON public.journal_entries TO authenticated;
GRANT ALL ON public.journal_entries TO service_role;
ALTER TABLE public.journal_entries ENABLE ROW LEVEL SECURITY;
CREATE POLICY "Members view journal entries" ON public.journal_entries
  FOR SELECT TO authenticated USING (public.is_company_member((select auth.uid()), company_id));

CREATE TABLE public.journal_lines (
  id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  company_id UUID NOT NULL,
  journal_entry_id UUID NOT NULL,
  line_number INTEGER NOT NULL CHECK (line_number > 0),
  account_id UUID NOT NULL,
  description TEXT CHECK (description IS NULL OR length(description) <= 300),
  debit NUMERIC(20,4) NOT NULL DEFAULT 0 CHECK (debit >= 0),
  credit NUMERIC(20,4) NOT NULL DEFAULT 0 CHECK (credit >= 0),
  created_at TIMESTAMPTZ NOT NULL DEFAULT now(),
  UNIQUE (journal_entry_id, line_number),
  CHECK ((debit > 0 AND credit = 0) OR (credit > 0 AND debit = 0)),
  FOREIGN KEY (company_id, journal_entry_id) REFERENCES public.journal_entries(company_id, id) ON DELETE CASCADE,
  FOREIGN KEY (company_id, account_id) REFERENCES public.accounts(company_id, id) ON DELETE RESTRICT
);
CREATE INDEX journal_lines_account_idx ON public.journal_lines (company_id, account_id);
GRANT SELECT ON public.journal_lines TO authenticated;
GRANT ALL ON public.journal_lines TO service_role;
ALTER TABLE public.journal_lines ENABLE ROW LEVEL SECURITY;
CREATE POLICY "Members view journal lines" ON public.journal_lines
  FOR SELECT TO authenticated USING (public.is_company_member((select auth.uid()), company_id));

-- ---------------------------------------------------------------- audit (append-only)
CREATE TABLE public.accounting_audit_events (
  id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  company_id UUID NOT NULL REFERENCES public.companies(id) ON DELETE RESTRICT,
  entity_type TEXT NOT NULL,
  entity_id UUID NOT NULL,
  action TEXT NOT NULL,
  actor_id UUID,
  details JSONB NOT NULL DEFAULT '{}'::jsonb,
  created_at TIMESTAMPTZ NOT NULL DEFAULT now()
);
CREATE INDEX accounting_audit_events_entity_idx ON public.accounting_audit_events (company_id, entity_id, created_at DESC);
GRANT SELECT ON public.accounting_audit_events TO authenticated;
GRANT ALL ON public.accounting_audit_events TO service_role;
ALTER TABLE public.accounting_audit_events ENABLE ROW LEVEL SECURITY;
CREATE POLICY "Members view accounting audit events" ON public.accounting_audit_events
  FOR SELECT TO authenticated USING (public.is_company_member((select auth.uid()), company_id));

-- ---------------------------------------------------------------- guards
-- Internal flag set only inside the acct_* functions (transaction-local).
CREATE OR REPLACE FUNCTION public.acct_internal() RETURNS boolean
LANGUAGE sql STABLE SET search_path = public AS
$$ SELECT coalesce(current_setting('tsflow.acct_internal', true), '') = 'on' $$;

CREATE OR REPLACE FUNCTION public.acct_block_audit_change() RETURNS trigger
LANGUAGE plpgsql SET search_path = public AS $$
BEGIN RAISE EXCEPTION 'Accounting audit events are append-only'; END $$;
CREATE TRIGGER trg_accounting_audit_append_only BEFORE UPDATE OR DELETE ON public.accounting_audit_events
  FOR EACH ROW EXECUTE FUNCTION public.acct_block_audit_change();

CREATE OR REPLACE FUNCTION public.acct_guard_journal() RETURNS trigger
LANGUAGE plpgsql SET search_path = public AS $$
BEGIN
  IF NOT public.acct_internal() THEN
    RAISE EXCEPTION 'Journal entries can only be changed through accounting functions';
  END IF;
  IF TG_OP = 'DELETE' THEN
    IF OLD.status <> 'draft' THEN RAISE EXCEPTION 'Only draft journals can be deleted'; END IF;
    RETURN OLD;
  END IF;
  IF TG_OP = 'UPDATE' AND OLD.status IN ('posted','reversed') THEN
    -- Only allowed change to a posted journal: marking it reversed.
    IF NOT (OLD.status = 'posted' AND NEW.status = 'reversed' AND OLD.reversed_by_id IS NULL
            AND NEW.reversed_by_id IS NOT NULL
            AND (to_jsonb(NEW) - ARRAY['status','reversed_by_id','updated_at'])
              = (to_jsonb(OLD) - ARRAY['status','reversed_by_id','updated_at'])) THEN
      RAISE EXCEPTION 'Posted journals are immutable; create a reversal instead';
    END IF;
  END IF;
  IF TG_OP = 'UPDATE' THEN NEW.updated_at = now(); END IF;
  RETURN NEW;
END $$;
CREATE TRIGGER trg_journal_entries_guard BEFORE INSERT OR UPDATE OR DELETE ON public.journal_entries
  FOR EACH ROW EXECUTE FUNCTION public.acct_guard_journal();

CREATE OR REPLACE FUNCTION public.acct_guard_journal_line() RETURNS trigger
LANGUAGE plpgsql SET search_path = public AS $$
DECLARE v_status public.journal_status;
BEGIN
  IF NOT public.acct_internal() THEN
    RAISE EXCEPTION 'Journal lines can only be changed through accounting functions';
  END IF;
  SELECT status INTO v_status FROM public.journal_entries
   WHERE id = CASE WHEN TG_OP = 'DELETE' THEN OLD.journal_entry_id ELSE NEW.journal_entry_id END;
  -- Lines are inserted in draft, or by the reversal function while the reversing journal is draft.
  IF v_status IS DISTINCT FROM 'draft' AND NOT (TG_OP = 'DELETE' AND v_status IS NULL) THEN
    RAISE EXCEPTION 'Journal lines can only change while the journal is a draft';
  END IF;
  RETURN CASE WHEN TG_OP = 'DELETE' THEN OLD ELSE NEW END;
END $$;
CREATE TRIGGER trg_journal_lines_guard BEFORE INSERT OR UPDATE OR DELETE ON public.journal_lines
  FOR EACH ROW EXECUTE FUNCTION public.acct_guard_journal_line();

CREATE OR REPLACE FUNCTION public.acct_guard_master() RETURNS trigger
LANGUAGE plpgsql SET search_path = public AS $$
BEGIN
  IF NOT public.acct_internal() THEN
    RAISE EXCEPTION '% can only be changed through accounting functions', TG_TABLE_NAME;
  END IF;
  RETURN CASE WHEN TG_OP = 'DELETE' THEN OLD ELSE NEW END;
END $$;
CREATE TRIGGER trg_accounts_guard BEFORE INSERT OR UPDATE OR DELETE ON public.accounts
  FOR EACH ROW EXECUTE FUNCTION public.acct_guard_master();
CREATE TRIGGER trg_accounting_periods_guard BEFORE INSERT OR UPDATE OR DELETE ON public.accounting_periods
  FOR EACH ROW EXECUTE FUNCTION public.acct_guard_master();
CREATE TRIGGER trg_fiscal_years_guard BEFORE INSERT OR UPDATE OR DELETE ON public.fiscal_years
  FOR EACH ROW EXECUTE FUNCTION public.acct_guard_master();
CREATE TRIGGER trg_accounting_settings_guard BEFORE INSERT OR UPDATE OR DELETE ON public.accounting_settings
  FOR EACH ROW EXECUTE FUNCTION public.acct_guard_master();

-- ---------------------------------------------------------------- helpers
CREATE OR REPLACE FUNCTION public.acct_begin(_company_id UUID, _need TEXT) RETURNS UUID
LANGUAGE plpgsql SECURITY DEFINER SET search_path = public AS $$
DECLARE v_uid UUID := auth.uid();
BEGIN
  IF v_uid IS NULL THEN RAISE EXCEPTION 'Not authenticated' USING ERRCODE = '42501'; END IF;
  IF _company_id IS NULL OR NOT public.is_company_member(v_uid, _company_id) THEN
    RAISE EXCEPTION 'Not permitted for this company' USING ERRCODE = '42501';
  END IF;
  IF _need = 'prepare' AND NOT public.can_manage_invoices(v_uid, _company_id) THEN
    RAISE EXCEPTION 'Only finance officers or company admins can prepare journals' USING ERRCODE = '42501';
  ELSIF _need = 'control' AND NOT public.can_manage_company(v_uid, _company_id) THEN
    RAISE EXCEPTION 'Only company admins can perform this accounting control' USING ERRCODE = '42501';
  END IF;
  PERFORM set_config('tsflow.acct_internal', 'on', true);
  RETURN v_uid;
END $$;

CREATE OR REPLACE FUNCTION public.acct_log(_company UUID, _type TEXT, _id UUID, _action TEXT, _actor UUID, _details JSONB)
RETURNS void LANGUAGE sql SECURITY DEFINER SET search_path = public AS $$
  INSERT INTO public.accounting_audit_events (company_id, entity_type, entity_id, action, actor_id, details)
  VALUES (_company, _type, _id, _action, _actor, coalesce(_details, '{}'::jsonb));
$$;

-- ---------------------------------------------------------------- setup RPCs
CREATE OR REPLACE FUNCTION public.acct_configure(p_company_id UUID, p_base_currency TEXT, p_currency_precision INT)
RETURNS void LANGUAGE plpgsql SECURITY DEFINER SET search_path = public AS $$
DECLARE v_uid UUID := public.acct_begin(p_company_id, 'control');
BEGIN
  IF EXISTS (SELECT 1 FROM public.journal_entries WHERE company_id = p_company_id) THEN
    RAISE EXCEPTION 'Base currency cannot change once journals exist';
  END IF;
  INSERT INTO public.accounting_settings (company_id, base_currency, currency_precision, created_by)
  VALUES (p_company_id, upper(p_base_currency), p_currency_precision, v_uid)
  ON CONFLICT (company_id) DO UPDATE
    SET base_currency = EXCLUDED.base_currency, currency_precision = EXCLUDED.currency_precision, updated_at = now();
  PERFORM public.acct_log(p_company_id, 'settings', p_company_id, 'configured', v_uid,
    jsonb_build_object('base_currency', upper(p_base_currency), 'precision', p_currency_precision));
END $$;

CREATE OR REPLACE FUNCTION public.acct_save_account(
  p_company_id UUID, p_account_id UUID, p_code TEXT, p_name TEXT, p_account_type public.account_type,
  p_parent_id UUID, p_description TEXT, p_is_active BOOLEAN)
RETURNS UUID LANGUAGE plpgsql SECURITY DEFINER SET search_path = public AS $$
DECLARE
  v_uid UUID := public.acct_begin(p_company_id, 'prepare');
  v_normal public.normal_balance := CASE WHEN p_account_type IN ('asset','expense') THEN 'debit' ELSE 'credit' END;
  v_id UUID; v_existing public.accounts; v_cursor UUID; v_depth INT := 0;
BEGIN
  IF p_parent_id IS NOT NULL THEN
    IF NOT EXISTS (SELECT 1 FROM public.accounts WHERE id = p_parent_id AND company_id = p_company_id AND account_type = p_account_type) THEN
      RAISE EXCEPTION 'Parent account must belong to this company and have the same account type';
    END IF;
  END IF;
  IF p_account_id IS NULL THEN
    INSERT INTO public.accounts (company_id, code, name, account_type, normal_balance, parent_id, description, is_active, created_by)
    VALUES (p_company_id, btrim(p_code), btrim(p_name), p_account_type, v_normal, p_parent_id, nullif(btrim(p_description), ''), coalesce(p_is_active, true), v_uid)
    RETURNING id INTO v_id;
    PERFORM public.acct_log(p_company_id, 'account', v_id, 'created', v_uid, jsonb_build_object('code', p_code));
    RETURN v_id;
  END IF;
  SELECT * INTO v_existing FROM public.accounts WHERE id = p_account_id AND company_id = p_company_id FOR UPDATE;
  IF NOT FOUND THEN RAISE EXCEPTION 'Account not found'; END IF;
  IF v_existing.is_system AND (v_existing.code <> btrim(p_code) OR v_existing.account_type <> p_account_type) THEN
    RAISE EXCEPTION 'System accounts cannot change code or type';
  END IF;
  IF v_existing.account_type <> p_account_type AND EXISTS (SELECT 1 FROM public.journal_lines WHERE account_id = p_account_id) THEN
    RAISE EXCEPTION 'Account type cannot change once the account has journal lines';
  END IF;
  -- Cycle check
  v_cursor := p_parent_id;
  WHILE v_cursor IS NOT NULL LOOP
    IF v_cursor = p_account_id THEN RAISE EXCEPTION 'An account cannot be its own ancestor'; END IF;
    v_depth := v_depth + 1;
    IF v_depth > 20 THEN RAISE EXCEPTION 'Account hierarchy is too deep'; END IF;
    SELECT parent_id INTO v_cursor FROM public.accounts WHERE id = v_cursor;
  END LOOP;
  UPDATE public.accounts SET code = btrim(p_code), name = btrim(p_name), account_type = p_account_type,
    normal_balance = v_normal, parent_id = p_parent_id, description = nullif(btrim(p_description), ''),
    is_active = coalesce(p_is_active, true), updated_at = now()
  WHERE id = p_account_id;
  PERFORM public.acct_log(p_company_id, 'account', p_account_id, 'updated', v_uid, jsonb_build_object('code', p_code));
  RETURN p_account_id;
END $$;

CREATE OR REPLACE FUNCTION public.acct_create_fiscal_year(p_company_id UUID, p_name TEXT, p_start DATE, p_end DATE)
RETURNS UUID LANGUAGE plpgsql SECURITY DEFINER SET search_path = public AS $$
DECLARE v_uid UUID := public.acct_begin(p_company_id, 'control'); v_id UUID; v_m DATE; v_n INT := 0;
BEGIN
  IF EXISTS (SELECT 1 FROM public.fiscal_years WHERE company_id = p_company_id
             AND daterange(start_date, end_date, '[]') && daterange(p_start, p_end, '[]')) THEN
    RAISE EXCEPTION 'Financial years cannot overlap';
  END IF;
  INSERT INTO public.fiscal_years (company_id, name, start_date, end_date, created_by)
  VALUES (p_company_id, btrim(p_name), p_start, p_end, v_uid) RETURNING id INTO v_id;
  -- Monthly periods covering the year exactly (first/last may be partial months).
  v_m := p_start;
  WHILE v_m <= p_end LOOP
    v_n := v_n + 1;
    INSERT INTO public.accounting_periods (company_id, fiscal_year_id, name, start_date, end_date)
    VALUES (p_company_id, v_id, to_char(v_m, 'Mon YYYY'), v_m,
            least(p_end, (date_trunc('month', v_m) + INTERVAL '1 month - 1 day')::date));
    v_m := (date_trunc('month', v_m) + INTERVAL '1 month')::date;
  END LOOP;
  PERFORM public.acct_log(p_company_id, 'fiscal_year', v_id, 'created', v_uid,
    jsonb_build_object('start', p_start, 'end', p_end, 'periods', v_n));
  RETURN v_id;
END $$;

CREATE OR REPLACE FUNCTION public.acct_set_period_status(p_period_id UUID, p_status public.period_status)
RETURNS void LANGUAGE plpgsql SECURITY DEFINER SET search_path = public AS $$
DECLARE v_p public.accounting_periods; v_uid UUID;
BEGIN
  SELECT * INTO v_p FROM public.accounting_periods WHERE id = p_period_id;
  IF NOT FOUND THEN RAISE EXCEPTION 'Period not found'; END IF;
  v_uid := public.acct_begin(v_p.company_id, 'control');
  PERFORM 1 FROM public.accounting_periods WHERE id = p_period_id FOR UPDATE;
  IF v_p.status = 'locked' THEN RAISE EXCEPTION 'Locked periods cannot be reopened or changed'; END IF;
  UPDATE public.accounting_periods SET status = p_status, status_changed_by = v_uid, status_changed_at = now()
   WHERE id = p_period_id;
  PERFORM public.acct_log(v_p.company_id, 'period', p_period_id, 'status_changed', v_uid,
    jsonb_build_object('from', v_p.status, 'to', p_status));
END $$;

-- ---------------------------------------------------------------- journal RPCs
-- p_lines: [{"account_id": uuid, "description": text, "debit": "123.45", "credit": "0"}]
CREATE OR REPLACE FUNCTION public.acct_save_journal_draft(
  p_company_id UUID, p_journal_id UUID, p_entry_date DATE, p_reference TEXT, p_description TEXT,
  p_is_opening_balance BOOLEAN, p_lines JSONB)
RETURNS UUID LANGUAGE plpgsql SECURITY DEFINER SET search_path = public AS $$
DECLARE
  v_uid UUID := public.acct_begin(p_company_id, 'prepare');
  v_set public.accounting_settings; v_id UUID; v_line JSONB; v_n INT := 0;
BEGIN
  SELECT * INTO v_set FROM public.accounting_settings WHERE company_id = p_company_id;
  IF NOT FOUND THEN RAISE EXCEPTION 'Set the accounting base currency before creating journals'; END IF;
  IF jsonb_typeof(p_lines) <> 'array' OR jsonb_array_length(p_lines) > 500 THEN
    RAISE EXCEPTION 'Journal lines must be an array of at most 500 lines';
  END IF;
  IF p_journal_id IS NULL THEN
    INSERT INTO public.journal_entries (company_id, entry_date, reference, description, currency, is_opening_balance, created_by)
    VALUES (p_company_id, p_entry_date, nullif(btrim(p_reference), ''), btrim(p_description), v_set.base_currency, coalesce(p_is_opening_balance, false), v_uid)
    RETURNING id INTO v_id;
  ELSE
    SELECT id INTO v_id FROM public.journal_entries
     WHERE id = p_journal_id AND company_id = p_company_id AND status = 'draft' FOR UPDATE;
    IF NOT FOUND THEN RAISE EXCEPTION 'Only draft journals of this company can be edited'; END IF;
    UPDATE public.journal_entries SET entry_date = p_entry_date, reference = nullif(btrim(p_reference), ''),
      description = btrim(p_description), is_opening_balance = coalesce(p_is_opening_balance, false)
     WHERE id = v_id;
    DELETE FROM public.journal_lines WHERE journal_entry_id = v_id;
  END IF;
  FOR v_line IN SELECT * FROM jsonb_array_elements(p_lines) LOOP
    v_n := v_n + 1;
    INSERT INTO public.journal_lines (company_id, journal_entry_id, line_number, account_id, description, debit, credit)
    VALUES (p_company_id, v_id, v_n, (v_line->>'account_id')::uuid, nullif(btrim(v_line->>'description'), ''),
            round(coalesce(nullif(v_line->>'debit', ''), '0')::numeric, v_set.currency_precision),
            round(coalesce(nullif(v_line->>'credit', ''), '0')::numeric, v_set.currency_precision));
  END LOOP;
  PERFORM public.acct_log(p_company_id, 'journal', v_id, CASE WHEN p_journal_id IS NULL THEN 'draft_created' ELSE 'draft_updated' END, v_uid,
    jsonb_build_object('lines', v_n));
  RETURN v_id;
END $$;

-- Validates balance, lines, accounts and period; returns the open period id.
CREATE OR REPLACE FUNCTION public.acct_validate_journal(_journal_id UUID) RETURNS UUID
LANGUAGE plpgsql SECURITY DEFINER SET search_path = public AS $$
DECLARE v_j public.journal_entries; v_lines INT; v_dr NUMERIC; v_cr NUMERIC; v_period UUID; v_pstatus public.period_status;
BEGIN
  SELECT * INTO v_j FROM public.journal_entries WHERE id = _journal_id;
  SELECT count(*), coalesce(sum(debit),0), coalesce(sum(credit),0) INTO v_lines, v_dr, v_cr
    FROM public.journal_lines WHERE journal_entry_id = _journal_id;
  IF v_lines < 2 THEN RAISE EXCEPTION 'A journal needs at least two lines'; END IF;
  IF v_dr <= 0 OR v_dr <> v_cr THEN
    RAISE EXCEPTION 'Journal is not balanced: debits % and credits %', v_dr, v_cr;
  END IF;
  IF EXISTS (SELECT 1 FROM public.journal_lines l JOIN public.accounts a ON a.id = l.account_id
             WHERE l.journal_entry_id = _journal_id AND (NOT a.is_active OR a.company_id <> v_j.company_id)) THEN
    RAISE EXCEPTION 'All accounts must be active accounts of this company';
  END IF;
  IF v_j.currency <> (SELECT base_currency FROM public.accounting_settings WHERE company_id = v_j.company_id) THEN
    RAISE EXCEPTION 'Only base-currency journals are supported in this version';
  END IF;
  SELECT id, status INTO v_period, v_pstatus FROM public.accounting_periods
   WHERE company_id = v_j.company_id AND v_j.entry_date BETWEEN start_date AND end_date
   FOR SHARE;
  IF v_period IS NULL THEN RAISE EXCEPTION 'No accounting period covers %', v_j.entry_date; END IF;
  IF v_pstatus <> 'open' THEN RAISE EXCEPTION 'The accounting period for % is %', v_j.entry_date, v_pstatus; END IF;
  RETURN v_period;
END $$;

CREATE OR REPLACE FUNCTION public.acct_transition_journal(p_journal_id UUID, p_action TEXT)
RETURNS void LANGUAGE plpgsql SECURITY DEFINER SET search_path = public AS $$
DECLARE v_j public.journal_entries; v_uid UUID; v_period UUID; v_no BIGINT;
BEGIN
  SELECT * INTO v_j FROM public.journal_entries WHERE id = p_journal_id;
  IF NOT FOUND THEN RAISE EXCEPTION 'Journal not found'; END IF;
  v_uid := public.acct_begin(v_j.company_id, CASE WHEN p_action IN ('submit','return','delete') THEN 'prepare' ELSE 'control' END);
  SELECT * INTO v_j FROM public.journal_entries WHERE id = p_journal_id FOR UPDATE;

  IF p_action = 'submit' AND v_j.status = 'draft' THEN
    PERFORM public.acct_validate_journal(p_journal_id);
    UPDATE public.journal_entries SET status = 'submitted', submitted_by = v_uid, submitted_at = now() WHERE id = p_journal_id;
  ELSIF p_action = 'return' AND v_j.status IN ('submitted','approved') THEN
    UPDATE public.journal_entries SET status = 'draft', submitted_by = NULL, submitted_at = NULL,
      approved_by = NULL, approved_at = NULL WHERE id = p_journal_id;
  ELSIF p_action = 'approve' AND v_j.status = 'submitted' THEN
    PERFORM public.acct_validate_journal(p_journal_id);
    UPDATE public.journal_entries SET status = 'approved', approved_by = v_uid, approved_at = now() WHERE id = p_journal_id;
  ELSIF p_action = 'post' AND v_j.status = 'approved' THEN
    v_period := public.acct_validate_journal(p_journal_id);
    UPDATE public.accounting_settings SET next_journal_number = next_journal_number + 1, updated_at = now()
     WHERE company_id = v_j.company_id RETURNING next_journal_number - 1 INTO v_no;
    UPDATE public.journal_entries SET status = 'posted', period_id = v_period, posted_by = v_uid, posted_at = now(),
      entry_number = 'JE-' || lpad(v_no::text, 6, '0') WHERE id = p_journal_id;
  ELSIF p_action = 'delete' AND v_j.status = 'draft' THEN
    DELETE FROM public.journal_entries WHERE id = p_journal_id;
  ELSE
    RAISE EXCEPTION 'Cannot % a % journal', p_action, v_j.status;
  END IF;
  PERFORM public.acct_log(v_j.company_id, 'journal', p_journal_id, p_action, v_uid, jsonb_build_object('from', v_j.status));
END $$;

-- Creates and posts a reversing journal (debits/credits swapped) dated p_reversal_date.
CREATE OR REPLACE FUNCTION public.acct_reverse_journal(p_journal_id UUID, p_reversal_date DATE, p_reason TEXT)
RETURNS UUID LANGUAGE plpgsql SECURITY DEFINER SET search_path = public AS $$
DECLARE v_j public.journal_entries; v_uid UUID; v_new UUID; v_period UUID; v_no BIGINT;
BEGIN
  SELECT * INTO v_j FROM public.journal_entries WHERE id = p_journal_id;
  IF NOT FOUND THEN RAISE EXCEPTION 'Journal not found'; END IF;
  v_uid := public.acct_begin(v_j.company_id, 'control');
  SELECT * INTO v_j FROM public.journal_entries WHERE id = p_journal_id FOR UPDATE;
  IF v_j.status <> 'posted' THEN RAISE EXCEPTION 'Only posted journals can be reversed'; END IF;
  IF v_j.reversal_of_id IS NOT NULL THEN RAISE EXCEPTION 'A reversing journal cannot itself be reversed'; END IF;
  IF p_reason IS NULL OR length(btrim(p_reason)) < 3 THEN RAISE EXCEPTION 'A reversal reason is required'; END IF;

  INSERT INTO public.journal_entries (company_id, entry_date, reference, description, currency, is_opening_balance, reversal_of_id, created_by)
  VALUES (v_j.company_id, p_reversal_date, v_j.entry_number,
          left('Reversal of ' || v_j.entry_number || ': ' || btrim(p_reason), 500), v_j.currency, v_j.is_opening_balance, v_j.id, v_uid)
  RETURNING id INTO v_new;
  INSERT INTO public.journal_lines (company_id, journal_entry_id, line_number, account_id, description, debit, credit)
  SELECT company_id, v_new, line_number, account_id, description, credit, debit
    FROM public.journal_lines WHERE journal_entry_id = v_j.id;
  v_period := public.acct_validate_journal(v_new);
  UPDATE public.accounting_settings SET next_journal_number = next_journal_number + 1, updated_at = now()
   WHERE company_id = v_j.company_id RETURNING next_journal_number - 1 INTO v_no;
  UPDATE public.journal_entries SET status = 'posted', period_id = v_period, entry_number = 'JE-' || lpad(v_no::text, 6, '0'),
    submitted_by = v_uid, submitted_at = now(), approved_by = v_uid, approved_at = now(), posted_by = v_uid, posted_at = now()
   WHERE id = v_new;
  UPDATE public.journal_entries SET status = 'reversed', reversed_by_id = v_new WHERE id = v_j.id;
  PERFORM public.acct_log(v_j.company_id, 'journal', v_j.id, 'reversed', v_uid, jsonb_build_object('reversal_id', v_new, 'reason', p_reason));
  PERFORM public.acct_log(v_j.company_id, 'journal', v_new, 'posted_as_reversal', v_uid, jsonb_build_object('reverses', v_j.id));
  RETURN v_new;
END $$;

-- ---------------------------------------------------------------- reports (RLS applies: SECURITY INVOKER)
-- Posted and reversed journals both count: a reversed original plus its posted reversal net to zero.
CREATE OR REPLACE FUNCTION public.acct_general_ledger(p_company_id UUID, p_account_id UUID, p_from DATE, p_to DATE)
RETURNS TABLE (journal_entry_id UUID, entry_number TEXT, entry_date DATE, reference TEXT, description TEXT,
               line_description TEXT, debit NUMERIC, credit NUMERIC, opening_balance NUMERIC, running_balance NUMERIC)
LANGUAGE sql STABLE SECURITY INVOKER SET search_path = public AS $$
  WITH opening AS (
    SELECT coalesce(sum(l.debit - l.credit), 0) AS bal
      FROM public.journal_lines l JOIN public.journal_entries j ON j.id = l.journal_entry_id
     WHERE l.company_id = p_company_id AND l.account_id = p_account_id
       AND j.status IN ('posted','reversed') AND p_from IS NOT NULL AND j.entry_date < p_from
  )
  SELECT j.id, j.entry_number, j.entry_date, j.reference, j.description, l.description, l.debit, l.credit,
         o.bal,
         o.bal + sum(l.debit - l.credit) OVER (ORDER BY j.entry_date, j.entry_number, l.line_number
                                               ROWS BETWEEN UNBOUNDED PRECEDING AND CURRENT ROW)
    FROM public.journal_lines l JOIN public.journal_entries j ON j.id = l.journal_entry_id CROSS JOIN opening o
   WHERE l.company_id = p_company_id AND l.account_id = p_account_id AND j.status IN ('posted','reversed')
     AND (p_from IS NULL OR j.entry_date >= p_from) AND (p_to IS NULL OR j.entry_date <= p_to)
   ORDER BY j.entry_date, j.entry_number, l.line_number
$$;

CREATE OR REPLACE FUNCTION public.acct_trial_balance(p_company_id UUID, p_to DATE)
RETURNS TABLE (account_id UUID, code TEXT, name TEXT, account_type public.account_type,
               normal_balance public.normal_balance, total_debit NUMERIC, total_credit NUMERIC)
LANGUAGE sql STABLE SECURITY INVOKER SET search_path = public AS $$
  SELECT a.id, a.code, a.name, a.account_type, a.normal_balance,
         coalesce(sum(l.debit), 0), coalesce(sum(l.credit), 0)
    FROM public.accounts a
    JOIN public.journal_lines l ON l.account_id = a.id AND l.company_id = a.company_id
    JOIN public.journal_entries j ON j.id = l.journal_entry_id
   WHERE a.company_id = p_company_id AND j.status IN ('posted','reversed') AND (p_to IS NULL OR j.entry_date <= p_to)
   GROUP BY a.id ORDER BY a.code
$$;

-- ---------------------------------------------------------------- function grants
REVOKE EXECUTE ON FUNCTION public.acct_begin(UUID, TEXT), public.acct_log(UUID, TEXT, UUID, TEXT, UUID, JSONB),
  public.acct_validate_journal(UUID) FROM PUBLIC, anon, authenticated;
REVOKE EXECUTE ON FUNCTION
  public.acct_configure(UUID, TEXT, INT),
  public.acct_save_account(UUID, UUID, TEXT, TEXT, public.account_type, UUID, TEXT, BOOLEAN),
  public.acct_create_fiscal_year(UUID, TEXT, DATE, DATE),
  public.acct_set_period_status(UUID, public.period_status),
  public.acct_save_journal_draft(UUID, UUID, DATE, TEXT, TEXT, BOOLEAN, JSONB),
  public.acct_transition_journal(UUID, TEXT),
  public.acct_reverse_journal(UUID, DATE, TEXT),
  public.acct_general_ledger(UUID, UUID, DATE, DATE),
  public.acct_trial_balance(UUID, DATE) FROM PUBLIC, anon;
GRANT EXECUTE ON FUNCTION
  public.acct_configure(UUID, TEXT, INT),
  public.acct_save_account(UUID, UUID, TEXT, TEXT, public.account_type, UUID, TEXT, BOOLEAN),
  public.acct_create_fiscal_year(UUID, TEXT, DATE, DATE),
  public.acct_set_period_status(UUID, public.period_status),
  public.acct_save_journal_draft(UUID, UUID, DATE, TEXT, TEXT, BOOLEAN, JSONB),
  public.acct_transition_journal(UUID, TEXT),
  public.acct_reverse_journal(UUID, DATE, TEXT),
  public.acct_general_ledger(UUID, UUID, DATE, DATE),
  public.acct_trial_balance(UUID, DATE) TO authenticated, service_role;
