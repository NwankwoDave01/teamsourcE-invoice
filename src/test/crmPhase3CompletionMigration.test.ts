import { readFileSync } from "node:fs";
import { resolve } from "node:path";
import { describe, expect, it } from "vitest";

const migration = readFileSync(
  resolve(process.cwd(), "supabase/migrations/20261220092155_crm_phase3_activity_filters_and_bulk_actions.sql"),
  "utf8",
);

describe("CRM Phase 3 activity filters and bulk action migration", () => {
  it("uses caller privileges for all activity-aware search views", () => {
    expect(migration.match(/WITH \(security_invoker = true\)/gi)).toHaveLength(3);
    expect(migration).toMatch(/to_regclass\('public\.crm_leads_search'\)/i);
    expect(migration).toMatch(/THEN 'CREATE VIEW '[\s\S]*?ELSE 'CREATE OR REPLACE VIEW '/i);
    expect(migration).toMatch(/activity\.company_id = lead\.company_id[\s\S]*?activity\.lead_id = lead\.id/i);
    expect(migration).toMatch(/activity\.company_id = c\.company_id[\s\S]*?activity\.contact_id = c\.id/i);
    expect(migration).toMatch(/activity\.company_id = d\.company_id[\s\S]*?activity\.deal_id = d\.id/i);
    expect(migration).toMatch(/crm_activities_company_lead_due_created_idx/i);
    expect(migration).toMatch(/crm_activities_company_contact_due_created_idx/i);
    expect(migration).toMatch(/crm_activities_company_deal_due_created_idx/i);
  });

  it("includes useful open, overdue, next-due and last-activity facets", () => {
    expect(migration.match(/COALESCE\(activity_summary\.related_activity_count, 0\)::integer AS related_activity_count/g)).toHaveLength(3);
    expect(migration.match(/COALESCE\(activity_summary\.open_activity_count, 0\)::integer AS open_activity_count/g)).toHaveLength(3);
    expect(migration.match(/count\(\*\) FILTER \(WHERE activity\.completed_at IS NULL\)::integer AS open_activity_count/g)).toHaveLength(3);
    expect(migration.match(/COALESCE\(activity_summary\.overdue_activity_count, 0\)::integer AS overdue_activity_count/g)).toHaveLength(3);
    expect(migration.match(/count\(\*\) FILTER \(\s*WHERE activity\.completed_at IS NULL\s+AND activity\.due_at IS NOT NULL\s+AND activity\.due_at < statement_timestamp\(\)\s*\)::integer AS overdue_activity_count/g)).toHaveLength(3);
    expect(migration.match(/AS next_activity_due_at/g)).toHaveLength(3);
    expect(migration.match(/AS last_activity_at/g)).toHaveLength(3);
    expect(migration.match(/AS last_activity_type/g)).toHaveLength(3);
  });

  it("keeps bulk functions invoker-secured, bounded and grant-restricted", () => {
    expect(migration.match(/LANGUAGE plpgsql\s+SECURITY INVOKER/gi)).toHaveLength(3);
    expect(migration).toMatch(/cardinality\(_ids\) > 50/g);
    expect(migration).toMatch(/REVOKE ALL ON FUNCTION public\.crm_bulk_update_leads[\s\S]*?FROM PUBLIC, anon/i);
    expect(migration).toMatch(/REVOKE ALL ON FUNCTION public\.crm_bulk_assign_deals[\s\S]*?FROM PUBLIC, anon/i);
    expect(migration).toMatch(/REVOKE ALL ON FUNCTION public\.crm_bulk_move_deals_stage[\s\S]*?FROM PUBLIC, anon/i);
    expect(migration).toMatch(/GRANT EXECUTE ON FUNCTION public\.crm_bulk_update_leads[\s\S]*?TO authenticated/i);
    expect(migration).toMatch(/GRANT EXECUTE ON FUNCTION public\.crm_bulk_assign_deals[\s\S]*?TO authenticated/i);
    expect(migration).toMatch(/GRANT EXECUTE ON FUNCTION public\.crm_bulk_move_deals_stage[\s\S]*?TO authenticated/i);
    expect(migration).not.toMatch(/SECURITY DEFINER/i);
    expect(migration).toMatch(/has_table_privilege\('anon'[\s\S]*?activity-aware CRM search view/i);
    expect(migration).toMatch(/has_function_privilege\('anon'[\s\S]*?CRM bulk RPC/i);
    expect(migration).toMatch(/p\.prosecdef[\s\S]*?search_path=""/i);
  });

  it("prevents conversion bypass and unsafe bulk stage transitions", () => {
    expect(migration).toMatch(/'Unqualified'\) THEN[\s\S]*?Conversion must use the lead conversion workflow/i);
    expect(migration).toMatch(/Only a company administrator can bulk reassign deals/i);
    expect(migration).toMatch(/Only a company administrator can bulk assign leads/i);
    expect(migration).toMatch(/OR _stage_won OR _stage_lost/i);
    expect(migration).toMatch(/Closed Won\/Lost deals must be reopened individually/i);
    expect(migration).toMatch(/required_fields[\s\S]*?checklist_items/i);
    expect(migration).toMatch(/PERFORM public\.crm_move_deal_stage\(/i);
  });
});
