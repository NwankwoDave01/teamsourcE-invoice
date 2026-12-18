import { readFileSync } from "node:fs";
import { resolve } from "node:path";
import { describe, expect, it } from "vitest";

const migration = readFileSync(
  resolve(process.cwd(), "supabase/migrations/20261218190000_crm_phase3b_pipeline_experience.sql"),
  "utf8",
);

describe("CRM Phase 3B pipeline experience migration contract", () => {
  it("derives current-stage age from existing immutable stage history", () => {
    expect(migration).toMatch(/CREATE OR REPLACE VIEW public\.crm_deal_stage_ageing\s+WITH \(security_invoker = true\)/i);
    expect(migration).toMatch(/history\.to_stage_id = deal\.stage_id/i);
    expect(migration).toMatch(/history\.company_id = deal\.company_id/i);
    expect(migration).toMatch(/COALESCE\(last_stage_change\.changed_at, deal\.created_at\)/i);
    expect(migration).toMatch(/CREATE OR REPLACE VIEW public\.crm_deal_stage_ageing_metrics\s+WITH \(security_invoker = true\)/i);
    expect(migration).toMatch(/crm_deal_stage_history_current_stage_idx[\s\S]*?changed_at DESC, id DESC/i);
    expect(migration).not.toMatch(/ALTER TABLE public\.crm_deals\s+ADD COLUMN[^;]*(stage_entered|stage_age)/i);
  });

  it("persists personal board layouts and keeps stage rules company-admin managed", () => {
    expect(migration).toMatch(/CREATE TABLE IF NOT EXISTS public\.crm_pipeline_board_preferences/i);
    expect(migration).toMatch(/UNIQUE \(company_id, pipeline_id, user_id\)/i);
    expect(migration).toMatch(/cardinality\(card_fields\) BETWEEN 1 AND 8/i);
    expect(migration).toMatch(/user_id = \(SELECT auth\.uid\(\)\)/i);
    expect(migration).toMatch(/CREATE TABLE IF NOT EXISTS public\.crm_pipeline_stage_requirements/i);
    expect(migration).toMatch(/FOREIGN KEY \(company_id, pipeline_id\) REFERENCES public\.crm_pipelines\(company_id, id\)/i);
    expect(migration).toMatch(/FOREIGN KEY \(company_id, pipeline_id, stage_id\) REFERENCES public\.crm_pipeline_stages\(company_id, pipeline_id, id\)/i);
    expect(migration).toMatch(/cardinality\(NEW\.required_fields\) > 3/i);
    expect(migration).toMatch(/jsonb_array_length\(checklist_items\) <= 10/i);
    expect(migration).toMatch(/crm_pipeline_stage_requirements_admin_insert[\s\S]*?crm_is_company_admin/i);
    expect(migration).toMatch(/AS RESTRICTIVE FOR ALL TO authenticated/i);
    expect(migration).toMatch(/private\.current_authenticated_session_is_active/i);
    expect(migration).toMatch(/private\.user_mfa_needs_aal2/i);
    expect(migration).toMatch(/REVOKE ALL ON TABLE public\.crm_pipeline_board_preferences FROM PUBLIC, anon/i);
    expect(migration).toMatch(/REVOKE ALL ON TABLE public\.crm_pipeline_stage_requirements FROM PUBLIC, anon/i);
    expect(migration).toMatch(/REVOKE ALL ON FUNCTION public\.crm_validate_pipeline_stage_requirements\(\) FROM PUBLIC, anon, authenticated/i);
    expect(migration).toMatch(/GRANT SELECT, INSERT, UPDATE, DELETE ON TABLE public\.crm_pipeline_stage_requirements TO authenticated, service_role/i);
  });

  it("enforces required fields and checklist completion inside the stage RPC", () => {
    expect(migration).toMatch(/DROP FUNCTION IF EXISTS public\.crm_move_deal_stage\(uuid, uuid, text\)/i);
    expect(migration).toMatch(/CREATE FUNCTION public\.crm_move_deal_stage\([\s\S]*?p_completed_checklist_keys text\[\]/i);
    expect(migration).toMatch(/public\.crm_can_manage_deal/i);
    expect(migration).toMatch(/private\.user_mfa_needs_aal2/i);
    expect(migration).toMatch(/Complete the required deal field/i);
    expect(migration).toMatch(/Complete every required checklist item/i);
    expect(migration).toMatch(/requirement\.pipeline_id = _deal\.pipeline_id[\s\S]*?FOR SHARE/i);
    expect(migration).toMatch(/transition_checklist/i);
    expect(migration).toMatch(/length\(_reason\) < 3/i);
    expect(migration).toMatch(/GRANT EXECUTE ON FUNCTION public\.crm_move_deal_stage\(uuid, uuid, text, text\[\]\) TO authenticated, service_role/i);
    expect(migration).toMatch(/SET search_path TO ''/i);
  });

  it("preserves and extends the unified deal timeline with immutable checklist snapshots", () => {
    expect(migration).toMatch(/CREATE OR REPLACE VIEW public\.crm_deal_timeline\s+WITH \(security_invoker = true\)/i);
    expect(migration).toMatch(/NULL::jsonb AS transition_checklist/i);
    expect(migration).toMatch(/history\.transition_checklist/i);
  });

  it("extends the existing Phase 3A deals search view without changing tenant scope", () => {
    expect(migration).toMatch(/CREATE OR REPLACE VIEW public\.crm_deals_search\s+WITH \(security_invoker = true\)/i);
    expect(migration).toMatch(/ageing\.stage_entered_at/i);
    expect(migration).toMatch(/ageing\.stage_age_days/i);
    expect(migration).toMatch(/REVOKE ALL ON TABLE public\.crm_deal_stage_ageing FROM PUBLIC, anon/i);
    expect(migration).toMatch(/GRANT SELECT ON TABLE public\.crm_deal_stage_ageing_metrics TO authenticated, service_role/i);
    expect(migration).toMatch(/ageing\.company_id = d\.company_id/i);
    expect(migration).toMatch(/ageing\.stage_id = d\.stage_id/i);
    expect(migration).toMatch(/NOTIFY pgrst, 'reload schema'/i);
  });
});
