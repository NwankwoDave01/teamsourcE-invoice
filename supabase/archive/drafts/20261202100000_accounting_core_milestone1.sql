-- TS-Flow Accounting Core — Milestone 1 (REVIEW DRAFT, NOT APPLIED)
-- Revision 2: security/correctness review of the first draft. See
-- docs/accounting-core.md for the review findings, trust boundary and rollback.
--
-- Trust boundary
-- * authenticated: SELECT only (RLS: Active company members). No INSERT/UPDATE/
--   DELETE grant exists on any accounting table, so browser writes are impossible
--   regardless of triggers. Writes go through SECURITY DEFINER acct_* RPCs which
--   verify, on every call, that auth.uid() has an Active company_members row for
--   p_company_id AND the required company-scoped role. Platform super admins are
--   NOT granted write access to tenant books.
-- * There is NO bypass flag. Lifecycle/immutability triggers apply to every role,
--   including the RPCs themselves and service_role. The previous draft's
--   transaction GUC (tsflow.acct_internal) was removed: it was user-settable.
-- * service_role keeps SELECT/INSERT/UPDATE on master/journal tables (triggers
--   still enforce invariants) and SELECT/INSERT only on accounting_audit_events.
-- * The table owner (postgres) can DISABLE TRIGGER or ALTER tables. The audit
--   trail is therefore append-only for application roles, not tamper-proof
--   against the database owner.
--
-- Amounts: NUMERIC(20,4) storage. RPC input is parsed as unbounded numeric and
-- REJECTED (never rounded) when it has more decimals than the company's
-- currency_precision. Journals use the company base currency only.
--
-- Rollback (only before any accounting data exists): drop the acct_* functions,
-- then tables accounting_audit_events, journal_lines, journal_entries,
-- accounting_periods, fiscal_years, accounts, accounting_settings, then types
-- journal_status, period_status, normal_balance, account_type.

CREATE TYPE public.account_type AS ENUM ('asset','liability','equity','income','expense');
CREATE TYPE public.normal_balance AS ENUM ('debit','credit');
CREATE TYPE public.period_status AS ENUM ('open','closed','locked');
CREATE TYPE public.journal_status AS ENUM ('draft','submitted','approved','posted','reversed');

-- ======================================================================= tables
CREATE TABLE public.accounting_settings (
  company_id UUID PRIMARY KEY REFERENCES public.companies(id) ON DELETE RESTRICT,
  base_currency CHAR(3) NOT NULL CHECK (base_currency ~ '^[A-Z]{3}$'),
  currency_precision SMALLINT NOT NULL DEFAULT 2 CHECK (currency_precision BETWEEN 0 AND 4),
  require_separate_approver BOOLEAN NOT NULL DEFAULT false,
  next_journal_number BIGINT NOT NULL DEFAULT 1 CHECK (next_journal_number > 0),
  created_by UUID,
  created_at TIMESTAMPTZ NOT NULL DEFAULT now(),
  updated_at TIMESTAMPTZ NOT NULL DEFAULT now()
);

CREATE TABLE public.accounts (
  id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  company_id UUID NOT NULL REFERENCES public.companies(id) ON DELETE RESTRICT,
  code TEXT NOT NULL CHECK (code ~ '^[A-Za-z0-9.\-]{1,20}$'),
  name TEXT NOT NULL CHECK (length(btrim(name)) BETWEEN 1 AND 120),
  account_type public.account_type NOT NULL,
  normal_balance public.normal_balance NOT NULL,
  parent_id UUID,
  description TEXT CHECK (description IS NULL OR length(description) <= 500),
  is_active BOOLEAN NOT NULL DEFAULT true,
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
  CHECK (end_date >= start_date AND end_date < start_date + 731)
);
CREATE INDEX fiscal_years_company_dates_idx ON public.fiscal_years (company_id, start_date);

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
  CHECK (status NOT IN ('posted','reversed') OR (entry_number IS NOT NULL AND period_id IS NOT NULL AND posted_at IS NOT NULL AND approved_by IS NOT NULL)),
  CHECK ((status = 'reversed') = (reversed_by_id IS NOT NULL)),
  CHECK (reversal_of_id IS NULL OR reversal_of_id <> id),
  CHECK (NOT (is_opening_balance AND reversal_of_id IS NOT NULL))
);
CREATE INDEX journal_entries_company_date_idx ON public.journal_entries (company_id, entry_date DESC);
CREATE INDEX journal_entries_status_idx ON public.journal_entries (company_id, status);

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

-- ======================================================================= grants + RLS
GRANT SELECT ON public.accounting_settings, public.accounts, public.fiscal_years,
  public.accounting_periods, public.journal_entries, public.journal_lines,
  public.accounting_audit_events TO authenticated;
GRANT SELECT, INSERT, UPDATE ON public.accounting_settings, public.accounts, public.fiscal_years,
  public.accounting_periods, public.journal_entries, public.journal_lines TO service_role;
GRANT DELETE ON public.journal_entries, public.journal_lines TO service_role;
GRANT SELECT, INSERT ON public.accounting_audit_events TO service_role;

ALTER TABLE public.accounting_settings ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.accounts ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.fiscal_years ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.accounting_periods ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.journal_entries ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.journal_lines ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.accounting_audit_events ENABLE ROW LEVEL SECURITY;

CREATE POLICY "Members view accounting settings" ON public.accounting_settings
  FOR SELECT TO authenticated USING (public.is_company_member((select auth.uid()), company_id));
CREATE POLICY "Members view accounts" ON public.accounts
  FOR SELECT TO authenticated USING (public.is_company_member((select auth.uid()), company_id));
CREATE POLICY "Members view fiscal years" ON public.fiscal_years
  FOR SELECT TO authenticated USING (public.is_company_member((select auth.uid()), company_id));
CREATE POLICY "Members view accounting periods" ON public.accounting_periods
  FOR SELECT TO authenticated USING (public.is_company_member((select auth.uid()), company_id));
CREATE POLICY "Members view journal entries" ON public.journal_entries
  FOR SELECT TO authenticated USING (public.is_company_member((select auth.uid()), company_id));
CREATE POLICY "Members view journal lines" ON public.journal_lines
  FOR SELECT TO authenticated USING (public.is_company_member((select auth.uid()), company_id));
