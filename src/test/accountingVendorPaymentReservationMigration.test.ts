import { readFileSync, readdirSync } from "node:fs";
import { resolve } from "node:path";
import { describe, expect, it } from "vitest";

const migrationFiles = readdirSync(resolve(process.cwd(), "supabase/migrations"))
  .filter((file) => /_accounting_vendor_payment_allocation_reservations\.sql$/.test(file));

if (migrationFiles.length !== 1) {
  throw new Error(`Expected exactly one vendor-payment reservation migration; found ${migrationFiles.length}.`);
}

const migration = readFileSync(
  resolve(process.cwd(), "supabase/migrations", migrationFiles[0]),
  "utf8",
);

function functionBody(name: string): string {
  const expression = new RegExp(
    `CREATE\\s+OR\\s+REPLACE\\s+FUNCTION\\s+public\\.${name}\\b[\\s\\S]*?AS\\s+\\$\\$([\\s\\S]*?)\\$\\$;`,
    "i",
  );
  return migration.match(expression)?.[1] ?? "";
}

const allocateBody = functionBody("accounting_allocate_vendor_payment");
const confirmBody = functionBody("accounting_confirm_vendor_payment");

describe("vendor payment allocation reservation migration", () => {
  it("keeps tenant authorization and locks the draft payment and vendor bill", () => {
    expect(allocateBody).toContain("private.accounting_assert_access(p_company_id, false)");
    expect(allocateBody).toMatch(/accounting_vendor_payments[\s\S]*?FOR UPDATE/i);
    expect(allocateBody).toMatch(/accounting_vendor_bills[\s\S]*?FOR UPDATE/i);
    expect(allocateBody).toContain("v_payment.status <> 'draft'");
  });

  it("reserves bill value across both draft and confirmed payments", () => {
    expect(allocateBody).toMatch(/p\.status\s+IN\s*\(\s*'draft'\s*,\s*'confirmed'\s*\)/i);
    expect(allocateBody).toContain("v_reserved + p_amount > v_bill.total");
    expect(allocateBody).toContain("v_allocated + p_amount > v_payment.amount");
  });

  it("locks bills in deterministic order and revalidates reservations at confirmation", () => {
    expect(confirmBody).toMatch(/ORDER BY b\.id\s+FOR UPDATE OF b/i);
    expect(confirmBody).toMatch(/p\.status\s+IN\s*\(\s*'draft'\s*,\s*'confirmed'\s*\)/i);
    expect(confirmBody).toContain("IF v_reserved > v_bill.total");
    expect(confirmBody).toContain("private.accounting_create_posted_journal");
  });

  it("retains the restricted RPC grants", () => {
    expect(migration).toMatch(/REVOKE ALL ON FUNCTION public\.accounting_allocate_vendor_payment\(uuid, uuid, uuid, numeric\)\s+FROM PUBLIC, anon/i);
    expect(migration).toMatch(/GRANT EXECUTE ON FUNCTION public\.accounting_allocate_vendor_payment\(uuid, uuid, uuid, numeric\)\s+TO authenticated, service_role/i);
    expect(migration).toMatch(/REVOKE ALL ON FUNCTION public\.accounting_confirm_vendor_payment\(uuid, uuid\)\s+FROM PUBLIC, anon/i);
    expect(migration).toMatch(/GRANT EXECUTE ON FUNCTION public\.accounting_confirm_vendor_payment\(uuid, uuid\)\s+TO authenticated, service_role/i);
  });
});
