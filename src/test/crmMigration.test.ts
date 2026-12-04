import { readFileSync } from "node:fs";
import { resolve } from "node:path";
import { describe, expect, it } from "vitest";

const readProjectFile = (path: string) => readFileSync(resolve(process.cwd(), path), "utf8");
const foundation = readProjectFile("supabase/migrations/20261204140000_crm_foundation.sql");
const authorization = readProjectFile("supabase/migrations/20261204160000_crm_role_authorization.sql");

describe("CRM role authorization contract", () => {
  it("creates company-owned CRM records and enables RLS", () => {
    expect(foundation).toMatch(/CREATE TABLE public\.crm_leads\s*\([\s\S]*?company_id UUID NOT NULL REFERENCES public\.companies\(id\)/i);
    expect(foundation).toMatch(/CREATE TABLE public\.crm_activities\s*\([\s\S]*?company_id UUID NOT NULL REFERENCES public\.companies\(id\)/i);
    expect(foundation).toMatch(/ALTER TABLE public\.crm_leads ENABLE ROW LEVEL SECURITY/i);
    expect(foundation).toMatch(/ALTER TABLE public\.crm_activities ENABLE ROW LEVEL SECURITY/i);
    expect(foundation).not.toMatch(/CREATE TABLE public\.(customers|products)\b/i);
  });

  it("derives CRM authority from the authenticated user and active company role", () => {
    expect(authorization).toMatch(/FUNCTION public\.crm_is_company_admin\(_company_id UUID\)[\s\S]*?SECURITY DEFINER\s+SET search_path = ''[\s\S]*?auth\.uid\(\)[\s\S]*?membership\.status = 'Active'[\s\S]*?assigned_role\.role = 'company_admin'/i);
    expect(authorization).toMatch(/FUNCTION public\.crm_can_access_lead\([\s\S]*?SECURITY DEFINER\s+SET search_path = ''[\s\S]*?public\.crm_is_company_admin\(_company_id\)[\s\S]*?_assigned_user_id = auth\.uid\(\)[\s\S]*?assigned_role\.role = 'staff_user'/i);
    expect(authorization).toMatch(/REVOKE ALL ON FUNCTION public\.crm_can_access_lead\(UUID, UUID\) FROM PUBLIC, anon/i);
    expect(authorization).not.toMatch(/can_manage_invoices/);
    expect(authorization).not.toMatch(/public\.is_super_admin/);
  });

  it("limits leads to company admins or staff assigned to the lead", () => {
    expect(authorization).toMatch(/crm_leads_select_role_scoped[\s\S]*?USING \(public\.crm_can_access_lead\(company_id, assigned_user_id\)\)/i);
    expect(authorization).toMatch(/crm_leads_insert_role_scoped[\s\S]*?WITH CHECK \([\s\S]*?public\.crm_can_access_lead\(company_id, assigned_user_id\)[\s\S]*?created_by = auth\.uid\(\)[\s\S]*?status <> 'Converted'/i);
    expect(authorization).toMatch(/crm_leads_update_role_scoped[\s\S]*?USING \(public\.crm_can_access_lead\(company_id, assigned_user_id\)\)[\s\S]*?WITH CHECK \([\s\S]*?public\.crm_can_access_lead\(company_id, assigned_user_id\)[\s\S]*?assigned_user_id = auth\.uid\(\)/i);
    expect(foundation).not.toMatch(/GRANT\s+(?:INSERT|UPDATE)\s*\([^)]*(?:converted_customer_id|converted_at|created_by)/i);
  });

  it("limits staff activities to assigned leads and company admins to their tenant", () => {
    expect(authorization).toMatch(/crm_activities_select_role_scoped[\s\S]*?public\.crm_is_company_admin\(company_id\)[\s\S]*?lead_id IS NOT NULL[\s\S]*?public\.crm_can_access_lead/i);
    expect(authorization).toMatch(/crm_activities_insert_role_scoped[\s\S]*?created_by = auth\.uid\(\)[\s\S]*?public\.crm_can_access_lead\(lead\.company_id, lead\.assigned_user_id\)[\s\S]*?public\.crm_is_company_admin\(company_id\)/i);
    expect(authorization).toMatch(/crm_activities_update_role_scoped[\s\S]*?public\.crm_is_company_admin\(company_id\)[\s\S]*?public\.crm_can_access_lead\(lead\.company_id, lead\.assigned_user_id\)/i);
    expect(foundation).toMatch(/crm_activities_one_subject CHECK[\s\S]*?lead_id IS NOT NULL AND customer_id IS NULL[\s\S]*?lead_id IS NULL AND customer_id IS NOT NULL/i);
    expect(foundation).toMatch(/GRANT UPDATE \(activity_type, subject, details, due_at, completed_at\)\s+ON public\.crm_activities/i);
    expect(authorization).not.toMatch(/CREATE POLICY[^;]+FOR DELETE ON public\.crm_(?:leads|activities)/i);
  });

  it("authorizes conversion with CRM role checks inside the non-bypassable RPC", () => {
    expect(authorization).toMatch(/^BEGIN;[\s\S]*COMMIT;\s*$/i);
    expect(authorization).toMatch(/FUNCTION public\.crm_convert_lead[\s\S]*?SECURITY DEFINER\s+SET search_path = ''/i);
    expect(authorization).toMatch(/public\.crm_can_access_lead\(v_lead\.company_id, v_lead\.assigned_user_id\)/i);
    expect(authorization).not.toMatch(/can_manage_invoices/);
    expect(authorization).toMatch(/Unqualified leads cannot be converted/i);
    expect(authorization).toMatch(/matching customer already exists; select that customer before conversion/i);
    expect(authorization).toMatch(/INSERT INTO public\.audit_logs \(company_id, actor_id, actor_name, action, target, category\)/i);
    expect(authorization).toMatch(/REVOKE ALL ON FUNCTION public\.crm_convert_lead\(UUID, UUID\) FROM PUBLIC, anon/i);
    expect(authorization).toMatch(/GRANT EXECUTE ON FUNCTION public\.crm_convert_lead\(UUID, UUID\) TO authenticated/i);
  });

  it("gates CRM routes and hides staff-inaccessible roles and actions in the UI", () => {
    const app = readProjectFile("src/App.tsx");
    const protectedRoute = readProjectFile("src/components/auth/ProtectedRoute.tsx");
    const sidebar = readProjectFile("src/components/shell/TenantSidebar.tsx");
    const crmNavigation = readProjectFile("src/components/crm/CrmNavigation.tsx");
    const leadsPage = readProjectFile("src/pages/tenant/crm/CrmLeads.tsx");
    const activitiesPage = readProjectFile("src/pages/tenant/crm/CrmActivities.tsx");
    const activityForm = readProjectFile("src/components/crm/CrmActivityFormDialog.tsx");

    expect(app).toMatch(/<Route element=\{<ProtectedRoute requireCrmAccess \/>\}>[\s\S]*?path="crm\/activities"/);
    expect(protectedRoute).toMatch(/requireCrmAccess && !roles\.includes\("company_admin"\) && !roles\.includes\("staff_user"\)/);
    expect(sidebar).toMatch(/roles\.includes\("company_admin"\) \|\| roles\.includes\("staff_user"\)/);
    expect(crmNavigation).toMatch(/roles\.includes\("company_admin"\)[\s\S]*?tabs\.filter\(\(tab\) => tab\.to !== "\/app\/customers"\)/);
    expect(leadsPage).toMatch(/roles\.includes\("company_admin"\)/);
    expect(leadsPage).toMatch(/roles\.includes\("staff_user"\) && lead\.assigned_user_id === user\?\.id/);
    expect(leadsPage).not.toMatch(/roles\.includes\("finance_officer"\)|isSuperAdmin/);
    expect(activitiesPage).toMatch(/activity\.lead_id !== null && leads\.some\([\s\S]*?lead\.assigned_user_id === user\?\.id/);
    expect(activityForm).toMatch(/allowCustomerActivities && <SelectItem value="customer">Customer<\/SelectItem>/);
  });
});