CREATE POLICY "Members view accounting audit events" ON public.accounting_audit_events
  FOR SELECT TO authenticated USING (public.is_company_member((select auth.uid()), company_id));

-- ======================================================================= invariant triggers (no bypass)
CREATE OR REPLACE FUNCTION public.acct_trg_audit_append_only() RETURNS trigger
LANGUAGE plpgsql SET search_path = public AS $$
BEGIN RAISE EXCEPTION 'Accounting audit events are append-only'; END $$;
CREATE TRIGGER trg_accounting_audit_no_update BEFORE UPDATE OR DELETE ON public.accounting_audit_events
  FOR EACH ROW EXECUTE FUNCTION public.acct_trg_audit_append_only();
CREATE TRIGGER trg_accounting_audit_no_truncate BEFORE TRUNCATE ON public.accounting_audit_events
  FOR EACH STATEMENT EXECUTE FUNCTION public.acct_trg_audit_append_only();

CREATE OR REPLACE FUNCTION public.acct_trg_settings() RETURNS trigger
LANGUAGE plpgsql SET search_path = public AS $$
BEGIN
  IF TG_OP = 'DELETE' THEN RAISE EXCEPTION 'Accounting settings cannot be deleted'; END IF;
  IF TG_OP = 'UPDATE' THEN
    IF NEW.company_id <> OLD.company_id THEN RAISE EXCEPTION 'Company cannot change'; END IF;
    IF NEW.next_journal_number < OLD.next_journal_number THEN RAISE EXCEPTION 'Journal numbering cannot go backwards'; END IF;
    IF (NEW.base_currency <> OLD.base_currency OR NEW.currency_precision <> OLD.currency_precision)
       AND EXISTS (SELECT 1 FROM public.journal_entries WHERE company_id = OLD.company_id) THEN
      RAISE EXCEPTION 'Base currency and precision cannot change once journals exist';
    END IF;
    NEW.updated_at := now();
  END IF;
  RETURN NEW;
END $$;
CREATE TRIGGER trg_accounting_settings_guard BEFORE INSERT OR UPDATE OR DELETE ON public.accounting_settings
  FOR EACH ROW EXECUTE FUNCTION public.acct_trg_settings();

CREATE OR REPLACE FUNCTION public.acct_trg_accounts() RETURNS trigger
LANGUAGE plpgsql SET search_path = public AS $$
DECLARE v_cursor UUID; v_depth INT := 0;
BEGIN
  IF TG_OP = 'DELETE' THEN
    IF EXISTS (SELECT 1 FROM public.journal_lines WHERE account_id = OLD.id) THEN
      RAISE EXCEPTION 'Accounts with journal lines cannot be deleted; deactivate instead';
    END IF;
    RETURN OLD;
  END IF;
  IF TG_OP = 'UPDATE' THEN
    IF NEW.company_id <> OLD.company_id THEN RAISE EXCEPTION 'Company cannot change'; END IF;
    IF NEW.account_type <> OLD.account_type AND EXISTS (SELECT 1 FROM public.journal_lines WHERE account_id = OLD.id) THEN
      RAISE EXCEPTION 'Account type cannot change once the account has journal lines';
    END IF;
    NEW.updated_at := now();
  END IF;
  IF NEW.parent_id IS NOT NULL THEN
    IF NOT EXISTS (SELECT 1 FROM public.accounts WHERE id = NEW.parent_id AND company_id = NEW.company_id AND account_type = NEW.account_type) THEN
      RAISE EXCEPTION 'Parent account must belong to the same company and have the same account type';
    END IF;
    v_cursor := NEW.parent_id;
    WHILE v_cursor IS NOT NULL LOOP
      IF v_cursor = NEW.id THEN RAISE EXCEPTION 'An account cannot be its own ancestor'; END IF;
      v_depth := v_depth + 1;
      IF v_depth > 20 THEN RAISE EXCEPTION 'Account hierarchy is too deep'; END IF;
      SELECT parent_id INTO v_cursor FROM public.accounts WHERE id = v_cursor AND company_id = NEW.company_id;
    END LOOP;
  END IF;
  RETURN NEW;
END $$;
CREATE TRIGGER trg_accounts_guard BEFORE INSERT OR UPDATE OR DELETE ON public.accounts
  FOR EACH ROW EXECUTE FUNCTION public.acct_trg_accounts();

-- Fiscal years: no overlap per company; immutable dates; no delete.
CREATE OR REPLACE FUNCTION public.acct_trg_fiscal_years() RETURNS trigger
LANGUAGE plpgsql SET search_path = public AS $$
BEGIN
  IF TG_OP = 'DELETE' THEN RAISE EXCEPTION 'Fiscal years cannot be deleted'; END IF;
  IF TG_OP = 'UPDATE' AND (NEW.company_id <> OLD.company_id OR NEW.start_date <> OLD.start_date OR NEW.end_date <> OLD.end_date) THEN
    RAISE EXCEPTION 'Fiscal year company and dates are immutable';
  END IF;
  PERFORM pg_advisory_xact_lock(hashtextextended('acct_calendar:' || NEW.company_id::text, 0));
  IF EXISTS (SELECT 1 FROM public.fiscal_years f WHERE f.company_id = NEW.company_id AND f.id <> NEW.id
             AND daterange(f.start_date, f.end_date, '[]') && daterange(NEW.start_date, NEW.end_date, '[]')) THEN
    RAISE EXCEPTION 'Fiscal year overlaps an existing fiscal year';
  END IF;
  RETURN NEW;
END $$;
CREATE TRIGGER trg_fiscal_years_guard BEFORE INSERT OR UPDATE OR DELETE ON public.fiscal_years
  FOR EACH ROW EXECUTE FUNCTION public.acct_trg_fiscal_years();

