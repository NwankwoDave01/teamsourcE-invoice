-- Phase 2.1 accounting foundation hardening
-- Keep the existing accounting data model and RPC workflows intact.
-- Views must honor caller RLS policies (PostgreSQL 15+).
ALTER VIEW public.accounting_general_ledger SET (security_invoker = true);
ALTER VIEW public.accounting_trial_balance SET (security_invoker = true);

-- Cover accounting foreign keys to prevent parent-row changes/deletes from
-- requiring full scans as tenant data grows.
CREATE INDEX IF NOT EXISTS accounting_audit_log_actor_idx
  ON public.accounting_audit_log (actor_id);
CREATE INDEX IF NOT EXISTS accounting_coa_created_by_idx
  ON public.accounting_chart_of_accounts (created_by);
CREATE INDEX IF NOT EXISTS accounting_fiscal_years_created_by_idx
  ON public.accounting_fiscal_years (created_by);
CREATE INDEX IF NOT EXISTS accounting_journal_entries_approved_by_idx
  ON public.accounting_journal_entries (approved_by);
CREATE INDEX IF NOT EXISTS accounting_journal_entries_created_by_idx
  ON public.accounting_journal_entries (created_by);
CREATE INDEX IF NOT EXISTS accounting_journal_entries_period_idx
  ON public.accounting_journal_entries (company_id, period_id);
CREATE INDEX IF NOT EXISTS accounting_journal_entries_posted_by_idx
  ON public.accounting_journal_entries (posted_by);
CREATE INDEX IF NOT EXISTS accounting_journal_entries_submitted_by_idx
  ON public.accounting_journal_entries (submitted_by);
CREATE INDEX IF NOT EXISTS accounting_periods_created_by_idx
  ON public.accounting_periods (created_by);
CREATE INDEX IF NOT EXISTS accounting_periods_fiscal_year_idx
  ON public.accounting_periods (company_id, fiscal_year_id);
CREATE INDEX IF NOT EXISTS accounting_settings_created_by_idx
  ON public.accounting_settings (created_by);
CREATE INDEX IF NOT EXISTS accounting_settings_updated_by_idx
  ON public.accounting_settings (updated_by);

COMMENT ON VIEW public.accounting_general_ledger IS
  'Posted accounting ledger lines; security_invoker ensures tenant RLS applies.';
COMMENT ON VIEW public.accounting_trial_balance IS
  'Posted-only trial balance; security_invoker ensures tenant RLS applies.';;
