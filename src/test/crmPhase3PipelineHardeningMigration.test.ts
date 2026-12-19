import { readFileSync } from "node:fs";
import { resolve } from "node:path";
import { describe, expect, it } from "vitest";

const migration = readFileSync(
  resolve(process.cwd(), "supabase/migrations/20261219222555_crm_phase3_pipeline_rls_initplan_and_fk_indexes.sql"),
  "utf8",
);

describe("CRM Phase 3 pipeline hardening migration contract", () => {
  it("keeps the board-preference MFA gate restrictive and statement-scoped", () => {
    expect(migration).toMatch(/ALTER POLICY crm_pipeline_board_preferences_mfa_gate/i);
    expect(migration).toMatch(/ALTER POLICY crm_pipeline_board_preferences_mfa_gate[\s\S]*?USING \([\s\S]*?\)\s+WITH CHECK \(/i);
    expect(migration).toMatch(/\(SELECT private\.current_authenticated_session_is_active\(\(SELECT auth\.uid\(\)\)\)\)/i);
    expect(migration).toMatch(/\(SELECT private\.user_mfa_needs_aal2\(\(SELECT auth\.uid\(\)\)\)\)/i);
  });

  it("keeps the stage-requirements MFA gate restrictive and statement-scoped", () => {
    expect(migration).toMatch(/ALTER POLICY crm_pipeline_stage_requirements_mfa_gate/i);
    expect(migration).toMatch(/ALTER POLICY crm_pipeline_stage_requirements_mfa_gate[\s\S]*?USING \([\s\S]*?\)\s+WITH CHECK \(/i);
    expect(migration).toMatch(/private\.current_authenticated_session_is_active/i);
    expect(migration).toMatch(/private\.user_mfa_needs_aal2/i);
    expect(migration).toMatch(/auth\.jwt\(\)\s*->>\s*'aal'/i);
  });

  it("adds the composite index for the stage-requirements tenant and pipeline foreign keys", () => {
    expect(migration).toMatch(/CREATE INDEX IF NOT EXISTS crm_pipeline_stage_requirements_scope_idx\s+ON public\.crm_pipeline_stage_requirements \(company_id, pipeline_id, stage_id\)/i);
    expect(migration).not.toMatch(/DROP TABLE|TRUNCATE|DELETE FROM/i);
  });
});