-- Periods: inside their fiscal year, no overlap, immutable dates, valid status transitions.
CREATE OR REPLACE FUNCTION public.acct_trg_periods() RETURNS trigger
LANGUAGE plpgsql SET search_path = public AS $$
DECLARE v_fy public.fiscal_years;
BEGIN
  IF TG_OP = 'DELETE' THEN RAISE EXCEPTION 'Accounting periods cannot be deleted'; END IF;
  IF TG_OP = 'INSERT' THEN
    IF NEW.status <> 'open' THEN RAISE EXCEPTION 'New periods must be open'; END IF;
    SELECT * INTO v_fy FROM public.fiscal_years WHERE id = NEW.fiscal_year_id AND company_id = NEW.company_id;
    IF NOT FOUND OR NEW.start_date < v_fy.start_date OR NEW.end_date > v_fy.end_date THEN
      RAISE EXCEPTION 'Period must fall inside its fiscal year';
    END IF;
    PERFORM pg_advisory_xact_lock(hashtextextended('acct_calendar:' || NEW.company_id::text, 0));
    IF EXISTS (SELECT 1 FROM public.accounting_periods p WHERE p.company_id = NEW.company_id
               AND daterange(p.start_date, p.end_date, '[]') && daterange(NEW.start_date, NEW.end_date, '[]')) THEN
      RAISE EXCEPTION 'Period overlaps an existing period';
    END IF;
    RETURN NEW;
  END IF;
  IF NEW.company_id <> OLD.company_id OR NEW.fiscal_year_id <> OLD.fiscal_year_id
     OR NEW.start_date <> OLD.start_date OR NEW.end_date <> OLD.end_date THEN
    RAISE EXCEPTION 'Period company, year and dates are immutable';
  END IF;
  IF NEW.status <> OLD.status THEN
    IF OLD.status = 'locked' THEN RAISE EXCEPTION 'Locked periods cannot be reopened or changed'; END IF;
    IF NEW.status IN ('closed','locked') AND EXISTS (
         SELECT 1 FROM public.journal_entries j WHERE j.company_id = NEW.company_id
           AND j.status IN ('draft','submitted','approved')
           AND j.entry_date BETWEEN NEW.start_date AND NEW.end_date) THEN
      RAISE EXCEPTION 'Period has unposted journals dated inside it; post, return or delete them first';
    END IF;
  END IF;
  RETURN NEW;
END $$;
CREATE TRIGGER trg_accounting_periods_guard BEFORE INSERT OR UPDATE OR DELETE ON public.accounting_periods
  FOR EACH ROW EXECUTE FUNCTION public.acct_trg_periods();

-- Journal validation used at submit and post. Returns NULL when valid.
CREATE OR REPLACE FUNCTION public.acct_journal_problem(_journal_id UUID) RETURNS TEXT
LANGUAGE plpgsql STABLE SET search_path = public AS $$
DECLARE v_j public.journal_entries; v_count INT; v_dr NUMERIC; v_cr NUMERIC; v_base TEXT;
BEGIN
  SELECT * INTO v_j FROM public.journal_entries WHERE id = _journal_id;
  SELECT base_currency INTO v_base FROM public.accounting_settings WHERE company_id = v_j.company_id;
  IF v_base IS NULL THEN RETURN 'Accounting is not configured for this company'; END IF;
  IF v_j.currency <> v_base THEN RETURN 'Journal currency must equal the company base currency'; END IF;
  SELECT count(*), coalesce(sum(debit),0), coalesce(sum(credit),0) INTO v_count, v_dr, v_cr
    FROM public.journal_lines WHERE journal_entry_id = _journal_id;
  IF v_count < 2 THEN RETURN 'A journal needs at least two lines'; END IF;
  IF v_dr <> v_cr THEN RETURN format('Journal is not balanced (debits %s, credits %s)', v_dr, v_cr); END IF;
  IF v_dr = 0 THEN RETURN 'Journal total cannot be zero'; END IF;
  IF EXISTS (SELECT 1 FROM public.journal_lines l JOIN public.accounts a ON a.id = l.account_id
             WHERE l.journal_entry_id = _journal_id AND (NOT a.is_active OR a.company_id <> v_j.company_id)) THEN
    RETURN 'Journal uses an inactive account';
  END IF;
  RETURN NULL;
END $$;

-- Journal lifecycle state machine; immutable outside draft; delete only drafts.
CREATE OR REPLACE FUNCTION public.acct_trg_journal() RETURNS trigger
LANGUAGE plpgsql SET search_path = public AS $$
DECLARE
  v_lifecycle TEXT[] := ARRAY['status','submitted_by','submitted_at','approved_by','approved_at',
                              'posted_by','posted_at','entry_number','period_id','reversed_by_id','updated_at'];
  v_problem TEXT; v_period public.accounting_periods; v_rev public.journal_entries;
