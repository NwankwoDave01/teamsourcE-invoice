import { readFileSync } from "node:fs";
import { resolve } from "node:path";
import { describe, expect, it } from "vitest";
import { escapePostgrestOrValue } from "@/hooks/useCrmLookups";

const phase5 = readFileSync(
  resolve(process.cwd(), "supabase/migrations/20261225100000_crm_phase5_defect_fixes_and_saved_views.sql"),
  "utf8",
);
const phase6 = readFileSync(
  resolve(process.cwd(), "supabase/migrations/20261225101000_crm_phase6_notes_attachments_preferences_and_reports.sql"),
  "utf8",
);
const phase7 = readFileSync(
  resolve(process.cwd(), "supabase/migrations/20261225102000_crm_phase7_automation_process_data_devhub.sql"),
  "utf8",
);
const setupPage = readFileSync(resolve(process.cwd(), "src/pages/tenant/crm/CrmSetup.tsx"), "utf8");
const appTsx = readFileSync(resolve(process.cwd(), "src/App.tsx"), "utf8");

describe("TS-Flow Enterprise CRM Phase 5–7 migrations", () => {
  it("keeps invoicing, NRS, accounting, and auth tables untouched", () => {
    for (const sql of [phase5, phase6, phase7]) {
      expect(sql).not.toMatch(/ALTER\s+TABLE\s+public\.(invoices|customers|user_roles|companies)/i);
      expect(sql).not.toMatch(/DROP\s+TABLE\s+public\.(invoices|customers|user_roles|companies)/i);
      expect(sql).not.toMatch(/ALTER\s+TYPE\s+public\.app_role/i);
    }
  });

  it("includes D2, D3, and D4 fixes in Phase 5 migration", () => {
    // D2: team-scope check on _current_owner
    expect(phase5).toContain("cur.user_id = _current_owner");
    expect(phase5).toContain("current_in_team");
    // D3: allow unassigning leads/contacts while keeping deals owner required
    expect(phase5).toContain("_permission IN ('crm.leads.assign', 'crm.contacts.assign')");
    // D4: shared saved views management helper
    expect(phase5).toContain("CREATE OR REPLACE FUNCTION public.crm_can_manage_shared_views");
    expect(phase5).toContain("public.crm_can_manage_shared_views(company_id)");
  });

  it("uses SECURITY INVOKER on bulk, search, facet, dashboard, and report RPCs", () => {
    const invokerFns = [
      "crm_bulk_update_contacts",
      "crm_bulk_update_activities",
      "crm_global_search",
      "crm_get_module_facet_counts",
      "crm_dashboard_summary",
      "crm_analytics_report",
    ];
    for (const fn of invokerFns) {
      const combined = `${phase5}\n${phase6}`;
      const start = combined.indexOf(`CREATE OR REPLACE FUNCTION public.${fn}`);
      expect(start).toBeGreaterThan(-1);
      const snippet = combined.slice(start, start + 450);
      expect(snippet).toMatch(/SECURITY\s+INVOKER/i);
    }
  });

  it("enables RLS and restrictive tsflow_mfa_aal2_gate on all new Phase 6 & 7 tables", () => {
    const phase6Tables = [
      "crm_account_profiles",
      "crm_notes",
      "crm_attachments",
      "crm_user_preferences",
      "crm_saved_reports",
    ];
    for (const table of phase6Tables) {
      expect(phase6).toContain(`'${table}'`);
    }
    expect(phase6).toContain("ENABLE ROW LEVEL SECURITY");
    expect(phase6).toContain("CREATE POLICY tsflow_mfa_aal2_gate ON public.%I AS RESTRICTIVE");

    const phase7Tables = [
      "crm_in_app_notifications",
      "crm_workflows",
      "crm_workflow_runs",
      "crm_assignment_rules",
      "crm_scoring_rules",
      "crm_approval_processes",
      "crm_approval_requests",
      "crm_import_jobs",
      "crm_recycle_bin",
      "crm_retention_policies",
      "crm_webhooks",
      "crm_webhook_deliveries",
      "crm_api_tokens",
      "crm_org_variables",
      "crm_webforms",
      "crm_channel_connections",
    ];
    for (const table of phase7Tables) {
      expect(phase7).toContain(`'${table}'`);
    }
    expect(phase7).toContain("ENABLE ROW LEVEL SECURITY");
    expect(phase7).toContain("CREATE POLICY tsflow_mfa_aal2_gate ON public.%I AS RESTRICTIVE");
  });

  it("hides secret_hash and token_hash via explicit column-level SELECT grants", () => {
    const webhookGrant = phase7.slice(
      phase7.indexOf("ON TABLE public.crm_webhooks TO authenticated;") - 160,
      phase7.indexOf("ON TABLE public.crm_webhooks TO authenticated;"),
    );
    expect(webhookGrant).toContain("GRANT SELECT (");
    expect(webhookGrant).not.toContain("secret_hash");

    const tokenGrant = phase7.slice(
      phase7.indexOf("ON TABLE public.crm_api_tokens TO authenticated;") - 160,
      phase7.indexOf("ON TABLE public.crm_api_tokens TO authenticated;"),
    );
    expect(tokenGrant).toContain("GRANT SELECT (");
    expect(tokenGrant).not.toContain("token_hash");
  });

  it("removes window.prompt and window.confirm from CrmSetup (D6) and mounts new CRM routes", () => {
    expect(setupPage).not.toContain("window.prompt");
    expect(setupPage).not.toContain("window.confirm");
    expect(setupPage).toContain("Number.MAX_SAFE_INTEGER");
    expect(setupPage).toContain("FIELD_KEY_REGEX");
    expect(appTsx).toContain('path="crm/accounts"');
    expect(appTsx).toContain('path="crm/accounts/:id"');
    expect(appTsx).toContain('path="crm/reports"');
    expect(appTsx).toContain('path="crm/automation"');
  });

  it("escapes PostgREST OR filter values safely (D8)", () => {
    const escaped = escapePostgrestOrValue('Acme, "LLC" (Lagos)\\HQ');
    expect(escaped.startsWith('"')).toBe(true);
    expect(escaped.endsWith('"')).toBe(true);
    expect(escaped).toContain('\\"LLC\\"');
    expect(escaped).toContain("\\\\HQ");
  });
});
