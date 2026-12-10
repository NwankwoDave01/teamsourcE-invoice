import { readFileSync } from "node:fs";
import { resolve } from "node:path";
import { describe, expect, it } from "vitest";

const migrations = resolve(process.cwd(), "supabase/migrations");
const separation = readFileSync(resolve(migrations, "20261210095021_separate_nrs_accounting_payment_status.sql"), "utf8");
const matureWorker = readFileSync(resolve(migrations, "20261207102538_accounting_invoice_worker_qualified_retry_update.sql"), "utf8");
const manualRetry = readFileSync(resolve(migrations, "20261207102245_accounting_invoice_worker_retry_counter_and_manual_requeue.sql"), "utf8");
const roleGuard = readFileSync(resolve(migrations, "20261203075348_accounting_secure_workflows_milestone_2.sql"), "utf8");
const postingWorker = readFileSync(resolve(migrations, "20261207100037_accounting_invoice_posting_credit_note_and_location_security.sql"), "utf8");
const retryUi = readFileSync(resolve(process.cwd(), "src/components/accounting/InvoiceAccountingReconciliation.tsx"), "utf8");

const retryFunction = separation.slice(
  separation.indexOf("DROP FUNCTION IF EXISTS public.accounting_retry_invoice_posting"),
  separation.indexOf("REVOKE ALL ON FUNCTION public.accounting_retry_invoice_posting"),
);

describe("accounting invoice posting retry migration", () => {
  it("can replay the migration and explicitly replaces the void return type", () => {
    expect(separation).toContain("ADD COLUMN IF NOT EXISTS nrs_payment_status");
    expect(separation).toContain("ADD COLUMN IF NOT EXISTS accounting_reconciliation_status");
    expect(separation).toContain("DROP TRIGGER IF EXISTS");
    expect(retryFunction).toContain("DROP FUNCTION IF EXISTS public.accounting_retry_invoice_posting(uuid, uuid)");
    expect(retryFunction).toContain("CREATE FUNCTION public.accounting_retry_invoice_posting");
    expect(retryFunction).toMatch(/RETURNS jsonb[\s\S]*SECURITY DEFINER[\s\S]*SET search_path = ''/);
    expect(retryFunction).not.toMatch(/DROP FUNCTION[^;]*CASCADE/i);
  });

  it("leaves the mature pending worker, backoff, locking and dead-letter transitions intact", () => {
    expect(separation).not.toMatch(/CREATE OR REPLACE FUNCTION public\.accounting_process_pending_invoice_postings/i);
    expect(separation).not.toMatch(/DROP FUNCTION[^;]*accounting_process_pending_invoice_postings/i);
    expect(matureWorker).toContain("q.attempts<q.max_attempts");
    expect(matureWorker).toContain("q.next_attempt_at<=now()");
    expect(matureWorker).toContain("for update skip locked");
    expect(matureWorker).toContain("power(2,least(q.attempts,6))");
    expect(matureWorker).toContain("then 'dead_letter' else 'failed'");
    expect(matureWorker).toContain("if v_attempts=v_row.attempts then");
  });

  it("allows authorized company administrators and finance officers while rejecting staff", () => {
    expect(retryFunction).toContain("private.accounting_assert_access(p_company_id, false)");
    const guard = roleGuard.slice(
      roleGuard.indexOf("create or replace function private.accounting_assert_access"),
      roleGuard.indexOf("create or replace function private.accounting_audit"),
    );
    expect(guard).toContain("'company_admin'");
    expect(guard).toContain("'finance_officer'");
    expect(guard).toContain("'Accounting permission required'");
    expect(guard).not.toContain("'staff_user'");
    expect(separation).toContain("GRANT EXECUTE ON FUNCTION public.accounting_retry_invoice_posting(uuid, uuid) TO authenticated");
    expect(retryUi).toContain('roles.includes("company_admin") || roles.includes("finance_officer")');
    expect(retryUi).not.toContain('roles.includes("staff_user")');
  });

  it("offers failed and dead-letter jobs for retry and distinguishes queued from already-posted success", () => {
    expect(retryUi).toContain('posting?.status === "failed" || posting?.status === "dead_letter"');
    expect(retryUi).toContain("Accounting posting retry queued. The worker will process it.");
    expect(retryUi).toContain("The accounting journal was already posted; the queue is reconciled.");
  });

  it("requeues dead-letter jobs without resetting the retry history and appends an audit event", () => {
    expect(retryFunction).toContain("v_queue.status NOT IN ('failed', 'dead_letter')");
    expect(retryFunction).toContain("GREATEST(v_queue.max_attempts, v_queue.attempts + 1)");
    expect(retryFunction).toContain("max_attempts = v_next_max_attempts");
    expect(retryFunction).not.toMatch(/SET[\s\S]*?attempts\s*=\s*0/i);
    expect(retryFunction).toContain("'invoice_posting.manually_requeued'");
    expect(retryFunction).toContain("'previous_last_error', v_queue.last_error");
    expect(retryFunction).toContain("'status', 'queued'");
  });

  it("reconciles an existing invoice journal before requeueing and lets the worker record a failed attempt once", () => {
    expect(retryFunction).toContain("FOR UPDATE");
    expect(retryFunction).toContain("j.source_module = 'invoice'");
    expect(retryFunction).toContain("j.source_record_id = p_invoice_id");
    expect(retryFunction).toContain("'status', 'posted'");
    expect(retryFunction).not.toContain("accounting_process_invoice(");
    expect(postingWorker).toContain("attempts=attempts+1");
    expect(matureWorker).toContain("if v_attempts=v_row.attempts then");
    expect(manualRetry).toContain("'invoice_posting.manually_requeued'");
  });

  it("uses the deployed journal reversal column and never changes NRS status on accounting failure", () => {
    expect(separation).toContain("reversal_of_journal_id");
    expect(separation).not.toContain("reversal_of_id");
    expect(retryFunction).not.toMatch(/nrs_payment_status\s*=/i);
    expect(separation).toContain("SET accounting_reconciliation_status = v_reconciliation_status");
  });
});