BEGIN
  IF TG_OP = 'DELETE' THEN
    IF OLD.status <> 'draft' THEN RAISE EXCEPTION 'Only draft journals can be deleted'; END IF;
    RETURN OLD;
  END IF;
  IF TG_OP = 'INSERT' THEN
    IF NEW.status <> 'draft' OR NEW.entry_number IS NOT NULL OR NEW.period_id IS NOT NULL OR NEW.reversed_by_id IS NOT NULL
       OR NEW.submitted_by IS NOT NULL OR NEW.approved_by IS NOT NULL OR NEW.posted_by IS NOT NULL THEN
      RAISE EXCEPTION 'Journals must be created as unnumbered drafts';
    END IF;
    RETURN NEW;
  END IF;
  -- UPDATE
  IF OLD.status <> 'draft' AND (to_jsonb(NEW) - v_lifecycle) <> (to_jsonb(OLD) - v_lifecycle) THEN
    RAISE EXCEPTION 'Only draft journals can be edited';
  END IF;
  IF NEW.company_id <> OLD.company_id OR NEW.reversal_of_id IS DISTINCT FROM OLD.reversal_of_id THEN
    RAISE EXCEPTION 'Journal company and reversal link are immutable';
  END IF;
  IF OLD.status IN ('posted','reversed') AND
     (NEW.entry_number IS DISTINCT FROM OLD.entry_number OR NEW.period_id IS DISTINCT FROM OLD.period_id
      OR NEW.posted_at IS DISTINCT FROM OLD.posted_at OR NEW.posted_by IS DISTINCT FROM OLD.posted_by
      OR NEW.approved_by IS DISTINCT FROM OLD.approved_by OR NEW.approved_at IS DISTINCT FROM OLD.approved_at
      OR NEW.submitted_by IS DISTINCT FROM OLD.submitted_by OR NEW.submitted_at IS DISTINCT FROM OLD.submitted_at) THEN
    RAISE EXCEPTION 'Posted journals are immutable; create a reversal instead';
  END IF;
  IF NEW.status <> OLD.status THEN
    IF NOT ((OLD.status, NEW.status) IN (('draft','submitted'),('submitted','draft'),('submitted','approved'),
                                        ('approved','draft'),('approved','posted'),('posted','reversed'))) THEN
      RAISE EXCEPTION 'Invalid journal transition % -> %', OLD.status, NEW.status;
    END IF;
    IF NEW.status = 'submitted' OR NEW.status = 'posted' THEN
      v_problem := public.acct_journal_problem(NEW.id);
      IF v_problem IS NOT NULL THEN RAISE EXCEPTION '%', v_problem; END IF;
    END IF;
    IF NEW.status = 'draft' AND OLD.reversal_of_id IS NOT NULL THEN
      RAISE EXCEPTION 'Reversal journals cannot be returned to draft';
    END IF;
    IF NEW.status = 'posted' THEN
      SELECT * INTO v_period FROM public.accounting_periods
       WHERE id = NEW.period_id AND company_id = NEW.company_id FOR SHARE;
      IF NOT FOUND OR v_period.status <> 'open' OR NEW.entry_date NOT BETWEEN v_period.start_date AND v_period.end_date THEN
        RAISE EXCEPTION 'Journal date must fall in an open accounting period';
      END IF;
      IF NEW.entry_number IS NULL OR NEW.posted_at IS NULL OR NEW.approved_by IS NULL THEN
        RAISE EXCEPTION 'Posting requires an approver, number and timestamp';
      END IF;
    END IF;
    IF NEW.status = 'reversed' THEN
      IF (to_jsonb(NEW) - ARRAY['status','reversed_by_id','updated_at']) <> (to_jsonb(OLD) - ARRAY['status','reversed_by_id','updated_at']) THEN
        RAISE EXCEPTION 'Marking reversed may only set the reversal link';
      END IF;
      SELECT * INTO v_rev FROM public.journal_entries WHERE id = NEW.reversed_by_id AND company_id = NEW.company_id;
      IF NOT FOUND OR v_rev.reversal_of_id IS DISTINCT FROM OLD.id OR v_rev.status <> 'posted' THEN
        RAISE EXCEPTION 'Reversed journals must link to their posted reversal';
      END IF;
    END IF;
  ELSIF NEW.reversed_by_id IS DISTINCT FROM OLD.reversed_by_id THEN
    RAISE EXCEPTION 'Reversal link can only be set when marking reversed';
  END IF;
  NEW.updated_at := now();
  RETURN NEW;
END $$;
CREATE TRIGGER trg_journal_entries_guard BEFORE INSERT OR UPDATE OR DELETE ON public.journal_entries
  FOR EACH ROW EXECUTE FUNCTION public.acct_trg_journal();

CREATE OR REPLACE FUNCTION public.acct_trg_journal_line() RETURNS trigger
LANGUAGE plpgsql SET search_path = public AS $$
DECLARE v_status public.journal_status; v_jid UUID;
BEGIN
  v_jid := CASE WHEN TG_OP = 'DELETE' THEN OLD.journal_entry_id ELSE NEW.journal_entry_id END;
  SELECT status INTO v_status FROM public.journal_entries WHERE id = v_jid;
  -- Parent missing only during ON DELETE CASCADE of a draft (parent delete is itself draft-only).
  IF v_status IS NULL AND TG_OP = 'DELETE' THEN RETURN OLD; END IF;
  IF v_status IS DISTINCT FROM 'draft' THEN
    RAISE EXCEPTION 'Journal lines can only change while the journal is a draft';
  END IF;
  IF TG_OP = 'UPDATE' AND (NEW.journal_entry_id <> OLD.journal_entry_id OR NEW.company_id <> OLD.company_id) THEN
    RAISE EXCEPTION 'Lines cannot move between journals';
  END IF;
  RETURN CASE WHEN TG_OP = 'DELETE' THEN OLD ELSE NEW END;
END $$;
CREATE TRIGGER trg_journal_lines_guard BEFORE INSERT OR UPDATE OR DELETE ON public.journal_lines
  FOR EACH ROW EXECUTE FUNCTION public.acct_trg_journal_line();

-- ======================================================================= authorization helper
-- Verifies the caller against trusted membership on every call. p_company_id is
-- only a selector: it is never trusted without an Active membership + role match.
CREATE OR REPLACE FUNCTION public.acct_require(_company_id UUID, _need TEXT) RETURNS UUID
LANGUAGE plpgsql STABLE SECURITY DEFINER SET search_path = public AS $$
DECLARE v_uid UUID := auth.uid();
BEGIN
  IF v_uid IS NULL THEN RAISE EXCEPTION 'Not authenticated' USING ERRCODE = '42501'; END IF;
  IF _company_id IS NULL OR NOT EXISTS (
       SELECT 1 FROM public.company_members
        WHERE user_id = v_uid AND company_id = _company_id AND status = 'Active') THEN
    RAISE EXCEPTION 'Not permitted for this company' USING ERRCODE = '42501';
  END IF;
  IF _need = 'prepare' AND NOT EXISTS (
       SELECT 1 FROM public.user_roles WHERE user_id = v_uid AND company_id = _company_id
          AND role IN ('company_admin','finance_officer')) THEN
    RAISE EXCEPTION 'Only finance officers or company admins can do this' USING ERRCODE = '42501';
  ELSIF _need = 'control' AND NOT EXISTS (
       SELECT 1 FROM public.user_roles WHERE user_id = v_uid AND company_id = _company_id
          AND role = 'company_admin') THEN
    RAISE EXCEPTION 'Only company admins can do this' USING ERRCODE = '42501';
  ELSIF _need NOT IN ('read','prepare','control') THEN
    RAISE EXCEPTION 'Unknown permission';
  END IF;
  RETURN v_uid;
END $$;

CREATE OR REPLACE FUNCTION public.acct_log(_company UUID, _type TEXT, _id UUID, _action TEXT, _actor UUID, _details JSONB)
RETURNS void LANGUAGE sql SECURITY DEFINER SET search_path = public AS $$
  INSERT INTO public.accounting_audit_events (company_id, entity_type, entity_id, action, actor_id, details)
  VALUES (_company, _type, _id, _action, _actor, coalesce(_details, '{}'::jsonb));
$$;

