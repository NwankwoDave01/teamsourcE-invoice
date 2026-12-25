import { readFileSync } from "node:fs";
import { resolve } from "node:path";
import { describe, expect, it } from "vitest";

const readProjectFile = (path: string) => readFileSync(resolve(process.cwd(), path), "utf8");
const migration = readProjectFile("supabase/migrations/20261215120000_crm_deals_pipelines.sql");

describe("CRM Phase 2 deals and pipelines migration contract", () => {
  it("creates tenant-scoped pipelines, stages, deals and immutable stage history", () => {
    expect(migration).toMatch(/CREATE TABLE IF NOT EXISTS public\.crm_pipelines[\s\S]*?company_id uuid NOT NULL REFERENCES public\.companies\(id\)/i);
    expect(migration).toMatch(/CREATE TABLE IF NOT EXISTS public\.crm_pipeline_stages[\s\S]*?FOREIGN KEY \(company_id, pipeline_id\)[\s\S]*?REFERENCES public\.crm_pipelines\(company_id, id\)/i);
    expect(migration).toMatch(/CREATE TABLE IF NOT EXISTS public\.crm_deals[\s\S]*?FOREIGN KEY \(company_id, account_id\)[\s\S]*?REFERENCES public\.customers\(company_id, id\)/i);
    expect(migration).toMatch(/FOREIGN KEY \(company_id, account_id, contact_id\)[\s\S]*?REFERENCES public\.crm_contacts\(company_id, customer_id, id\)/i);
    expect(migration).toMatch(/CREATE TABLE IF NOT EXISTS public\.crm_deal_stage_history[\s\S]*?FOREIGN KEY \(company_id, deal_id\)[\s\S]*?REFERENCES public\.crm_deals\(company_id, id\)/i);
    expect(migration).toMatch(/crm_pipeline_stages_one_won_key/i);
    expect(migration).toMatch(/crm_pipeline_stages_one_lost_key/i);
    expect(migration).toMatch(/crm_pipeline_stages_won_probability check \(not is_won or probability = 100\)/i);
    expect(migration).toMatch(/crm_pipeline_stages_lost_probability check \(not is_lost or probability = 0\)/i);
  });

  it("seeds a default pipeline and standard sales stages per company", () => {
    expect(migration).toMatch(/FUNCTION public\.crm_ensure_default_pipeline[\s\S]*?ON CONFLICT \(company_id\) WHERE is_default AND is_active DO NOTHING/i);
    expect(migration).toMatch(/AFTER INSERT ON public\.companies[\s\S]*?crm_seed_company_sales_pipeline/i);
    expect(migration).toMatch(/'Qualification'[\s\S]*?'Needs Analysis'[\s\S]*?'Proposal'[\s\S]*?'Negotiation'[\s\S]*?'Closed Won'[\s\S]*?'Closed Lost'/i);
  });

  it("restricts pipeline administration and deal visibility by active tenant role", () => {
    expect(migration).toMatch(/crm_pipelines_admin_insert[\s\S]*?crm_is_company_admin\(company_id\)/i);
    expect(migration).toMatch(/crm_pipeline_stages_admin_insert[\s\S]*?crm_is_company_admin\(company_id\)/i);
    expect(migration).toMatch(/FUNCTION public\.crm_set_default_pipeline[\s\S]*?crm_is_company_admin\(_company_id\)/i);
    expect(migration).toMatch(/FUNCTION public\.crm_reorder_pipeline_stages[\s\S]*?crm_is_company_admin\(_company_id\)/i);
    expect(migration).toMatch(/FUNCTION public\.crm_can_read_deal[\s\S]*?crm_is_company_admin\(_company_id\)[\s\S]*?crm_is_finance_officer\(_company_id\)[\s\S]*?crm_is_staff_user\(_company_id\)/i);
    expect(migration).toMatch(/FUNCTION public\.crm_can_manage_deal[\s\S]*?crm_is_company_admin\(_company_id\)[\s\S]*?crm_is_staff_user\(_company_id\)/i);
    expect(migration).toMatch(/ur\.role IN \('company_admin'::public\.app_role, 'staff_user'::public\.app_role\)/i);
    expect(migration).toMatch(/crm_deals_select_roles[\s\S]*?crm_can_read_deal\(company_id, owner_id\)/i);
    expect(migration).toMatch(/crm_deals_insert_roles[\s\S]*?created_by = auth\.uid\(\)[\s\S]*?crm_can_manage_deal[\s\S]*?company_members[\s\S]*?user_roles/i);
    expect(migration).toMatch(/crm_deals_update_roles[\s\S]*?USING \(public\.crm_can_manage_deal/i);
  });

  it("requires an active MFA-verified session for CRM data and privileged operations", () => {
    expect(migration).toMatch(/AS RESTRICTIVE FOR ALL TO authenticated[\s\S]*?current_authenticated_session_is_active[\s\S]*?user_mfa_needs_aal2[\s\S]*?'aal2'/i);
    for (const fn of ["crm_create_pipeline", "crm_set_default_pipeline", "crm_reorder_pipeline_stages", "crm_move_deal_stage"]) {
      const functionIndex = migration.toLowerCase().indexOf(`function public.${fn}`);
      expect(functionIndex).toBeGreaterThanOrEqual(0);
      const definitionEnd = migration.indexOf("$$;", functionIndex);
      expect(definitionEnd).toBeGreaterThan(functionIndex);
      const definition = migration.slice(functionIndex, definitionEnd + 3);
      expect(definition).toMatch(/current_authenticated_session_is_active\(auth\.uid\(\)\)/i);
      expect(definition).toMatch(/user_mfa_needs_aal2\(auth\.uid\(\)\)/i);
    }
  });

  it("validates stage transitions and captures loss reasons in the corresponding history row", () => {
    expect(migration).toMatch(/FUNCTION public\.crm_move_deal_stage[\s\S]*?crm_can_manage_deal\(_deal\.company_id, _deal\.owner_id\)/i);
    expect(migration).toMatch(/_target\.pipeline_id = _deal\.pipeline_id|s\.pipeline_id = _deal\.pipeline_id/i);
    expect(migration).toMatch(/length\(_reason\) < 3/i);
    expect(migration).toMatch(/length\(_reason\) > 2000/i);
    expect(migration).toMatch(/set_config\('tsflow\.crm_deal_stage_change_reason',[\s\S]*?true\)/i);
    expect(migration).toMatch(/current_setting\('tsflow\.crm_deal_stage_change_reason', true\)/i);
    expect(migration).toMatch(/set_config\('tsflow\.crm_deal_stage_change_reason', '', true\)/i);
    expect(migration).toMatch(/values \(new\.company_id, new\.id, old\.stage_id, new\.stage_id, auth\.uid\(\), _reason\)/i);
    expect(migration).not.toMatch(/UPDATE public\.crm_deal_stage_history\s+SET change_reason/i);
  });

  it("keeps stage transitions and stage history writes out of direct client grants", () => {
    expect(migration).toMatch(/GRANT UPDATE \(name, probability\) ON public\.crm_pipeline_stages TO authenticated/i);
    expect(migration).toMatch(/GRANT UPDATE \(account_id, contact_id, title, description, amount, currency, owner_id, expected_close_date\)\s+ON public\.crm_deals TO authenticated/i);
    expect(migration).not.toMatch(/GRANT UPDATE \([^)]*stage_id[^)]*\)\s+ON public\.crm_deals/i);
    expect(migration).not.toMatch(/GRANT INSERT[^;]*ON public\.crm_deal_stage_history/i);
    expect(migration).toMatch(/REVOKE ALL ON FUNCTION public\.crm_move_deal_stage\(uuid, uuid, text\) FROM public, anon/i);
    expect(migration).toMatch(/GRANT EXECUTE ON FUNCTION public\.crm_move_deal_stage\(uuid, uuid, text\) TO authenticated/i);
  });

  it("shows pipeline navigation to Company Admins and CRM pipeline managers", () => {
    const app = readProjectFile("src/App.tsx");
    const protectedRoute = readProjectFile("src/components/auth/ProtectedRoute.tsx");
    const nav = readProjectFile("src/components/crm/CrmNavigation.tsx");
    const sidebar = readProjectFile("src/components/shell/TenantSidebar.tsx");
    const dealsPage = readProjectFile("src/pages/tenant/crm/CrmDeals.tsx");
    expect(app).toMatch(/<Route element=\{<ProtectedRoute requireCrmAccess \/>\}>[\s\S]*?path="crm\/deals"[\s\S]*?path="crm\/pipelines"/);
    expect(protectedRoute).toMatch(/requireCrmAccess[\s\S]*?roles\.includes\("finance_officer"\)/);
    expect(nav).toMatch(/useCrmAccess/);
    expect(nav).toMatch(/canManagePipelines = Boolean\(crmAccess\.data\?\.canManagePipelines\)/);
    // The sidebar and Setup link to Pipelines behind the same permission.
    expect(nav).toMatch(/useCrmAccess/);
    expect(nav).toMatch(/canManagePipelines \? \[\{ label: "Pipelines", to: "\/app\/crm\/pipelines"/);
    expect(sidebar).toMatch(/canManagePipelines && !canOpenSetup \? \[\{ title: "Pipelines", url: "\/app\/crm\/pipelines"/);
    expect(sidebar).toMatch(/canManagePipelines = Boolean\(crmAccess\?\.canManagePipelines\)/);
    expect(readProjectFile("src/lib/crm/setupCatalog.ts")).toMatch(/to: "\/app\/crm\/pipelines"[^\n]*allowed: \(a\) => a\.canManagePipelines/);
    expect(dealsPage).toContain('useCrmAssignmentTargets("crm.deals.assign"');
    expect(dealsPage).toContain("assignmentTargets.data ?? []");
    const pipelinesPage = readProjectFile("src/pages/tenant/crm/CrmPipelines.tsx");
    expect(pipelinesPage).toMatch(/disabled=\{!canManage \|\| stage\.is_won \|\| stage\.is_lost\}/);
    expect(pipelinesPage).toContain("Pipeline configuration requires CRM pipeline-management access.");
    const pipelineControls = readProjectFile("src/components/crm/CrmPipelineExperienceControls.tsx");
    expect(pipelineControls).toContain("CRM pipeline-management access is required to manage stage requirements.");
    expect(pipelinesPage).not.toContain("Only a company administrator");
    expect(pipelineControls).not.toContain("Only a company administrator");
  });

  it("reports open, weighted, won and lost value plus closed-deal win rate", () => {
    const dealsPage = readProjectFile("src/pages/tenant/crm/CrmDeals.tsx");
    expect(dealsPage).toMatch(/const metricRows = pipelineMetricsQuery\.data \?\? \[\]/);
    expect(dealsPage).toMatch(/const openRows = metricRows\.filter/);
    expect(dealsPage).toMatch(/const wonRows = metricRows\.filter/);
    expect(dealsPage).toMatch(/const lostRows = metricRows\.filter/);
    expect(dealsPage).toMatch(/const weightedForecastLabel = currencyTotals\(openRows/);
    expect(dealsPage).toMatch(/const lostValueLabel = currencyTotals\(lostRows/);
    expect(dealsPage).toMatch(/const winRateLabel = closedDeals/);
    expect(dealsPage).toMatch(/const dateMetrics = dateMetricsQuery\.data/);
    expect(dealsPage).toMatch(/dateMetrics\.overdue/);
    expect(dealsPage).toMatch(/dateMetrics\.closeSoon/);
    expect(dealsPage).toMatch(/Stage distribution/);
    expect(dealsPage).toMatch(/Lost value/);
    expect(dealsPage).toMatch(/Win rate/);
    expect(dealsPage).toMatch(/stats\.lost/);
  });
});
