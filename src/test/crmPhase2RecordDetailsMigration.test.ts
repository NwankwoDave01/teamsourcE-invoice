import { readFileSync } from "node:fs";
import { resolve } from "node:path";
import { describe, expect, it } from "vitest";

const readProjectFile = (path: string) => readFileSync(resolve(process.cwd(), path), "utf8");
const migration = readProjectFile("supabase/migrations/20261218140000_crm_phase2_record_details.sql");
const contactsMigration = readProjectFile("supabase/migrations/20261215104344_crm_contacts_relationship_foundation.sql");

describe("CRM Phase 2 record details migration contract", () => {
  it("links activities to deals using a company and account-aware foreign key", () => {
    expect(migration).toMatch(/ADD COLUMN deal_id uuid/i);
    expect(migration).toMatch(/FOREIGN KEY \(company_id, deal_id, customer_id\)[\s\S]*?REFERENCES public\.crm_deals \(company_id, id, account_id\)/i);
    expect(migration).toMatch(/crm_activities_company_deal_created_idx/i);
    expect(migration).toMatch(/crm_activities_company_lead_open_due_idx/i);
    expect(migration).toMatch(/crm_activities_company_deal_open_due_idx/i);
    expect(migration).toMatch(/crm_activities_one_subject CHECK/i);
    expect(contactsMigration).toMatch(/FOREIGN KEY \(company_id, customer_id, contact_id\)[\s\S]*?REFERENCES public\.crm_contacts\(company_id, customer_id, id\)/i);
  });

  it("preserves role-scoped CRM access and extends access only through the linked deal", () => {
    expect(migration).toMatch(/crm_activities_select_role_scoped[\s\S]*?crm_can_read_deal\(deal\.company_id, deal\.owner_id\)/i);
    expect(migration).toMatch(/crm_activities_insert_role_scoped[\s\S]*?crm_can_read_deal\(deal\.company_id, deal\.owner_id\)/i);
    expect(migration).toMatch(/crm_activities_update_role_scoped[\s\S]*?crm_can_manage_deal\(deal\.company_id, deal\.owner_id\)/i);
    expect(migration).toMatch(/contact_id IS NOT NULL AND deal_id IS NULL/i);
    expect(migration).toMatch(/GRANT INSERT \(deal_id\) ON public\.crm_activities TO authenticated/i);
    expect(migration).toMatch(/CREATE TRIGGER crm_activities_prevent_deal_reparent/i);
    expect(migration).not.toMatch(/DROP POLICY IF EXISTS tsflow_mfa_aal2_gate/i);
  });

  it("exposes caller-scoped activity search and a unified chronological deal timeline", () => {
    expect(migration).toMatch(/CREATE OR REPLACE VIEW public\.crm_activities_search\s+WITH \(security_invoker = true\)/i);
    expect(migration).toMatch(/activity\.deal_id[\s\S]*?deal\.title AS deal_title/i);
    expect(migration).toMatch(/CREATE OR REPLACE VIEW public\.crm_deal_timeline\s+WITH \(security_invoker = true\)/i);
    expect(migration).toMatch(/UNION ALL[\s\S]*?FROM public\.crm_deal_stage_history AS history/i);
    expect(migration).toMatch(/GRANT SELECT ON public\.crm_deal_timeline TO authenticated/i);
  });

  it("adds tenant-protected lead and deal detail routes and typed deal links", () => {
    const app = readProjectFile("src/App.tsx");
    const schema = readProjectFile("src/integrations/supabase/appSchema.ts");
    const activities = readProjectFile("src/hooks/useCrm.ts");
    const dealDetails = readProjectFile("src/pages/tenant/crm/CrmDealDetails.tsx");
    expect(app).toMatch(/path="crm\/leads\/:id" element=\{<CrmLeadDetails \/>\}/);
    expect(app).toMatch(/path="crm\/deals\/:id" element=\{<CrmDealDetails \/>\}/);
    expect(schema).toMatch(/deal_id: string \| null/);
    expect(schema).toMatch(/crm_deal_timeline: ViewDef<CrmDealTimelineRow>/);
    expect(activities).toMatch(/deal_id: input\.deal_id \?\? null/);
    expect(dealDetails).toMatch(/assignableMembers\.length > 0 \? \{ owner_id: draft\.owner_id \} : \{\}/);
    expect(dealDetails).toMatch(/assignableMembers\.map/);
  });
});