-- Rejects (never rounds) amounts with more decimals than the company precision.
CREATE OR REPLACE FUNCTION public.acct_parse_amount(_raw TEXT, _precision INT) RETURNS NUMERIC
LANGUAGE plpgsql IMMUTABLE SET search_path = public AS $$
DECLARE v NUMERIC;
BEGIN
  IF _raw IS NULL OR btrim(_raw) = '' THEN RETURN 0; END IF;
  IF btrim(_raw) !~ '^[0-9]{1,16}(\.[0-9]+)?$' THEN RAISE EXCEPTION 'Invalid amount "%"', _raw; END IF;
  v := btrim(_raw)::numeric;
  IF scale(v) > _precision AND v <> round(v, _precision) THEN
    RAISE EXCEPTION 'Amount % has more than % decimal places', _raw, _precision;
  END IF;
  RETURN v;
END $$;

-- ======================================================================= write RPCs
CREATE OR REPLACE FUNCTION public.acct_configure(p_company_id UUID, p_base_currency TEXT, p_currency_precision INT, p_require_separate_approver BOOLEAN)
RETURNS void LANGUAGE plpgsql SECURITY DEFINER SET search_path = public AS $$
DECLARE v_uid UUID := public.acct_require(p_company_id, 'control');
BEGIN
  IF upper(coalesce(p_base_currency,'')) !~ '^[A-Z]{3}$' THEN RAISE EXCEPTION 'Base currency must be a 3-letter ISO code'; END IF;
  INSERT INTO public.accounting_settings (company_id, base_currency, currency_precision, require_separate_approver, created_by)
  VALUES (p_company_id, upper(p_base_currency), p_currency_precision, coalesce(p_require_separate_approver, false), v_uid)
  ON CONFLICT (company_id) DO UPDATE
    SET base_currency = EXCLUDED.base_currency, currency_precision = EXCLUDED.currency_precision,
        require_separate_approver = EXCLUDED.require_separate_approver;
  PERFORM public.acct_log(p_company_id, 'settings', p_company_id, 'configured', v_uid,
    jsonb_build_object('base_currency', upper(p_base_currency), 'precision', p_currency_precision,
                       'require_separate_approver', coalesce(p_require_separate_approver, false)));
END $$;

CREATE OR REPLACE FUNCTION public.acct_save_account(
  p_company_id UUID, p_account_id UUID, p_code TEXT, p_name TEXT, p_account_type public.account_type,
  p_parent_id UUID, p_description TEXT, p_is_active BOOLEAN)
RETURNS UUID LANGUAGE plpgsql SECURITY DEFINER SET search_path = public AS $$
DECLARE
  v_uid UUID := public.acct_require(p_company_id, 'prepare');
  v_normal public.normal_balance := CASE WHEN p_account_type IN ('asset','expense') THEN 'debit'::public.normal_balance ELSE 'credit'::public.normal_balance END;
  v_id UUID;
BEGIN
  IF p_account_id IS NULL THEN
    INSERT INTO public.accounts (company_id, code, name, account_type, normal_balance, parent_id, description, is_active, created_by)
    VALUES (p_company_id, btrim(p_code), btrim(p_name), p_account_type, v_normal, p_parent_id,
            nullif(btrim(p_description), ''), coalesce(p_is_active, true), v_uid)
    RETURNING id INTO v_id;
    PERFORM public.acct_log(p_company_id, 'account', v_id, 'created', v_uid, jsonb_build_object('code', btrim(p_code)));
    RETURN v_id;
  END IF;
  UPDATE public.accounts SET code = btrim(p_code), name = btrim(p_name), account_type = p_account_type,
    normal_balance = v_normal, parent_id = p_parent_id, description = nullif(btrim(p_description), ''),
    is_active = coalesce(p_is_active, true)
  WHERE id = p_account_id AND company_id = p_company_id
  RETURNING id INTO v_id;
  IF v_id IS NULL THEN RAISE EXCEPTION 'Account not found'; END IF;
  PERFORM public.acct_log(p_company_id, 'account', v_id, 'updated', v_uid, jsonb_build_object('code', btrim(p_code)));
  RETURN v_id;
END $$;

-- Creates a fiscal year and its calendar-month periods (first/last may be partial).
CREATE OR REPLACE FUNCTION public.acct_create_fiscal_year(p_company_id UUID, p_name TEXT, p_start_date DATE, p_end_date DATE)
RETURNS UUID LANGUAGE plpgsql SECURITY DEFINER SET search_path = public AS $$
DECLARE v_uid UUID := public.acct_require(p_company_id, 'control'); v_id UUID; v_cur DATE; v_end DATE;
BEGIN
  INSERT INTO public.fiscal_years (company_id, name, start_date, end_date, created_by)
  VALUES (p_company_id, btrim(p_name), p_start_date, p_end_date, v_uid) RETURNING id INTO v_id;
  v_cur := p_start_date;
  WHILE v_cur <= p_end_date LOOP
    v_end := least((date_trunc('month', v_cur) + INTERVAL '1 month - 1 day')::date, p_end_date);
    INSERT INTO public.accounting_periods (company_id, fiscal_year_id, name, start_date, end_date)
    VALUES (p_company_id, v_id, to_char(v_cur, 'Mon YYYY'), v_cur, v_end);
    v_cur := v_end + 1;
  END LOOP;
  PERFORM public.acct_log(p_company_id, 'fiscal_year', v_id, 'created', v_uid,
    jsonb_build_object('start', p_start_date, 'end', p_end_date));
  RETURN v_id;
END $$;

CREATE OR REPLACE FUNCTION public.acct_set_period_status(p_company_id UUID, p_period_id UUID, p_status public.period_status)
RETURNS void LANGUAGE plpgsql SECURITY DEFINER SET search_path = public AS $$
DECLARE v_uid UUID := public.acct_require(p_company_id, 'control'); v_old public.period_status;
BEGIN
  SELECT status INTO v_old FROM public.accounting_periods WHERE id = p_period_id AND company_id = p_company_id FOR UPDATE;
  IF NOT FOUND THEN RAISE EXCEPTION 'Period not found'; END IF;
  UPDATE public.accounting_periods SET status = p_status, status_changed_by = v_uid, status_changed_at = now()
   WHERE id = p_period_id;
  PERFORM public.acct_log(p_company_id, 'period', p_period_id, 'status_changed', v_uid,
    jsonb_build_object('from', v_old, 'to', p_status));
END $$;

