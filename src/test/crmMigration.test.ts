import { readFileSync } from "node:fs";
import { resolve } from "node:path";
import { describe, expect, it } from "vitest";

const migration = readFileSync(
  resolve(process.cwd(), "supabase/migrations/20261204140000_crm_foundation.sql"),
  "utf8",
);

describe("CRM foundation migration security contract", () => {
  it("creates only CRM-specific, company-owned records and enables RLS", () => {
    expect(migration).toMatch(/CREATE TABLE public\.crm_leads\s*\([\s\S]*?company_id UUID NOT NULL REFERENCES public\.companies\(id\)/i);
    expect(migration).toMatch(/CREATE TABLE public\.crm_activities\s*\([\s\S]*?company_id UUID NOT NULL REFERENCES public\.companies\(id\)/i);
    expect(migration).toMatch(/ALTER TABLE public\.crm_leads ENABLE ROW LEVEL SECURITY/i);
    expect(migration).toMatch(/ALTER TABLE public\.crm_activities ENABLE ROW LEVEL SECURITY/i);
    expect(migration).not.toMatch(/CREATE TABLE public\.(customers|products)\b/i);
  });

  it("scopes lead reads to company members and creates to self-assignment or managers", () => {
    expect(migration).toMatch(/crm_leads_select_company_member[\s\S]*?USING \(public\.is_company_member\(auth\.uid\(\), company_id\)\)/i);
    expect(migration).toMatch(/crm_leads_insert_company_member[\s\S]*?WITH CHECK \([\s\S]*?public\.is_company_member\(auth\.uid\(\), company_id\)[\s\S]*?created_by = auth\.uid\(\)[\s\S]*?public\.can_manage_company\(auth\.uid\(\), company_id\)[\s\S]*?assigned_user_id = auth\.uid\(\)[\s\S]*?status <> 'Converted'/i);
    expect(migration).toMatch(/crm_leads_update_company_member[\s\S]*?USING \([\s\S]*?public\.is_company_member\(auth\.uid\(\), company_id\)[\s\S]*?assigned_user_id = auth\.uid\(\)[\s\S]*?WITH CHECK \([\s\S]*?public\.can_manage_company\(auth\.uid\(\), company_id\)[\s\S]*?assigned_user_id = auth\.uid\(\)/i);
    expect(migration).not.toMatch(/GRANT\s+(?:INSERT|UPDATE)\s*\([^)]*(?:converted_customer_id|converted_at|created_by)/i);
  });

  it("validates activity parents against the same tenant and preserves authorship", () => {
    expect(migration).toMatch(/crm_activities_insert_company_member[\s\S]*?created_by = auth\.uid\(\)[\s\S]*?l\.company_id = crm_activities\.company_id[\s\S]*?c\.company_id = crm_activities\.company_id/i);
    expect(migration).toMatch(/crm_activities_one_subject CHECK[\s\S]*?lead_id IS NOT NULL AND customer_id IS NULL[\s\S]*?lead_id IS NULL AND customer_id IS NOT NULL/i);
  });

  it("prevents CRM deletes and keeps activity ownership and parent links immutable to clients", () => {
    expect(migration).not.toMatch(/GRANT\s+(?:ALL|DELETE)[^;]*ON public\.crm_(?:leads|activities)/i);
    expect(migration).toMatch(/GRANT UPDATE \(activity_type, subject, details, due_at, completed_at\)\s+ON public\.crm_activities/i);
    expect(migration).toMatch(/crm_activities_update_creator_or_manager[\s\S]*?created_by = auth\.uid\(\) OR public\.can_manage_company\(auth\.uid\(\), company_id\)/i);
  });

  it("converts leads transactionally, enforces manager access, checks duplicate customers, and writes the audit trail", () => {
    expect(migration).toMatch(/^BEGIN;[\s\S]*COMMIT;\s*$/i);
    expect(migration).toMatch(/FUNCTION public\.crm_convert_lead[\s\S]*?SECURITY DEFINER\s+SET search_path = ''/i);
    expect(migration).toMatch(/public\.can_manage_invoices\(v_actor_id, v_lead\.company_id\)/i);
    expect(migration).toMatch(/Unqualified leads cannot be converted/i);
    expect(migration).toMatch(/matching customer already exists; select that customer before conversion/i);
    expect(migration).toContain("lower(btrim(regexp_replace(name, '[[:space:]]+', ' ', 'g')))");
    expect(migration).toMatch(/INSERT INTO public\.audit_logs \(company_id, actor_id, actor_name, action, target, category\)/i);
    expect(migration).toMatch(/REVOKE ALL ON FUNCTION public\.crm_convert_lead\(UUID, UUID\) FROM PUBLIC, anon/i);
  });
});
