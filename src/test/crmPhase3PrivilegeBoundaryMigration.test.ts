import { readFileSync } from "node:fs";
import { resolve } from "node:path";
import { describe, expect, it } from "vitest";

const migration = readFileSync(
  resolve(process.cwd(), "supabase/migrations/20261219224829_crm_phase3_acl_and_timestamp_boundaries.sql"),
  "utf8",
);

describe("CRM Phase 3 privilege-boundary migration contract", () => {
  it("replaces broad table grants with explicit CRUD privileges", () => {
    expect(migration).toMatch(/REVOKE ALL PRIVILEGES ON TABLE[\s\S]*?crm_pipeline_board_preferences[\s\S]*?crm_pipeline_stage_requirements[\s\S]*?FROM PUBLIC, anon, authenticated, service_role/i);
    expect(migration).toMatch(/GRANT SELECT, INSERT, UPDATE, DELETE ON TABLE[\s\S]*?TO authenticated, service_role/i);
  });

  it("makes all Phase 3 search and ageing views read-only", () => {
    expect(migration).toMatch(/REVOKE ALL PRIVILEGES ON TABLE[\s\S]*?crm_contacts_search[\s\S]*?crm_deal_stage_ageing_metrics[\s\S]*?FROM PUBLIC, anon, authenticated, service_role/i);
    expect(migration).toMatch(/GRANT SELECT ON TABLE[\s\S]*?crm_contacts_search[\s\S]*?crm_deal_stage_ageing_metrics[\s\S]*?TO authenticated, service_role/i);
  });

  it("asserts that excess and anonymous privileges are absent at migration time", () => {
    for (const privilege of ["TRUNCATE", "REFERENCES", "TRIGGER", "MAINTAIN"]) {
      expect(migration).toContain(`'${privilege}'`);
    }
    expect(migration).toMatch(/has_table_privilege\('anon'/i);
    expect(migration).not.toMatch(/DROP TABLE|TRUNCATE TABLE|DELETE FROM/i);
  });
});