-- p_lines: [{"account_id": uuid, "description": text, "debit": "123.45", "credit": "0"}]
-- Amounts are passed as strings so no client float rounding occurs.
CREATE OR REPLACE FUNCTION public.acct_save_journal_draft(
  p_company_id UUID, p_journal_id UUID, p_entry_date DATE, p_reference TEXT, p_description TEXT,
  p_is_opening_balance BOOLEAN, p_lines JSONB)
RETURNS UUID LANGUAGE plpgsql SECURITY DEFINER SET search_path = public AS $$
DECLARE
  v_uid UUID := public.acct_require(p_company_id, 'prepare');
  v_set public.accounting_settings; v_id UUID; v_line JSONB; v_n INT := 0; v_dr NUMERIC; v_cr NUMERIC; v_acc UUID;
BEGIN
  SELECT * INTO v_set FROM public.accounting_settings WHERE company_id = p_company_id;
  IF NOT FOUND THEN RAISE EXCEPTION 'Configure accounting (base currency) first'; END IF;
  IF p_entry_date IS NULL THEN RAISE EXCEPTION 'Entry date is required'; END IF;
  IF jsonb_typeof(p_lines) <> 'array' OR jsonb_array_length(p_lines) > 500 THEN RAISE EXCEPTION 'Invalid lines'; END IF;
  IF p_journal_id IS NULL THEN
    INSERT INTO public.journal_entries (company_id, entry_date, reference, description, currency, is_opening_balance, created_by)
    VALUES (p_company_id, p_entry_date, nullif(btrim(p_reference), ''), btrim(p_description), v_set.base_currency,
            coalesce(p_is_opening_balance, false), v_uid)
    RETURNING id INTO v_id;
  ELSE
    UPDATE public.journal_entries SET entry_date = p_entry_date, reference = nullif(btrim(p_reference), ''),
      description = btrim(p_description), is_opening_balance = coalesce(p_is_opening_balance, false)
     WHERE id = p_journal_id AND company_id = p_company_id AND status = 'draft' AND reversal_of_id IS NULL
    RETURNING id INTO v_id;
    IF v_id IS NULL THEN RAISE EXCEPTION 'Draft journal not found'; END IF;
    DELETE FROM public.journal_lines WHERE journal_entry_id = v_id;
  END IF;
  FOR v_line IN SELECT * FROM jsonb_array_elements(p_lines) LOOP
    v_n := v_n + 1;
    v_acc := (v_line->>'account_id')::uuid;
    IF NOT EXISTS (SELECT 1 FROM public.accounts WHERE id = v_acc AND company_id = p_company_id AND is_active) THEN
      RAISE EXCEPTION 'Line %: account not found or inactive', v_n;
    END IF;
    v_dr := public.acct_parse_amount(v_line->>'debit', v_set.currency_precision);
    v_cr := public.acct_parse_amount(v_line->>'credit', v_set.currency_precision);
    INSERT INTO public.journal_lines (company_id, journal_entry_id, line_number, account_id, description, debit, credit)
    VALUES (p_company_id, v_id, v_n, v_acc, nullif(btrim(v_line->>'description'), ''), v_dr, v_cr);
  END LOOP;
  PERFORM public.acct_log(p_company_id, 'journal', v_id, CASE WHEN p_journal_id IS NULL THEN 'draft_created' ELSE 'draft_updated' END,
    v_uid, jsonb_build_object('lines', v_n, 'opening_balance', coalesce(p_is_opening_balance, false)));
  RETURN v_id;
END $$;

-- Internal: approved -> posted with gapless per-company numbering; marks the original of a reversal.
CREATE OR REPLACE FUNCTION public.acct_post_internal(_company UUID, _journal UUID, _actor UUID) RETURNS void
LANGUAGE plpgsql SECURITY DEFINER SET search_path = public AS $$
DECLARE v_j public.journal_entries; v_num BIGINT; v_period UUID;
BEGIN
  SELECT * INTO v_j FROM public.journal_entries WHERE id = _journal AND company_id = _company FOR UPDATE;
  SELECT id INTO v_period FROM public.accounting_periods
   WHERE company_id = _company AND v_j.entry_date BETWEEN start_date AND end_date;
  IF v_period IS NULL THEN RAISE EXCEPTION 'No accounting period covers %', v_j.entry_date; END IF;
  UPDATE public.accounting_settings SET next_journal_number = next_journal_number + 1
   WHERE company_id = _company RETURNING next_journal_number - 1 INTO v_num;
  UPDATE public.journal_entries SET status = 'posted', period_id = v_period, posted_by = _actor, posted_at = now(),
         entry_number = 'JE-' || lpad(v_num::text, 6, '0')
   WHERE id = _journal;
  IF v_j.reversal_of_id IS NOT NULL THEN
    UPDATE public.journal_entries SET status = 'reversed', reversed_by_id = _journal
     WHERE id = v_j.reversal_of_id AND company_id = _company AND status = 'posted';
    IF NOT FOUND THEN RAISE EXCEPTION 'Original journal is no longer posted'; END IF;
  END IF;
  PERFORM public.acct_log(_company, 'journal', _journal, 'posted', _actor,
    jsonb_build_object('entry_number', 'JE-' || lpad(v_num::text, 6, '0'), 'reversal_of', v_j.reversal_of_id));
END $$;

-- p_action: submit | return | approve | post | delete
CREATE OR REPLACE FUNCTION public.acct_transition_journal(p_company_id UUID, p_journal_id UUID, p_action TEXT)
RETURNS void LANGUAGE plpgsql SECURITY DEFINER SET search_path = public AS $$
DECLARE
  v_uid UUID := public.acct_require(p_company_id, CASE WHEN p_action IN ('submit','delete') THEN 'prepare' ELSE 'control' END);
  v_j public.journal_entries; v_sep BOOLEAN;
