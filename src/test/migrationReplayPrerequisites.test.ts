import { readFileSync } from "node:fs";
import { resolve } from "node:path";
import { describe, expect, it } from "vitest";

const invoiceTypeMigration = readFileSync(
  resolve(process.cwd(), "supabase/migrations/20261022140000_correct_invoice_type_codes.sql"),
  "utf8",
);
const privateGuardMigration = readFileSync(
  resolve(process.cwd(), "supabase/migrations/20261028084022_vapt_phase1_guard_invoice_compliance_state.sql"),
  "utf8",
);
const authorizationMigration = readFileSync(
  resolve(process.cwd(), "supabase/migrations/20261029124136_vapt_bind_authorization_helpers_to_caller.sql"),
  "utf8",
);

describe("clean migration replay prerequisites", () => {
  it("wraps invoice table locking and type conversion in one transaction", () => {
    expect(invoiceTypeMigration).toMatch(/^BEGIN;[\s\S]*LOCK TABLE public\.invoices[\s\S]*COMMIT;\s*$/i);
  });

  it("creates and locks down the private schema before defining its trigger function", () => {
    const schemaPosition = privateGuardMigration.indexOf("CREATE SCHEMA IF NOT EXISTS private;");
    const revokePosition = privateGuardMigration.indexOf(
      "REVOKE ALL ON SCHEMA private FROM PUBLIC, anon, authenticated;",
    );
    const functionPosition = privateGuardMigration.indexOf(
      "CREATE OR REPLACE FUNCTION private.guard_invoice_compliance_state()",
    );

    expect(schemaPosition).toBeGreaterThanOrEqual(0);
    expect(revokePosition).toBeGreaterThan(schemaPosition);
    expect(functionPosition).toBeGreaterThan(revokePosition);
  });

  it("does not revoke execute on trigger functions absent from the migration chain", () => {
    expect(authorizationMigration).not.toMatch(/REVOKE ALL ON FUNCTION public\.rls_auto_enable\(\)/);
    expect(authorizationMigration).not.toMatch(/REVOKE ALL ON FUNCTION public\.set_nrs_taxpayer_credentials_updated_at\(\)/);
    expect(authorizationMigration).toContain(
      "REVOKE ALL ON FUNCTION public.handle_new_user() FROM PUBLIC, anon, authenticated;",
    );
    expect(authorizationMigration).toContain(
      "REVOKE ALL ON FUNCTION public.touch_updated_at() FROM PUBLIC, anon, authenticated;",
    );
  });
});
