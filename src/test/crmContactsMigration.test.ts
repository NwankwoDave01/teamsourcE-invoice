import { readFileSync } from "node:fs";
import { resolve } from "node:path";
import { describe, expect, it } from "vitest";

const migration = readFileSync(
  resolve(process.cwd(), "supabase/migrations/20261215104344_crm_contacts_relationship_foundation.sql"),
  "utf8",
);

describe("CRM Phase 1 contacts relationship migration", () => {
  it("adds individual contacts without replacing canonical customer accounts", () => {
    expect(migration).toMatch(/CREATE TABLE public\.crm_contacts\s*\([\s\S]*?company_id UUID NOT NULL[\s\S]*?customer_id UUID NOT NULL[\s\S]*?full_name TEXT NOT NULL/i);
    expect(migration).toMatch(/FOREIGN KEY \(company_id, customer_id\)\s+REFERENCES public\.customers\(company_id, id\)/i);
    expect(migration).toMatch(/crm_contacts_one_active_primary_per_customer_uq[\s\S]*?WHERE is_primary = true AND is_active = true/i);
    expect(migration).not.toMatch(/CREATE TABLE public\.(?:customers|accounts)\b/i);
  });

  it("preserves converted leads and enforces a tenant-matched converted contact", () => {
    expect(migration).toMatch(/ADD COLUMN converted_contact_id UUID/i);
    expect(migration).toMatch(/crm_leads_converted_contact_account_fkey[\s\S]*?FOREIGN KEY \(company_id, converted_customer_id, converted_contact_id\)[\s\S]*?REFERENCES public\.crm_contacts\(company_id, customer_id, id\)/i);
    expect(migration).toMatch(/INSERT INTO public\.crm_contacts[\s\S]*?FROM converted_leads AS lead/i);
    expect(migration).toMatch(/status = 'Converted'[\s\S]*?converted_contact_id IS NOT NULL/i);
  });

  it("keeps CRM contact access role-scoped and MFA-gated", () => {
    expect(migration).toMatch(/FUNCTION public\.crm_can_read_contact[\s\S]*?SECURITY DEFINER\s+SET search_path = ''/i);
    expect(migration).toMatch(/FUNCTION public\.crm_can_manage_contact[\s\S]*?SECURITY DEFINER\s+SET search_path = ''/i);
    expect(migration).toMatch(/crm_contacts_select_role_scoped[\s\S]*?crm_can_read_contact\(company_id, assigned_user_id\)/i);
    expect(migration).toMatch(/crm_contacts_insert_role_scoped[\s\S]*?crm_is_company_admin\(company_id\)[\s\S]*?crm_is_staff_user\(company_id\)[\s\S]*?assigned_user_id = auth\.uid\(\)/i);
    expect(migration).toMatch(/crm_contacts_update_owner_or_admin[\s\S]*?crm_can_manage_contact\(company_id, assigned_user_id\)/i);
    expect(migration).toMatch(/CREATE POLICY tsflow_mfa_aal2_gate\s+ON public\.crm_contacts AS RESTRICTIVE[\s\S]*?current_authenticated_session_is_active[\s\S]*?user_mfa_needs_aal2[\s\S]*?'aal2'/i);
    expect(migration).toMatch(/REVOKE ALL ON FUNCTION public\.crm_can_read_contact\(UUID, UUID\) FROM PUBLIC, anon/i);
    expect(migration).toMatch(/REVOKE ALL ON FUNCTION public\.crm_can_manage_contact\(UUID, UUID\) FROM PUBLIC, anon/i);
    expect(migration).not.toMatch(/CREATE POLICY[^;]+FOR DELETE ON public\.crm_contacts/i);
  });

  it("fails closed when existing activities already cross tenant boundaries", () => {
    expect(migration).toMatch(/Existing CRM activities contain a lead\/company mismatch/i);
    expect(migration).toMatch(/Existing CRM activities contain a customer\/company mismatch/i);
  });

  it("supports contact/account activity relationships with composite tenant keys", () => {
    expect(migration).toMatch(/ADD COLUMN contact_id UUID/i);
    expect(migration).toMatch(/crm_activities_contact_account_fkey[\s\S]*?FOREIGN KEY \(company_id, customer_id, contact_id\)[\s\S]*?REFERENCES public\.crm_contacts\(company_id, customer_id, id\)/i);
    expect(migration).toMatch(/crm_activities_one_subject CHECK[\s\S]*?lead_id IS NOT NULL AND customer_id IS NULL AND contact_id IS NULL/i);
    expect(migration).toMatch(/crm_activities_insert_role_scoped[\s\S]*?contact_id IS NOT NULL[\s\S]*?crm_is_staff_user/i);
    expect(migration).toMatch(/GRANT INSERT \(assigned_user_id\) ON public\.crm_activities TO authenticated/i);
    expect(migration).toMatch(/GRANT INSERT \(contact_id\) ON public\.crm_activities TO authenticated/i);
    expect(migration).toMatch(/GRANT UPDATE \(assigned_user_id\) ON public\.crm_activities TO authenticated/i);
    expect(migration).toMatch(/SET assigned_user_id = created_by[\s\S]*?WHERE assigned_user_id IS NULL/i);
  });

  it("makes lead conversion atomically create and return a contact under an active MFA session", () => {
    expect(migration).toMatch(/FUNCTION public\.crm_convert_lead[\s\S]*?SECURITY DEFINER\s+SET search_path = ''/i);
    expect(migration).toMatch(/current_authenticated_session_is_active\(v_actor_id\)/i);
    expect(migration).toMatch(/user_mfa_needs_aal2\(v_actor_id\)[\s\S]*?auth\.jwt\(\) ->> 'aal'/i);
    expect(migration).toMatch(/INSERT INTO public\.crm_contacts[\s\S]*?source_lead_id[\s\S]*?v_lead\.id/i);
    expect(migration).toMatch(/converted_contact_id = v_contact_id/i);
    expect(migration).toMatch(/'contact_id', v_contact_id/i);
    expect(migration).toMatch(/SELECT contact\.id INTO v_contact_id[\s\S]*?lower\(btrim\(contact\.email\)\) = lower\(btrim\(v_lead\.email\)\)/i);
    expect(migration).toMatch(/link to that contact instead of creating a duplicate/i);
    expect(migration).toMatch(/REVOKE ALL ON FUNCTION public\.crm_convert_lead\(UUID, UUID\) FROM PUBLIC, anon/i);
  });
});
