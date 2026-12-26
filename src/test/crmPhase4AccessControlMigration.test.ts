import { readFileSync } from "node:fs";
import { resolve } from "node:path";
import { describe, expect, it } from "vitest";

const migration = readFileSync(resolve(process.cwd(), "supabase/migrations/20261222153128_crm_phase4_access_control_setup.sql"), "utf8");
const crmContactsMigration = readFileSync(resolve(process.cwd(), "supabase/migrations/20261215104344_crm_contacts_relationship_foundation.sql"), "utf8");
const setup = readFileSync(resolve(process.cwd(), "src/pages/tenant/crm/CrmSetup.tsx"), "utf8");
const schema = readFileSync(resolve(process.cwd(), "src/integrations/supabase/appSchema.ts"), "utf8");
const accessHook = readFileSync(resolve(process.cwd(), "src/hooks/useCrmAccess.ts"), "utf8");
const pipelinePage = readFileSync(resolve(process.cwd(), "src/pages/tenant/crm/CrmPipelines.tsx"), "utf8");
const pipelineRequirementsMigration = readFileSync(resolve(process.cwd(), "supabase/migrations/20261219222251_crm_phase3b_pipeline_experience.sql"), "utf8");
const moduleHook = readFileSync(resolve(process.cwd(), "src/hooks/useCrmCustomModules.ts"), "utf8");
const fieldsManager = readFileSync(resolve(process.cwd(), "src/components/crm/CrmRecordFieldsManager.tsx"), "utf8");
const app = readFileSync(resolve(process.cwd(), "src/App.tsx"), "utf8");
const runtimeRls = readFileSync(resolve(process.cwd(), "scripts/test-crm-rls.mjs"), "utf8");
const profiles = ["crm_admin", "sales_manager", "sales_rep", "sales_support", "crm_viewer"];

