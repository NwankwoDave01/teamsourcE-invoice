import { readFileSync } from "node:fs";
import { resolve } from "node:path";
import { describe, expect, it } from "vitest";

const migration = readFileSync(
  resolve(process.cwd(), "supabase/migrations/20261210095021_separate_nrs_accounting_payment_status.sql"),
  "utf8",
);

describe("NRS and accounting payment state separation migration", () => {
  it("stores NRS status separately and flags PAID until authoritative confirmed posted allocations cover the total", () => {
    expect(migration).toContain("ADD COLUMN IF NOT EXISTS nrs_payment_status text NOT NULL DEFAULT 'PENDING'");
    expect(migration).toContain("ADD COLUMN IF NOT EXISTS accounting_reconciliation_status text NOT NULL DEFAULT 'not_required'");
    expect(migration).toContain("CHECK (nrs_payment_status IN ('PENDING', 'PAID', 'REJECTED'))");
    expect(migration).toContain("p.status = 'confirmed'");
    expect(migration).toContain("j.status = 'posted'");
    expect(migration).toContain("private.sync_invoice_accounting_reconciliation_from_journal");
    expect(migration).toContain("v_confirmed_journaled_amount >= v_total THEN 'reconciled'");
  });

  it("keeps accounting triggers and reconciliation updates from changing NRS status", () => {
    const recalc = migration.slice(
      migration.indexOf("CREATE OR REPLACE FUNCTION private.recalculate_invoice_accounting_reconciliation"),
      migration.indexOf("CREATE OR REPLACE FUNCTION private.sync_invoice_accounting_reconciliation_from_invoice"),
    );
    expect(recalc).toContain("SET accounting_reconciliation_status = v_reconciliation_status");
    expect(recalc).not.toMatch(/SET[^;]*nrs_payment_status/is);
    expect(migration).toContain("AFTER UPDATE OF status, reversal_of_journal_id ON public.accounting_journal_entries");
    expect(migration).toContain("NEW.reversal_of_journal_id IS NOT DISTINCT FROM OLD.reversal_of_journal_id");
    expect(migration).not.toContain("reversal_of_id");
    expect(migration).toContain("NRS payment status cannot change after submission begins");
    expect(migration).toContain("accounting_reconciliation_status = v_reconciliation_status");
    expect(migration).toContain("nrs_payment_status = COALESCE(NULLIF(upper(trim(p_header->>'nrs_payment_status'))");
  });

  it("does not fabricate payment records or journals from NRS Paid", () => {
    expect(migration).not.toMatch(/INSERT\s+INTO\s+public\.accounting_customer_payments/is);
    expect(migration).not.toMatch(/INSERT\s+INTO\s+public\.accounting_customer_payment_allocations/is);
    expect(migration).not.toMatch(/accounting_create_posted_journal/is);
  });

  it("delegates failure attempts and backoff to the existing worker", () => {
    expect(migration).toContain("public.accounting_retry_invoice_posting(p_company_id uuid, p_invoice_id uuid)");
    expect(migration).toContain("v_uid := private.accounting_assert_access(p_company_id, false)");
    expect(migration).toContain("RETURN jsonb_build_object('ok', false, 'status'");
    expect(migration).not.toMatch(/CREATE OR REPLACE FUNCTION public\.accounting_process_pending_invoice_postings/i);
  });
});