BEGIN
  SELECT * INTO v_j FROM public.journal_entries WHERE id = p_journal_id AND company_id = p_company_id FOR UPDATE;
  IF NOT FOUND THEN RAISE EXCEPTION 'Journal not found'; END IF;
  SELECT require_separate_approver INTO v_sep FROM public.accounting_settings WHERE company_id = p_company_id;
  IF p_action = 'submit' THEN
    UPDATE public.journal_entries SET status = 'submitted', submitted_by = v_uid, submitted_at = now() WHERE id = p_journal_id;
  ELSIF p_action = 'return' THEN
    IF v_j.status NOT IN ('submitted','approved') THEN RAISE EXCEPTION 'Only submitted or approved journals can be returned'; END IF;
    UPDATE public.journal_entries SET status = 'draft', submitted_by = NULL, submitted_at = NULL,
           approved_by = NULL, approved_at = NULL WHERE id = p_journal_id;
  ELSIF p_action = 'approve' THEN
    IF coalesce(v_sep, false) AND v_uid IN (v_j.created_by, v_j.submitted_by) THEN
      RAISE EXCEPTION 'Company policy requires a different person to approve this journal';
    END IF;
    UPDATE public.journal_entries SET status = 'approved', approved_by = v_uid, approved_at = now() WHERE id = p_journal_id;
  ELSIF p_action = 'post' THEN
    IF v_j.status <> 'approved' THEN RAISE EXCEPTION 'Only approved journals can be posted'; END IF;
    PERFORM public.acct_post_internal(p_company_id, p_journal_id, v_uid);
    RETURN;
  ELSIF p_action = 'delete' THEN
    IF v_j.reversal_of_id IS NOT NULL THEN RAISE EXCEPTION 'Reversal journals cannot be deleted'; END IF;
    DELETE FROM public.journal_entries WHERE id = p_journal_id;
  ELSE
    RAISE EXCEPTION 'Unknown action';
  END IF;
  PERFORM public.acct_log(p_company_id, 'journal', p_journal_id, p_action, v_uid, jsonb_build_object('from', v_j.status));
END $$;

-- Reversal: a new journal with debits/credits swapped, linked both ways.
-- Policy: without require_separate_approver the admin's reversal request is
-- recorded as the approval and posted atomically (audited as 'reversal_self_approved').
-- With require_separate_approver it stays 'submitted' until another admin approves and posts;
-- the original is marked reversed only when the reversal posts.
CREATE OR REPLACE FUNCTION public.acct_reverse_journal(p_company_id UUID, p_journal_id UUID, p_reversal_date DATE, p_reason TEXT)
RETURNS UUID LANGUAGE plpgsql SECURITY DEFINER SET search_path = public AS $$
DECLARE v_uid UUID := public.acct_require(p_company_id, 'control'); v_j public.journal_entries; v_id UUID; v_sep BOOLEAN;
BEGIN
  IF length(btrim(coalesce(p_reason, ''))) < 3 THEN RAISE EXCEPTION 'A reversal reason is required'; END IF;
  SELECT * INTO v_j FROM public.journal_entries WHERE id = p_journal_id AND company_id = p_company_id FOR UPDATE;
  IF NOT FOUND OR v_j.status <> 'posted' THEN RAISE EXCEPTION 'Only posted journals can be reversed'; END IF;
  IF EXISTS (SELECT 1 FROM public.journal_entries WHERE reversal_of_id = p_journal_id) THEN
    RAISE EXCEPTION 'A reversal already exists for this journal';
  END IF;
  IF v_j.reversal_of_id IS NOT NULL THEN RAISE EXCEPTION 'Reversal journals cannot be reversed again'; END IF;
  SELECT require_separate_approver INTO v_sep FROM public.accounting_settings WHERE company_id = p_company_id;
  INSERT INTO public.journal_entries (company_id, entry_date, reference, description, currency, reversal_of_id, created_by)
  VALUES (p_company_id, coalesce(p_reversal_date, v_j.entry_date), v_j.entry_number,
          left('Reversal of ' || v_j.entry_number || ': ' || btrim(p_reason), 500), v_j.currency, p_journal_id, v_uid)
  RETURNING id INTO v_id;
  INSERT INTO public.journal_lines (company_id, journal_entry_id, line_number, account_id, description, debit, credit)
  SELECT p_company_id, v_id, line_number, account_id, description, credit, debit
    FROM public.journal_lines WHERE journal_entry_id = p_journal_id ORDER BY line_number;
  UPDATE public.journal_entries SET status = 'submitted', submitted_by = v_uid, submitted_at = now() WHERE id = v_id;
  PERFORM public.acct_log(p_company_id, 'journal', v_id, 'reversal_created', v_uid,
    jsonb_build_object('reversal_of', p_journal_id, 'reason', btrim(p_reason)));
  IF NOT coalesce(v_sep, false) THEN
    UPDATE public.journal_entries SET status = 'approved', approved_by = v_uid, approved_at = now() WHERE id = v_id;
    PERFORM public.acct_log(p_company_id, 'journal', v_id, 'reversal_self_approved', v_uid, '{}'::jsonb);
    PERFORM public.acct_post_internal(p_company_id, v_id, v_uid);
  END IF;
  RETURN v_id;
END $$;

-- ======================================================================= read RPCs (SECURITY INVOKER: RLS applies)
-- Balances count journals in status posted or reversed (a reversed original stays
-- in the ledger; its posted reversal offsets it).
CREATE OR REPLACE FUNCTION public.acct_trial_balance(p_company_id UUID, p_from DATE, p_to DATE)
RETURNS TABLE (account_id UUID, code TEXT, name TEXT, account_type public.account_type, normal_balance public.normal_balance,
               is_active BOOLEAN, opening_balance NUMERIC, period_debit NUMERIC, period_credit NUMERIC, closing_balance NUMERIC)
LANGUAGE plpgsql STABLE SECURITY INVOKER SET search_path = public AS $$
BEGIN
  PERFORM public.acct_require(p_company_id, 'read');
  IF p_to IS NULL OR (p_from IS NOT NULL AND p_from > p_to) THEN RAISE EXCEPTION 'Invalid date range'; END IF;
  RETURN QUERY
  WITH mv AS (
    SELECT l.account_id,
           coalesce(sum(l.debit - l.credit) FILTER (WHERE p_from IS NOT NULL AND j.entry_date < p_from), 0) AS opening,
           coalesce(sum(l.debit) FILTER (WHERE (p_from IS NULL OR j.entry_date >= p_from) AND j.entry_date <= p_to), 0) AS dr,
           coalesce(sum(l.credit) FILTER (WHERE (p_from IS NULL OR j.entry_date >= p_from) AND j.entry_date <= p_to), 0) AS cr
      FROM public.journal_lines l JOIN public.journal_entries j ON j.id = l.journal_entry_id
     WHERE l.company_id = p_company_id AND j.company_id = p_company_id
       AND j.status IN ('posted','reversed') AND j.entry_date <= p_to
     GROUP BY l.account_id)
  SELECT a.id, a.code, a.name, a.account_type, a.normal_balance, a.is_active,
         coalesce(mv.opening, 0), coalesce(mv.dr, 0), coalesce(mv.cr, 0),
         coalesce(mv.opening, 0) + coalesce(mv.dr, 0) - coalesce(mv.cr, 0)
    FROM public.accounts a LEFT JOIN mv ON mv.account_id = a.id
   WHERE a.company_id = p_company_id
   ORDER BY a.code;
