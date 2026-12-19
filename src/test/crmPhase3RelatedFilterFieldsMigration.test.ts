import { readFileSync } from "node:fs";
import { resolve } from "node:path";
import { describe, expect, it } from "vitest";

const migration = readFileSync(
  resolve(process.cwd(), "supabase/migrations/20261219222235_crm_phase3_related_filter_fields.sql"),
  "utf8",
);

describe("CRM Phase 3 related-record filter migration contract", () => {
  it("keeps all three CRM search views caller-scoped", () => {
    expect(migration).toMatch(/CREATE OR REPLACE VIEW public\.crm_contacts_search\s+WITH \(security_invoker = true\)/i);
    expect(migration).toMatch(/CREATE OR REPLACE VIEW public\.crm_deals_search\s+WITH \(security_invoker = true\)/i);
    expect(migration).toMatch(/CREATE OR REPLACE VIEW public\.crm_activities_search\s+WITH \(security_invoker = true\)/i);
    expect(migration).not.toMatch(/SECURITY DEFINER/i);
  });

  it("joins related records within the same company", () => {
    const companyScopedJoins = migration.match(/company_id = (?:c|d|activity)\.company_id/gi) ?? [];
    expect(companyScopedJoins.length).toBeGreaterThanOrEqual(7);
    expect(migration).toMatch(/customer\.city AS account_city/i);
    expect(migration).toMatch(/contact\.email AS contact_email/i);
    expect(migration).toMatch(/lead\.email AS lead_email/i);
    expect(migration).toMatch(/customer\.state AS customer_state/i);
    expect(migration).toMatch(/customer\.status::text AS account_status/i);
    expect(migration).toMatch(/customer\.buyer_type::text AS account_buyer_type/i);
    expect(migration).toMatch(/customer\.lga AS account_lga/i);
    expect(migration).toMatch(/customer\.country_code AS account_country_code/i);
    expect(migration).toMatch(/customer\.status::text AS customer_status/i);
    expect(migration).toMatch(/customer\.buyer_type::text AS customer_buyer_type/i);
  });

  it("adds supporting tenant-aware indexes without changing RLS or policies", () => {
    expect(migration).toMatch(/customers_company_city_idx[\s\S]*?ON public\.customers \(company_id, city\)/i);
    expect(migration).toMatch(/customers_company_state_idx[\s\S]*?ON public\.customers \(company_id, state\)/i);
    expect(migration).not.toMatch(/CREATE POLICY|DROP POLICY|DISABLE ROW LEVEL SECURITY|ENABLE ROW LEVEL SECURITY/i);
  });
});