import { readFileSync } from "node:fs";
import { resolve } from "node:path";
import { describe, expect, it } from "vitest";

const migration = readFileSync(
  resolve(process.cwd(), "supabase/migrations/20261217011544_accounting_invoice_stock_error_detail.sql"),
  "utf8",
);
const inventoryPage = readFileSync(
  resolve(process.cwd(), "src/pages/tenant/AccountingInventoryOpenings.tsx"),
  "utf8",
);
const postingHook = readFileSync(
  resolve(process.cwd(), "src/hooks/useInvoiceAccountingPosting.ts"),
  "utf8",
);

describe("invoice stock posting diagnostics and opening workflow", () => {
  it("preserves the protected invoice posting path and makes stock failures actionable", () => {
    expect(migration).toContain("private.accounting_assert_access(p_company_id, false)");
    expect(migration).toContain("FOR UPDATE");
    expect(migration).toContain("pg_advisory_xact_lock");
    expect(migration).toContain("public.accounting_inventory_movements");
    expect(migration).toContain("private.accounting_create_posted_journal");
    expect(migration).toContain("private.accounting_audit");
    expect(migration).toContain("Insufficient stock for % (SKU %): location %, required quantity %, available quantity %.");
    expect(migration).toContain("REVOKE ALL ON FUNCTION public.accounting_process_invoice(uuid, uuid) FROM PUBLIC, anon");
    expect(migration).toContain("GRANT EXECUTE ON FUNCTION public.accounting_process_invoice(uuid, uuid) TO authenticated, service_role");
    expect(migration).not.toMatch(/UPDATE\s+public\.invoices\s+SET\s+(?:payment_status|amount_paid)/i);
  });

  it("uses secured inventory-opening RPCs instead of writing movements or balances directly", () => {
    expect(inventoryPage).toContain('supabase.rpc("accounting_create_inventory_opening"');
    expect(inventoryPage).toContain('supabase.rpc("accounting_approve_inventory_opening"');
    expect(inventoryPage).toContain('supabase.rpc("accounting_post_inventory_opening"');
    expect(inventoryPage).not.toMatch(/\.from\("accounting_inventory_movements"\)\s*\.insert/i);
    expect(inventoryPage).not.toMatch(/\.from\("accounting_inventory_on_hand"\)\s*\.insert/i);
    expect(inventoryPage).toContain("An inventory opening cannot be future-dated.");
    expect(inventoryPage).toContain("opening stock must be effective on or before");
    expect(inventoryPage).toContain("Use the purchase/valuation record, not the invoice selling price.");
  });

  it("fails closed unless a posted invoice journal is confirmed", () => {
    expect(postingHook).toContain('.eq("source_module", "invoice")');
    expect(postingHook).toContain('.eq("status", "posted")');
    expect(postingHook).toContain("hasPostedJournal: Boolean(journalResult.data?.id)");
    expect(postingHook).toContain("if (queueResult.error) throw queueResult.error;");
    expect(postingHook).toContain("if (journalResult.error) throw journalResult.error;");
  });
});
