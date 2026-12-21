import { readFileSync } from "node:fs";
import { resolve } from "node:path";
import { describe, expect, it } from "vitest";

const migration = readFileSync(resolve(process.cwd(), "supabase/migrations/20261221120000_crm_phase4_access_control_setup.sql"), "utf8");
const setup = readFileSync(resolve(process.cwd(), "src/pages/tenant/crm/CrmSetup.tsx"), "utf8");
const schema = readFileSync(resolve(process.cwd(), "src/integrations/supabase/appSchema.ts"), "utf8");
const accessHook = readFileSync(resolve(process.cwd(), "src/hooks/useCrmAccess.ts"), "utf8");
const pipelinePage = readFileSync(resolve(process.cwd(), "src/pages/tenant/crm/CrmPipelines.tsx"), "utf8");
const pipelineRequirementsMigration = readFileSync(resolve(process.cwd(), "supabase/migrations/20261219222251_crm_phase3b_pipeline_experience.sql"), "utf8");
const customRecordsPage = readFileSync(resolve(process.cwd(), "src/pages/tenant/crm/CrmCustomRecords.tsx"), "utf8");
const app = readFileSync(resolve(process.cwd(), "src/App.tsx"), "utf8");
const profiles = ["crm_admin", "sales_manager", "sales_rep", "sales_support", "crm_viewer"];

