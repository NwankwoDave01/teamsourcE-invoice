import { readFileSync } from "node:fs";
import { resolve } from "node:path";
import { describe, expect, it } from "vitest";

const readProjectFile = (path: string) => readFileSync(resolve(process.cwd(), path), "utf8");
const foundation = readProjectFile("supabase/migrations/20261204145824_crm_foundation.sql");
const authorization = readProjectFile("supabase/migrations/20261204145857_crm_role_authorization.sql");
const financeAuthorization = readProjectFile("supabase/migrations/20261204145940_crm_finance_officer_access.sql");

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
    expect(financeAuthorization).toMatch(/FUNCTION public\.crm_is_finance_officer\(_company_id UUID\)[\s\S]*?membership\.status = 'Active'[\s\S]*?assigned_role\.role = 'finance_officer'/i);
    expect(financeAuthorization).toMatch(/FUNCTION public\.crm_can_read_lead[\s\S]*?public\.crm_is_finance_officer\(_company_id\)/i);
    expect(financeAuthorization).toMatch(/FUNCTION public\.crm_can_manage_lead[\s\S]*?public\.crm_is_company_admin\(_company_id\)[\s\S]*?_assigned_user_id = auth\.uid\(\)/i);
    expect(financeAuthorization).toMatch(/FUNCTION public\.crm_can_convert_lead[\s\S]*?public\.crm_can_manage_lead\(_company_id, _assigned_user_id\)/i);
  });

  it("gives finance company-wide read access while limiting lead writes", () => {
    expect(financeAuthorization).toMatch(/crm_leads_select_role_scoped[\s\S]*?USING \(public\.crm_can_read_lead\(company_id, assigned_user_id\)\)/i);
    expect(financeAuthorization).toMatch(/crm_leads_insert_role_scoped[\s\S]*?public\.crm_is_company_admin\(company_id\)[\s\S]*?public\.crm_is_staff_user\(company_id\)[\s\S]*?assigned_user_id = auth\.uid\(\)/i);
    expect(financeAuthorization).toMatch(/crm_leads_update_role_scoped[\s\S]*?USING \(public\.crm_can_manage_lead\(company_id, assigned_user_id\)\)[\s\S]*?WITH CHECK \([\s\S]*?public\.crm_can_manage_lead\(company_id, assigned_user_id\)/i);
    const leadWritePolicies = financeAuthorization.match(
      /CREATE POLICY crm_leads_(?:insert|update)_role_scoped[\s\S]*?;/gi,
    ) ?? [];
    expect(leadWritePolicies).toHaveLength(2);
    expect(leadWritePolicies.join("\n")).not.toMatch(/crm_is_finance_officer/i);
    expect(financeAuthorization).not.toMatch(/CREATE POLICY[^;]+FOR DELETE ON public\.crm_leads/i);
    expect(foundation).not.toMatch(/GRANT\s+(?:INSERT|UPDATE)\s*\([^)]*(?:converted_customer_id|converted_at|created_by)/i);
  });

  it("limits staff activities while allowing finance lead and customer activities", () => {
    expect(financeAuthorization).toMatch(/crm_activities_select_role_scoped[\s\S]*?public\.crm_is_finance_officer\(company_id\)[\s\S]*?lead\.assigned_user_id = auth\.uid\(\)/i);
    expect(financeAuthorization).toMatch(/crm_activities_insert_role_scoped[\s\S]*?created_by = auth\.uid\(\)[\s\S]*?public\.crm_is_finance_officer\(crm_activities\.company_id\)[\s\S]*?customer_id IS NOT NULL[\s\S]*?public\.crm_is_finance_officer\(company_id\)/i);
    expect(financeAuthorization).toMatch(/crm_activities_update_role_scoped[\s\S]*?public\.crm_is_finance_officer\(company_id\)[\s\S]*?created_by = auth\.uid\(\)/i);
    expect(foundation).toMatch(/crm_activities_one_subject CHECK[\s\S]*?lead_id IS NOT NULL AND customer_id IS NULL[\s\S]*?lead_id IS NULL AND customer_id IS NOT NULL/i);
    expect(foundation).toMatch(/GRANT UPDATE \(activity_type, subject, details, due_at, completed_at\)\s+ON public\.crm_activities/i);
    expect(financeAuthorization).not.toMatch(/CREATE POLICY[^;]+FOR DELETE ON public\.crm_(?:leads|activities)/i);
  });

  it("authorizes conversion with CRM role checks inside the non-bypassable RPC", () => {
    expect(authorization).toMatch(/^BEGIN;[\s\S]*COMMIT;{1,2}\s*$/i);
    expect(authorization).toMatch(/FUNCTION public\.crm_convert_lead[\s\S]*?SECURITY DEFINER\s+SET search_path = ''/i);
    expect(financeAuthorization).toMatch(/public\.crm_can_convert_lead\(v_lead\.company_id, v_lead\.assigned_user_id\)/i);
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
    expect(protectedRoute).toMatch(/requireCrmAccess[\s\S]*?roles\.includes\("finance_officer"\)/);
    expect(sidebar).toMatch(/roles\.includes\("company_admin"\)[\s\S]*?roles\.includes\("staff_user"\)[\s\S]*?roles\.includes\("finance_officer"\)/);
    expect(crmNavigation).toMatch(/roles\.includes\("company_admin"\).*roles\.includes\("finance_officer"\)/s);
    expect(leadsPage).toContain('useCrmAssignmentTargets("crm.leads.assign")');
    expect(leadsPage).toContain("const canAssign = assignmentTargets.length > 0");
    expect(leadsPage).toMatch(/\(roles\.includes\("staff_user"\) \|\| salesRep\) && lead\.assigned_user_id === user\?\.id/);
    expect(leadsPage).toMatch(/isFinanceOfficer/);
    expect(leadsPage).not.toMatch(/isSuperAdmin/);
    expect(activitiesPage).toMatch(/isFinanceOfficer[\s\S]*?activity\.created_by === user\?\.id/);
    expect(activityForm).toMatch(/allowCustomerActivities\s*&&\s*<SelectItem\s+value="customer">Customer account<\/SelectItem>/);
expect(activityForm).toMatch(/allowContactActivities\s*&&\s*<SelectItem\s+value="contact">Contact<\/SelectItem>/);
  });
});
