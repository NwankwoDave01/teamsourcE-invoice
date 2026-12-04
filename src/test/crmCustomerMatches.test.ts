import { describe, expect, it } from "vitest";
import { findCustomerMatches } from "@/lib/crm/customerMatches";
import type { DBCustomer } from "@/hooks/useCompanyData";
import type { CrmLead } from "@/integrations/supabase/appSchema";

const lead = (overrides: Partial<CrmLead> = {}) => ({
  id: "lead-1",
  company_id: "company-1",
  full_name: "Amina Okoro",
  business_name: "Northwind Traders",
  email: "amina@northwind.test",
  phone: null,
  tin: "123-45",
  source: "Referral",
  assigned_user_id: null,
  status: "Qualified",
  notes: null,
  follow_up_at: null,
  created_by: "user-1",
  converted_customer_id: null,
  converted_at: null,
  created_at: "2026-12-04T10:00:00.000Z",
  updated_at: "2026-12-04T10:00:00.000Z",
  ...overrides,
}) as CrmLead;

const customer = (overrides: Partial<DBCustomer> = {}) => ({
  id: "customer-1",
  company_id: "company-1",
  name: "Northwind Traders",
  email: "amina@northwind.test",
  phone: null,
  tin: "12345",
  city: null,
  status: "Active",
  created_at: "2026-12-04T10:00:00.000Z",
  updated_at: "2026-12-04T10:00:00.000Z",
  notes: null,
  ...overrides,
}) as DBCustomer;

describe("CRM lead conversion customer matching", () => {
  it("matches email case-insensitively and with surrounding whitespace", () => {
    const existing = customer({ email: " AMINA@NORTHWIND.TEST " });
    expect(findCustomerMatches(lead(), [existing])).toEqual([existing]);
  });

  it("matches a normalized tax identifier or business name", () => {
    const byTin = customer({ email: "other@northwind.test", tin: "12-345", name: "Different Name" });
    const byName = customer({ email: "another@northwind.test", tin: null, name: " Northwind   Traders " });
    expect(findCustomerMatches(lead(), [byTin, byName])).toEqual([byTin, byName]);
  });

  it("does not match when identifiers differ", () => {
    const unrelated = customer({ email: "other@example.test", tin: "888", name: "Southwind Traders" });
    expect(findCustomerMatches(lead(), [unrelated])).toEqual([]);
  });
});
