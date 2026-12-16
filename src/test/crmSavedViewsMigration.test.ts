import { readFileSync } from "node:fs";
import { resolve } from "node:path";
import { describe, expect, it } from "vitest";

const sql = readFileSync(
  resolve(process.cwd(), "supabase/migrations/20261216100000_crm_saved_views.sql"),
  "utf8"
);

describe("crm_saved_views migration security & RLS", () => {
  it("enforces module_key, visibility, and versioned JSON constraints", () => {
    expect(sql).toContain("module_key IN ('leads', 'contacts', 'deals', 'activities')");
    expect(sql).toContain("visibility IN ('personal', 'shared')");
    expect(sql).toContain("(filters ->> 'version') = '1'");
  });

  it("enforces active session, MFA AAL2 gate, and revokes anon/public access", () => {
    expect(sql).toContain("REVOKE ALL ON public.crm_saved_views FROM PUBLIC, anon;");
    expect(sql).toContain("CREATE POLICY tsflow_mfa_aal2_gate ON public.crm_saved_views");
    expect(sql).toContain("private.user_mfa_needs_aal2(auth.uid())");
  });

  it("isolates personal views to owner and restricts shared view management to company_admin", () => {
    expect(sql).toContain("(visibility = 'personal' AND created_by = auth.uid())");
    expect(sql).toContain("(visibility = 'shared' AND public.crm_is_company_admin(company_id))");
    expect(sql).toContain("company_id cannot be changed on crm_saved_views");
    expect(sql).toContain("created_by cannot be changed on crm_saved_views");
  });
});
