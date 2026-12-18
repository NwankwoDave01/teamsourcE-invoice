import { readFileSync } from "node:fs";
import { resolve } from "node:path";
import { describe, expect, it } from "vitest";
import { CRM_MODULE_REGISTRY } from "@/lib/crm/filterRegistry";

const migration = readFileSync(
  resolve(process.cwd(), "supabase/migrations/20261218090506_crm_phase1_deal_metrics_view.sql"),
  "utf8",
);

describe("CRM Phase 1 database contract", () => {
  it("uses SECURITY INVOKER for every CRM projection view", () => {
    expect(migration.match(/with \(security_invoker = true\)/gi)).toHaveLength(4);
    expect(migration.toLowerCase()).not.toContain("security definer");
  });

  it("joins CRM related records within the same company", () => {
    expect(migration).toContain("customer.company_id = c.company_id");
    expect(migration).toContain("lead.company_id = a.company_id");
    expect(migration).toContain("contact.company_id = d.company_id");
  });

  it("grants authenticated read access only to the projections", () => {
    expect(migration).toContain("revoke all on public.crm_deal_pipeline_metrics from public, anon");
    expect(migration).toContain("grant select on public.crm_deal_pipeline_metrics to authenticated");
    expect(migration).toContain("revoke all on public.crm_contacts_search from public, anon");
    expect(migration).toContain("revoke all on public.crm_activities_search from public, anon");
    expect(migration).toContain("revoke all on public.crm_deals_search from public, anon");
  });

  it("searches related account and contact labels through the views", () => {
    expect(CRM_MODULE_REGISTRY.contacts.searchColumns).toContain("account_name");
    expect(CRM_MODULE_REGISTRY.activities.searchColumns).toContain("contact_name");
    expect(CRM_MODULE_REGISTRY.deals.searchColumns).toContain("account_name");
    expect(CRM_MODULE_REGISTRY.deals.searchColumns).toContain("contact_name");
  });
});