describe("CRM Phase 4 access control", () => {
  it("keeps auth fixtures independent of business-registration company provisioning", () => {
    const createUser = runtimeRls.slice(runtimeRls.indexOf("async function createUser("), runtimeRls.indexOf("async function createCompany("));
    expect(createUser).toContain("fixtures.users.push(data.user.id)");
    expect(createUser).not.toContain('.from("companies")');
    expect(runtimeRls).toContain('async function createCompany(label)');
    expect(runtimeRls).toContain('const { data, error } = await admin.from("companies")');
    expect(runtimeRls).toContain('const appRoles = await admin.from("user_roles").select("role").eq("company_id", companyA).eq("user_id", crmAdminA.id);');
  });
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
    expect(granted.get("sales_support")?.sort()).toEqual([
      "crm.access:own",
      "crm.activities.read:own",
      "crm.activities.write:own",
      "crm.contacts.read:own",
      "crm.contacts.write:own",
    ]);
    expect(migration).not.toMatch(/\('sales_support','custom_modules','crm\.custom_records\.(?:read|write)'/i);
    expect(granted.get("sales_rep")?.every((permission) => permission.endsWith(":own"))).toBe(true);
    expect(granted.get("crm_viewer")?.every((permission) => permission.endsWith(":company") && (permission.includes(".read:") || permission.startsWith("crm.access:")))).toBe(true);
  });

  it("applies tenant and MFA gates to CRM access, assignments, and custom metadata", () => {
    for (const table of ["crm_profile_assignments", "crm_teams", "crm_team_members", "crm_custom_modules", "crm_custom_fields", "crm_layouts", "crm_custom_records", "crm_custom_field_permissions", "crm_settings_audit"]) {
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
    expect(setup).not.toContain("created_by: user?.id");
    expect(setup).not.toContain("updated_by: user?.id");
    expect(moduleHook).toContain('rpc("crm_query_custom_records"');
    expect(moduleHook).toContain('rpc("crm_save_custom_record"');
    expect(moduleHook).not.toContain('.from("crm_custom_records")');
    expect(app).toMatch(/requireCrmCustomRecordsAccess[\s\S]*?path="crm\/custom-modules" element=\{<CrmCustomModules \/>\}[\s\S]*?path="crm\/modules\/:moduleKey"[\s\S]*?path="crm\/modules\/:moduleKey\/:recordId"[\s\S]*?<\/Route>/);
  });

  it("protects custom-field values through filtered RPCs and denies direct JSONB access", () => {
    expect(migration).toContain("CREATE TABLE public.crm_custom_field_permissions");
    expect(migration).toContain("CHECK(NOT can_write OR can_read)");
    const customFieldValidator = migration.slice(migration.indexOf("CREATE OR REPLACE FUNCTION public.crm_validate_custom_field()"), migration.indexOf("CREATE TRIGGER crm_custom_field_validate"));
    expect(customFieldValidator).toMatch(/RETURNS TRIGGER LANGUAGE plpgsql SECURITY DEFINER SET search_path = ''/);
    expect(customFieldValidator).toContain("private.current_authenticated_session_is_active(auth.uid())");
    expect(customFieldValidator).toContain("public.crm_has_permission(NEW.company_id,'crm.customize',NULL)");
    expect(customFieldValidator.indexOf("public.crm_has_permission(NEW.company_id,'crm.customize',NULL)")).toBeLessThan(customFieldValidator.indexOf("public.crm_custom_records"));
    expect(migration).toContain("REVOKE ALL ON FUNCTION public.crm_validate_custom_field() FROM PUBLIC,anon,authenticated");
    expect(migration).toContain("CREATE OR REPLACE FUNCTION public.crm_custom_field_allowed");
    expect(migration).toContain("CREATE OR REPLACE FUNCTION public.crm_list_custom_fields");
    expect(migration).toContain("CREATE OR REPLACE FUNCTION public.crm_list_custom_records");
    expect(migration).toContain("CREATE OR REPLACE FUNCTION public.crm_save_custom_record");
    const fieldSecurityFixture = runtimeRls.slice(
      runtimeRls.indexOf('const restrictedRecord = await salesRepA.client.rpc("crm_save_custom_record"'),
      runtimeRls.indexOf('const partialUpdate = await crmAdminA.client.rpc("crm_save_custom_record"'),
    );
    expect(fieldSecurityFixture).toContain('salesRepA.client.rpc("crm_save_custom_record"');
    expect(fieldSecurityFixture).toContain('restrictedRecordOwner === salesRepA.id');
    expect(fieldSecurityFixture).not.toContain('admin.from("crm_custom_records").insert');
    expect(fieldSecurityFixture.indexOf("crm_save_custom_record"))
      .toBeLessThan(fieldSecurityFixture.indexOf("crm_custom_field_permissions"));
    expect(migration).toMatch(/REVOKE ALL ON public\.crm_custom_records FROM authenticated/);
    expect(migration).toMatch(/crm_custom_field_allowed\(r\.company_id,r\.module_key,k\.key,r\.owner_id,false\)/);
    expect(migration).toMatch(/Write access to custom field % is not permitted/);
    expect(migration).toMatch(/v_merged:=jsonb_set\(v_merged,ARRAY\[v_pair\.key\],v_pair\.value,true\)/);
    expect(migration).toMatch(/private\.user_mfa_needs_aal2/);
    expect(schema).toContain("crm_custom_records: { Row:");
    expect(schema).toContain("crm_list_custom_records:");
    // The server only lists fields a person may see; the shared inputs lock the ones they may not change.
    expect(moduleHook).toContain('rpc("crm_list_custom_fields"');
    expect(readFileSync(resolve(process.cwd(), "src/components/crm/CrmCustomFieldInputs.tsx"), "utf8")).toContain("field.can_write");
  });

  it("persists and consumes saved layouts and records append-only settings history", () => {
    expect(migration).toContain("crm_custom_module_default_layout");
    expect(migration).toContain("crm_custom_field_default_layout");
    expect(migration).toContain("CREATE TABLE public.crm_settings_audit");
    expect(migration).toContain("CREATE OR REPLACE FUNCTION public.crm_audit_settings_change");
    expect(migration).toContain("CREATE TRIGGER crm_settings_audit_profile_assignments");
    expect(migration).toContain("CREATE TRIGGER crm_settings_audit_team_members");
    expect(migration).toContain("CREATE TRIGGER crm_settings_audit_custom_modules");
    expect(migration).toContain("CREATE TRIGGER crm_settings_audit_custom_fields");
    expect(migration).toContain("CREATE TRIGGER crm_settings_audit_layouts");
    expect(migration).toContain("CREATE TRIGGER crm_settings_audit_field_permissions");
    expect(migration).toMatch(/REVOKE ALL ON public\.crm_settings_audit FROM PUBLIC,anon,authenticated/);
    expect(setup).toContain("crm-settings-audit");
    expect(setup).toContain("Settings audit history");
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

  it("uses the activity contact-account foreign key instead of requiring contact RLS visibility", () => {
    expect(crmContactsMigration).toMatch(/crm_activities_contact_account_fkey[\s\S]*?FOREIGN KEY \(company_id, customer_id, contact_id\)[\s\S]*?REFERENCES public\.crm_contacts\(company_id, customer_id, id\)/i);
    for (const [policyName, nextPolicy] of [
      ["crm_activities_select_role_scoped", "crm_activities_insert_role_scoped"],
      ["crm_activities_insert_role_scoped", "crm_activities_update_role_scoped"],
    ]) {
      const start = migration.indexOf(`CREATE POLICY ${policyName}`);
      const end = migration.indexOf(`DROP POLICY IF EXISTS ${nextPolicy}`, start);
      const policy = migration.slice(start, end < 0 ? migration.length : end);
      expect(policy).not.toMatch(/contact_id IS NULL OR EXISTS\(SELECT 1 FROM public\.crm_contacts/i);
    }
    const updateStart = migration.indexOf("CREATE POLICY crm_activities_update_role_scoped");
    const updateEnd = migration.indexOf("-- Pipeline managers are CRM administrators", updateStart);
    const updatePolicy = migration.slice(updateStart, updateEnd);
    expect(updatePolicy).not.toMatch(/contact_id IS NULL OR EXISTS\(SELECT 1 FROM public\.crm_contacts/i);
    expect(updatePolicy).toMatch(/USING[\s\S]*?crm_can_manage_deal[\s\S]*?WITH CHECK/);
    expect(updatePolicy).toMatch(/deal_id IS NULL AND contact_id IS NOT NULL/);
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
    expect(policy).toContain("deal_id IS NULL AND contact_id IS NOT NULL AND EXISTS(SELECT 1 FROM public.crm_contacts c");
    expect(policy).toContain("c.customer_id=crm_activities.customer_id AND c.assigned_user_id=auth.uid()");
    expect(policy).not.toMatch(/contact_id IS NULL OR EXISTS\(SELECT 1 FROM public\.crm_contacts/i);
    expect(policy).not.toMatch(/\bAND\s+AND\b/i);
    expect(policy.match(/\(/g)?.length).toBe(policy.match(/\)/g)?.length);
  });

  it("allows Company Admins to assign deals to active CRM deal writers without company-role gating", () => {
    const ownerHelper = migration.slice(migration.lastIndexOf("CREATE OR REPLACE FUNCTION public.crm_is_eligible_crm_owner"), migration.lastIndexOf("CREATE OR REPLACE FUNCTION public.crm_can_assign_record"));
    expect(ownerHelper).toContain("m.status='Active'");
    expect(ownerHelper).toContain("_write_permission IN ('crm.leads.write','crm.contacts.write','crm.deals.write','crm.custom_records.write')");
    expect(ownerHelper).toContain("p.permission_key=_write_permission");
    expect(ownerHelper).toContain("m.company_id=_company_id AND m.user_id=_candidate_user_id");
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

  it("keeps custom metadata restricted, filters layouts by field access, and archives values without deleting them", () => {
    expect(migration).toContain("CREATE POLICY crm_custom_fields_read ON public.crm_custom_fields FOR SELECT TO authenticated USING (public.crm_has_permission(company_id,'crm.customize',NULL))");
    expect(migration).toContain("CREATE POLICY crm_layouts_read ON public.crm_layouts FOR SELECT TO authenticated USING (public.crm_has_permission(company_id,'crm.customize',NULL))");
    expect(migration).toMatch(/CREATE OR REPLACE FUNCTION public\.crm_list_custom_layouts[\s\S]*?crm_custom_field_allowed\([\s\S]*?f\.is_archived=false/);
    const archive = migration.slice(migration.lastIndexOf("CREATE OR REPLACE FUNCTION public.crm_delete_custom_field"), migration.lastIndexOf("CREATE OR REPLACE FUNCTION public.crm_is_eligible_crm_owner"));
    expect(archive).toContain("SET is_archived=true");
    expect(archive).toContain("CREATE OR REPLACE FUNCTION public.crm_restore_custom_field");
    expect(archive).not.toMatch(/jsonb_set|jsonb_strip_nulls|DELETE FROM public\.crm_custom_records/i);
    expect(fieldsManager).toContain("crm_restore_custom_field");
    expect(fieldsManager).toContain("Its values are kept.");
  });

  it("uses the server assignment target RPC for CRM contacts and deals and adds direct customer activity scope", () => {
    const contactsPage = readFileSync(resolve(process.cwd(), "src/pages/tenant/crm/CrmContacts.tsx"), "utf8");
    const contactDetails = readFileSync(resolve(process.cwd(), "src/pages/tenant/crm/CrmContactDetails.tsx"), "utf8");
    const dealsPage = readFileSync(resolve(process.cwd(), "src/pages/tenant/crm/CrmDeals.tsx"), "utf8");
    const dealDetails = readFileSync(resolve(process.cwd(), "src/pages/tenant/crm/CrmDealDetails.tsx"), "utf8");
    expect(migration).toMatch(/CREATE OR REPLACE FUNCTION public\.crm_list_assignment_targets[\s\S]*?crm_can_assign_record\(_company_id,_permission,_current_owner,m\.user_id\)/);
    expect(migration).toContain("crm_activities_customer_account_crm_read");
    expect(migration).toContain("crm_activities_customer_account_crm_insert");
    expect(migration).toContain("crm_activities_customer_account_crm_update");
    expect(migration).toContain("public.crm_has_permission(company_id,'crm.activities.write',assigned_user_id)");
    for (const page of [contactsPage, contactDetails, dealsPage, dealDetails]) expect(page).toContain("useCrmAssignmentTargets");
    expect(dealsPage).not.toContain("members.filter((member) => member.status === \"Active\" && (member.role === \"company_admin\" || member.role === \"staff_user\"))");
  });

  it("searches loaded CRM setup entities and groups the setup sections", () => {
    expect(setup).toContain("Matching settings");
    expect(setup).toContain("permission_key");
    expect(setup).toContain("No matches in the settings currently loaded for this company.");
    const catalog = readFileSync(resolve(process.cwd(), "src/lib/crm/setupCatalog.ts"), "utf8");
    for (const group of ["General", "Security Control", "Customization", "Automation", "Process Management", "Data Administration", "Developer Hub"]) expect(catalog).toContain(`title: "${group}"`);
  });
});
