import { readFileSync } from "node:fs";
import { resolve } from "node:path";
import { describe, expect, it } from "vitest";

const migration = readFileSync(
  resolve(process.cwd(), "supabase/migrations/20261220083848_crm_phase3a_saved_view_favourites.sql"),
  "utf8",
);

describe("CRM Phase 3A saved-view preference migration", () => {
  it("allows legacy and nested saved-filter versions", () => {
    expect(migration).toMatch(/DROP CONSTRAINT IF EXISTS crm_saved_views_filters_check/i);
    expect(migration).toMatch(/filters ->> 'version'\) IN \('1', '2'\)/i);
  });

  it("stores favourites per user and enforces company-consistent view references", () => {
    expect(migration).toMatch(/CREATE TABLE public\.crm_saved_view_preferences/i);
    expect(migration).toMatch(/PRIMARY KEY \(company_id, user_id, saved_view_id\)/i);
    expect(migration).toMatch(/FOREIGN KEY \(company_id, saved_view_id\)[\s\S]*?REFERENCES public\.crm_saved_views\(company_id, id\)/i);
    expect(migration).toMatch(/ON DELETE CASCADE/i);
    expect(migration).toMatch(/crm_saved_view_preferences_view_fk_idx[\s\S]*?ON public\.crm_saved_view_preferences \(company_id, saved_view_id\)/i);
  });

  it("restricts preferences to the signed-in CRM member and preserves the MFA gate", () => {
    expect(migration).toMatch(/ALTER TABLE public\.crm_saved_view_preferences ENABLE ROW LEVEL SECURITY/i);
    expect(migration).toMatch(/user_id = \(SELECT auth\.uid\(\)\)/i);
    expect(migration).toMatch(/public\.crm_is_member\(company_id\)/i);
    expect(migration).toMatch(/private\.current_authenticated_session_is_active/i);
    expect(migration).toMatch(/private\.user_mfa_needs_aal2/i);
    expect(migration).toMatch(/REVOKE ALL PRIVILEGES ON TABLE public\.crm_saved_view_preferences FROM PUBLIC, anon, authenticated, service_role/i);
    expect(migration).toMatch(/GRANT SELECT, INSERT, DELETE ON TABLE public\.crm_saved_view_preferences TO authenticated, service_role/i);
    expect(migration).toMatch(/has_table_privilege\('anon'[\s\S]*?'MAINTAIN'/i);
    expect(migration).toMatch(/has_table_privilege\(_role[\s\S]*?'UPDATE'/i);
    expect(migration).not.toMatch(/GRANT UPDATE|GRANT ALL|SECURITY DEFINER/i);
  });
});