describe("CRM Phase 4 access control", () => {
  it("keeps CRM profiles separate from company roles and defines a fixed CRM-only permission catalogue", () => {
    for (const profile of ["crm_admin", "sales_manager", "sales_rep", "sales_support", "crm_viewer"]) expect(migration).toContain(profile);
    expect(migration).toContain("CREATE TABLE public.crm_profile_assignments");
    expect(migration).toContain("CREATE TABLE public.crm_profile_permissions");
    expect(migration).not.toMatch(/ALTER TYPE public\.app_role|ALTER TABLE public\.user_roles/i);
    expect(migration).toContain("crm_assign_profile_bundle");
    expect(migration).toContain("SELECT DISTINCT _company_id,_user_id,p.profile,p.module_key,p.scope,v_actor");
    expect(migration).toContain("'pipelines','settings','custom_modules'" );
    expect(migration).toContain("crm_revoke_profile_bundle");
    expect(migration).toContain("_user_id=v_actor");
    expect(migration).toContain("Target must be an active member of this company");
    const granted = [...migration.matchAll(/\('([a-z_]+)','[^']+','(crm\.[a-z_.]+)','(own|team|company)'\)/g)]
      .reduce((map, match) => map.set(match[1], [...(map.get(match[1]) ?? []), `${match[2]}:${match[3]}`]), new Map<string, string[]>());
    for (const profile of profiles) expect(granted.get(profile)?.length).toBeGreaterThan(0);
    expect(new Set(profiles.map((profile) => (granted.get(profile) ?? []).sort().join("|"))).size).toBe(profiles.length);
    expect(granted.get("sales_rep")?.every((permission) => permission.endsWith(":own"))).toBe(true);
    expect(granted.get("crm_viewer")?.every((permission) => permission.endsWith(":company") && (permission.includes(".read:") || permission.startsWith("crm.access:")))).toBe(true);
  });

  it("applies tenant and MFA gates to CRM access, assignments, and custom metadata", () => {
    for (const table of ["crm_profile_assignments", "crm_teams", "crm_team_members", "crm_custom_modules", "crm_custom_fields", "crm_layouts", "crm_custom_records"]) {
      expect(migration).toMatch(new RegExp(`ALTER TABLE public\\.${table} ENABLE ROW LEVEL SECURITY`, "i"));
    }
    expect(migration).toContain("CREATE POLICY tsflow_mfa_aal2_gate ON public.%I AS RESTRICTIVE");
    expect(migration).toContain("private.current_authenticated_session_is_active");
    expect(migration).toContain("private.user_mfa_needs_aal2");
    expect(migration).toContain("public.crm_has_permission(company_id,'crm.custom_records.write',owner_id)");
    expect(migration).toContain("company cannot be changed");
    expect(migration).toContain("Custom record owner must be an active member of this company");
    expect(migration).toContain("crm_guard_custom_record_owner");
    expect(migration).toContain("USING (public.crm_has_permission(company_id,'crm.custom_records.write',owner_id))");
    expect(migration).toMatch(/AND NOT \(CASE f\.field_type[\s\S]*?WHEN 'date' THEN[\s\S]*?pg_input_is_valid\(v#>>'\{\}','date'\)[\s\S]*?END\)/i);
    expect(migration).not.toContain("(v#>>'{}')::date");
    const recordValidator = migration.slice(migration.indexOf("CREATE OR REPLACE FUNCTION public.crm_validate_custom_record()"), migration.indexOf("CREATE TRIGGER crm_custom_record_validate"));
    expect(recordValidator).toContain("crm_custom_fields field_def WHERE field_def.company_id=NEW.company_id");
    expect(recordValidator).not.toContain("crm_custom_fields f WHERE f.company_id=NEW.company_id");
    expect(migration).toContain("The title key is reserved for the record title");
    expect(migration).toContain("Record title is required and must be at most 160 characters");
    expect(migration).toContain("Existing records do not satisfy this required field");
  });

  it("provides persisted setup workflows behind an explicit setup route guard", () => {
    expect(app).toMatch(/ProtectedRoute requireCrmSettings[\s\S]*?path="crm\/setup"/);
    expect(setup).toContain("crm_assign_profile_bundle");
    expect(setup).toContain("crm_revoke_profile_bundle");
    expect(setup).toContain("crm_custom_modules");
    expect(setup).toContain("crm_custom_fields");
    expect(setup).toContain("crm_layouts");
    expect(setup).toContain("crm_custom_records");
    expect(setup).not.toContain("created_by: user?.id");
    expect(setup).not.toContain("updated_by: user?.id");
    expect(customRecordsPage).toContain("crm_custom_records");
    expect(customRecordsPage).toContain("update({ values })");
    expect(app).toMatch(/path="crm\/custom-modules" element=\{<CrmCustomRecords \/>\}/);
  });

  it("enforces CRM write scope for lead, contact, and deal inserts and updates while retaining legacy role paths", () => {
    for (const [table, helper] of [["leads", "crm_can_manage_lead"], ["contacts", "crm_can_manage_contact"], ["deals", "crm_can_manage_deal"]]) {
      expect(migration).toMatch(new RegExp(`CREATE POLICY crm_${table}_insert_[\\s\\S]*?WITH CHECK[\\s\\S]*?public\\.${helper}\\(`, "i"));
      expect(migration).toMatch(new RegExp(`CREATE POLICY crm_${table}_update_[\\s\\S]*?USING[\\s\\S]*?public\\.${helper}\\([\\s\\S]*?WITH CHECK[\\s\\S]*?public\\.${helper}\\(`, "i"));
    }
    expect(migration).toContain("public.crm_is_staff_user(company_id)");
    expect(migration).toContain("public.crm_is_finance_officer(company_id)");
    expect(migration).toContain("public.crm_is_company_admin(company_id)");
    expect(migration).toContain("m.status='Active'" );
  });

  it("requires activity permission and a same-tenant accessible linked lead or contact for CRM profiles", () => {
    expect(migration).toMatch(/CREATE POLICY crm_activities_select_role_scoped[\s\S]*?crm\.activities\.read[\s\S]*?crm\.leads\.read[\s\S]*?crm\.contacts\.read/i);
    expect(migration).toMatch(/CREATE POLICY crm_activities_insert_role_scoped[\s\S]*?crm\.activities\.write[\s\S]*?crm\.leads\.read[\s\S]*?crm\.contacts\.read/i);
    expect(migration).toMatch(/CREATE POLICY crm_activities_update_role_scoped[\s\S]*?crm\.activities\.write[\s\S]*?crm\.leads\.read[\s\S]*?crm\.contacts\.read/i);
    expect(migration).toContain("c.company_id=crm_activities.company_id AND c.customer_id=crm_activities.customer_id");
    expect(migration).toContain("m.company_id=crm_activities.company_id AND m.user_id=crm_activities.assigned_user_id AND m.status='Active'");
  });

  it("uses one profile assignment authorization contract for individual and bundle calls", () => {
    expect(migration).toMatch(/CREATE OR REPLACE FUNCTION public\.crm_assign_profile\([\s\S]*?PERFORM public\.crm_assert_profile_assignment_allowed/);
    expect(migration).toMatch(/CREATE OR REPLACE FUNCTION public\.crm_assign_profile_bundle\([\s\S]*?PERFORM public\.crm_assert_profile_assignment_allowed/);
    expect(migration).toContain("IF NOT v_admin AND (_profile='crm_admin' OR _scope='company') THEN");
    expect(migration).toContain("Target must be an active member of this company");
  });

  it("adds CRM pipeline management and enforces it in RLS and security-definer pipeline RPCs", () => {
    expect(migration).toContain("('crm_admin','pipelines','crm.pipelines.manage','company')");
    expect(migration).toMatch(/CREATE POLICY crm_pipelines_admin_insert[\s\S]*?crm\.pipelines\.manage/i);
    expect(migration).toMatch(/CREATE POLICY crm_pipelines_admin_update[\s\S]*?crm\.pipelines\.manage/i);
    expect(migration).toMatch(/CREATE POLICY crm_pipeline_stages_admin_insert[\s\S]*?crm\.pipelines\.manage/i);
    expect(migration).toMatch(/CREATE POLICY crm_pipeline_stages_admin_update[\s\S]*?crm\.pipelines\.manage/i);
    expect(migration).toMatch(/CREATE OR REPLACE FUNCTION public\.crm_create_pipeline[\s\S]*?crm\.pipelines\.manage/);
    expect(migration).toMatch(/CREATE OR REPLACE FUNCTION public\.crm_set_default_pipeline[\s\S]*?crm\.pipelines\.manage/);
    expect(migration).toMatch(/CREATE OR REPLACE FUNCTION public\.crm_reorder_pipeline_stages[\s\S]*?crm\.pipelines\.manage/);
    expect(accessHook).toContain('"crm.pipelines.manage"');
    expect(pipelinePage).toContain("crmAccess.data?.canManagePipelines");
  });

  it("scopes member listing to an explicit authorized company in SQL and the frontend RPC", () => {
    expect(migration).toMatch(/CREATE FUNCTION public\.crm_list_members\(_company_id UUID\)/);
    expect(migration).toMatch(/actor\.company_id=_company_id AND actor\.user_id=auth\.uid\(\) AND actor\.status='Active'/);
    expect(migration).toMatch(/crm_is_company_admin\(_company_id\) OR public\.crm_has_permission\(_company_id,'crm\.profiles\.manage',NULL\)/);
    expect(setup).toContain('rpc("crm_list_members", { _company_id: companyId! })');
    expect(schema).toContain("crm_list_members: { Args: { _company_id: string }");
  });

  it("checks active same-company membership before granting record assignment, including to company admins", () => {
    const assignmentFunction = migration.slice(migration.lastIndexOf("CREATE OR REPLACE FUNCTION public.crm_can_assign_record"));
    expect(assignmentFunction).toMatch(/_new_owner IS NOT NULL[\s\S]*?target\.company_id=_company_id AND target\.user_id=_new_owner AND target\.status='Active'[\s\S]*?crm_is_company_admin/);
    expect(migration).toContain("CRM record assignment is not permitted");
    expect(migration).toContain("Custom record owner must be an active member of this company");
  });

  it("limits team scope to records whose owner shares a CRM team with the actor", () => {
    const permissionFunction = migration.slice(migration.indexOf("CREATE OR REPLACE FUNCTION public.crm_has_permission"), migration.indexOf("CREATE OR REPLACE FUNCTION public.crm_assign_profile"));
    expect(permissionFunction).toMatch(/a\.scope='team'[\s\S]*?crm_team_members mine JOIN public\.crm_team_members theirs[\s\S]*?theirs\.team_id=mine\.team_id[\s\S]*?theirs\.user_id=_record_user_id/);
    expect(migration).toMatch(/a\.scope='team'[\s\S]*?crm_team_members mine JOIN public\.crm_team_members target[\s\S]*?target\.team_id=mine\.team_id[\s\S]*?target\.user_id=_new_owner/);
  });

  it("keeps CRM grants within the fixed CRM catalogue and does not mutate company-role authorization", () => {
    expect(migration).toContain("CHECK (permission_key ~ '^crm(\\.[a-z_]+)+$')");
    expect(migration).not.toMatch(/ALTER TYPE public\.app_role|ALTER TABLE public\.user_roles|GRANT .* ON public\.(?:invoices|accounting|payroll|employees)/i);
    expect(migration).toContain("_profile NOT IN ('crm_admin','sales_manager','sales_rep','sales_support','crm_viewer')");
    expect(migration).toContain("public.crm_is_finance_officer(_company_id) OR public.crm_is_staff_user(_company_id)");
  });

  it("keeps the complete activity SELECT predicate syntactically joined with one contact-link conjunction", () => {
    const start = migration.lastIndexOf("CREATE POLICY crm_activities_select_role_scoped");
    const end = migration.indexOf("DROP POLICY IF EXISTS crm_activities_insert_role_scoped", start);
    const policy = migration.slice(start, end);
    expect(policy).toContain("c.customer_id=crm_activities.customer_id)) AND\n (");
    expect(policy).not.toMatch(/\bAND\s+AND\b/i);
    expect(policy.match(/\(/g)?.length).toBe(policy.match(/\)/g)?.length);
  });

  it("allows Company Admins to assign deals to active CRM deal writers without company-role gating", () => {
    const ownerHelper = migration.slice(migration.lastIndexOf("CREATE OR REPLACE FUNCTION public.crm_is_eligible_deal_owner"), migration.lastIndexOf("DROP POLICY IF EXISTS crm_leads_insert_role_scoped"));
    expect(ownerHelper).toContain("target.status='Active'");
    expect(ownerHelper).toContain("public.crm_has_permission(_company_id,'crm.deals.write',_candidate_user_id)");
    expect(ownerHelper).toContain("p.permission_key='crm.deals.write'");
    expect(ownerHelper).toContain("target.company_id=_company_id");
    const deals = migration.slice(migration.lastIndexOf("DROP POLICY IF EXISTS crm_deals_insert_roles"), migration.lastIndexOf("-- Activity access always"));
    expect(deals).toContain("public.crm_is_eligible_deal_owner(company_id,owner_id)");
    expect(deals).toContain("public.crm_is_company_admin(company_id)");
    expect(deals).toContain("public.crm_is_staff_user(company_id) AND owner_id=auth.uid()");
    expect(deals).not.toContain("NOT public.crm_is_company_admin(company_id) AND public.crm_has_permission(company_id,'crm.deals.write',owner_id)");
  });

  it("grants CRM pipeline managers stage-requirement checklist CRUD without removing the MFA gate", () => {
    expect(migration).toMatch(/CREATE POLICY crm_pipeline_stage_requirements_select_roles[\s\S]*?crm\.deals\.read',auth\.uid\(\)[\s\S]*?crm\.pipelines\.manage/i);
    expect(migration).toMatch(/CREATE POLICY crm_pipeline_stage_requirements_admin_insert[\s\S]*?crm\.pipelines\.manage/i);
    expect(migration).toMatch(/CREATE POLICY crm_pipeline_stage_requirements_admin_update[\s\S]*?USING[\s\S]*?crm\.pipelines\.manage[\s\S]*?WITH CHECK[\s\S]*?crm\.pipelines\.manage/i);
    expect(migration).toMatch(/CREATE POLICY crm_pipeline_stage_requirements_admin_delete[\s\S]*?crm\.pipelines\.manage/i);
    expect(pipelineRequirementsMigration).toMatch(/CREATE POLICY crm_pipeline_stage_requirements_mfa_gate[\s\S]*?AS RESTRICTIVE FOR ALL TO authenticated/i);
    expect(pipelineRequirementsMigration).toContain("private.user_mfa_needs_aal2");
    expect(migration).toContain("public.crm_is_company_admin(company_id) OR public.crm_has_permission(company_id,'crm.pipelines.manage',NULL)");
  });
});