END $$;
-- Signed balances are debit - credit for every account; the UI presents them on the normal side.

CREATE OR REPLACE FUNCTION public.acct_general_ledger(p_company_id UUID, p_account_id UUID, p_from DATE, p_to DATE)
RETURNS TABLE (row_kind TEXT, journal_entry_id UUID, entry_number TEXT, entry_date DATE, line_number INT,
               description TEXT, debit NUMERIC, credit NUMERIC, running_balance NUMERIC)
LANGUAGE plpgsql STABLE SECURITY INVOKER SET search_path = public AS $$
DECLARE v_open NUMERIC;
BEGIN
  PERFORM public.acct_require(p_company_id, 'read');
  IF p_from IS NULL OR p_to IS NULL OR p_from > p_to THEN RAISE EXCEPTION 'Invalid date range'; END IF;
  IF NOT EXISTS (SELECT 1 FROM public.accounts WHERE id = p_account_id AND company_id = p_company_id) THEN
    RAISE EXCEPTION 'Account not found';
  END IF;
  SELECT coalesce(sum(l.debit - l.credit), 0) INTO v_open
    FROM public.journal_lines l JOIN public.journal_entries j ON j.id = l.journal_entry_id
   WHERE l.account_id = p_account_id AND l.company_id = p_company_id
     AND j.status IN ('posted','reversed') AND j.entry_date < p_from;
  RETURN QUERY SELECT 'opening'::text, NULL::uuid, NULL::text, p_from, 0, 'Opening balance'::text, 0::numeric, 0::numeric, v_open;
  RETURN QUERY
  SELECT 'line'::text, j.id, j.entry_number, j.entry_date, l.line_number, coalesce(l.description, j.description),
         l.debit::numeric, l.credit::numeric,
         v_open + sum(l.debit - l.credit) OVER (ORDER BY j.entry_date, j.entry_number, l.line_number
                                                ROWS BETWEEN UNBOUNDED PRECEDING AND CURRENT ROW)
    FROM public.journal_lines l JOIN public.journal_entries j ON j.id = l.journal_entry_id
   WHERE l.account_id = p_account_id AND l.company_id = p_company_id
     AND j.status IN ('posted','reversed') AND j.entry_date BETWEEN p_from AND p_to
   ORDER BY j.entry_date, j.entry_number, l.line_number;
END $$;

-- ======================================================================= function privileges
REVOKE ALL ON FUNCTION public.acct_require(UUID, TEXT) FROM PUBLIC, anon;
GRANT EXECUTE ON FUNCTION public.acct_require(UUID, TEXT) TO authenticated, service_role;
REVOKE ALL ON FUNCTION public.acct_log(UUID, TEXT, UUID, TEXT, UUID, JSONB) FROM PUBLIC, anon, authenticated;
REVOKE ALL ON FUNCTION public.acct_post_internal(UUID, UUID, UUID) FROM PUBLIC, anon, authenticated;
REVOKE ALL ON FUNCTION public.acct_parse_amount(TEXT, INT) FROM PUBLIC, anon;
REVOKE ALL ON FUNCTION public.acct_journal_problem(UUID) FROM PUBLIC, anon, authenticated;
REVOKE ALL ON FUNCTION public.acct_trg_audit_append_only(), public.acct_trg_settings(), public.acct_trg_accounts(),
  public.acct_trg_fiscal_years(), public.acct_trg_periods(), public.acct_trg_journal(), public.acct_trg_journal_line()
  FROM PUBLIC, anon, authenticated;

REVOKE ALL ON FUNCTION public.acct_configure(UUID, TEXT, INT, BOOLEAN) FROM PUBLIC, anon;
REVOKE ALL ON FUNCTION public.acct_save_account(UUID, UUID, TEXT, TEXT, public.account_type, UUID, TEXT, BOOLEAN) FROM PUBLIC, anon;
REVOKE ALL ON FUNCTION public.acct_create_fiscal_year(UUID, TEXT, DATE, DATE) FROM PUBLIC, anon;
REVOKE ALL ON FUNCTION public.acct_set_period_status(UUID, UUID, public.period_status) FROM PUBLIC, anon;
REVOKE ALL ON FUNCTION public.acct_save_journal_draft(UUID, UUID, DATE, TEXT, TEXT, BOOLEAN, JSONB) FROM PUBLIC, anon;
REVOKE ALL ON FUNCTION public.acct_transition_journal(UUID, UUID, TEXT) FROM PUBLIC, anon;
REVOKE ALL ON FUNCTION public.acct_reverse_journal(UUID, UUID, DATE, TEXT) FROM PUBLIC, anon;
REVOKE ALL ON FUNCTION public.acct_trial_balance(UUID, DATE, DATE) FROM PUBLIC, anon;
REVOKE ALL ON FUNCTION public.acct_general_ledger(UUID, UUID, DATE, DATE) FROM PUBLIC, anon;
GRANT EXECUTE ON FUNCTION
  public.acct_configure(UUID, TEXT, INT, BOOLEAN),
  public.acct_save_account(UUID, UUID, TEXT, TEXT, public.account_type, UUID, TEXT, BOOLEAN),
  public.acct_create_fiscal_year(UUID, TEXT, DATE, DATE),
  public.acct_set_period_status(UUID, UUID, public.period_status),
  public.acct_save_journal_draft(UUID, UUID, DATE, TEXT, TEXT, BOOLEAN, JSONB),
  public.acct_transition_journal(UUID, UUID, TEXT),
  public.acct_reverse_journal(UUID, UUID, DATE, TEXT),
  public.acct_trial_balance(UUID, DATE, DATE),
  public.acct_general_ledger(UUID, UUID, DATE, DATE)
TO authenticated;
