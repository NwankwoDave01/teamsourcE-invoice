import { readFileSync } from "node:fs";
import { resolve } from "node:path";
import { describe, expect, it } from "vitest";

const migration = readFileSync(
  resolve(process.cwd(), "supabase/migrations/20261210085802_fix_accounting_invoice_inventory_location_selection.sql"),
  "utf8",
);

describe("accounting invoice posting worker migration", () => {
  it("selects a deterministic UUID without min(uuid) and preserves the default-or-sole-location policy", () => {
    expect(migration).not.toMatch(/min\s*\(\s*il\.id\s*\)/i);
    expect(migration).toMatch(/array_agg\(il\.id\s+order by il\.id\).*having count\(\*\)=1/i);
    expect(migration).toMatch(/where il\.company_id=p_company_id and il\.is_active and il\.is_default limit 1/i);
  });

  it("locks the invoice and returns an existing posting before creating journal or stock entries", () => {
    const lockIndex = migration.indexOf("for update;");
    const existingJournalIndex = migration.indexOf("source_module='invoice' and source_record_id=p_invoice_id");
    const inventoryInsertIndex = migration.indexOf("insert into public.accounting_inventory_movements");
    const journalCreateIndex = migration.indexOf("private.accounting_create_posted_journal");

    expect(lockIndex).toBeGreaterThan(-1);
    expect(existingJournalIndex).toBeGreaterThan(lockIndex);
    expect(inventoryInsertIndex).toBeGreaterThan(existingJournalIndex);
    expect(journalCreateIndex).toBeGreaterThan(inventoryInsertIndex);
    expect(migration).toContain("update public.accounting_invoice_posting_queue set status='posted'");
  });
});
