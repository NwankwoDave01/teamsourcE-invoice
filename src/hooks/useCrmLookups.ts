import { useQuery } from "@tanstack/react-query";
import { useAuth } from "@/contexts/AuthContext";
import { supabase } from "@/integrations/supabase/client";
import type { CrmLead } from "@/integrations/supabase/appSchema";
import type { DBCustomer } from "@/hooks/useCompanyData";
import { findCustomerMatches } from "@/lib/crm/customerMatches";

export type CrmLookupRecordType = "customer" | "contact" | "lead";

export interface CrmLookupOption {
  value: string;
  label: string;
  description?: string;
  customerId?: string;
}

export function escapePostgrestOrValue(value: string, wrapWildcards = false): string {
  const escaped = value
    .trim()
    .replace(/\\/g, "\\\\")
    .replace(/%/g, "\\%")
    .replace(/_/g, "\\_")
    .replace(/"/g, '\\"');
  const inner = wrapWildcards ? `%${escaped}%` : escaped;
  return `"${inner}"`;
}

function safeOrSearch(value: string): string {
  return value.trim() ? escapePostgrestOrValue(value, true) : "";
}

export function useCrmLookupOptions(recordType: CrmLookupRecordType, search: string, customerId?: string, enabled = true) {
  const { companyId, user } = useAuth();
  const term = safeOrSearch(search);

  return useQuery({
    queryKey: ["crm-lookup-options", companyId, user?.id, recordType, term, customerId ?? null],
    enabled: Boolean(companyId && user && enabled),
    staleTime: 15_000,
    queryFn: async (): Promise<CrmLookupOption[]> => {
      if (!companyId) throw new Error("An active company is required.");

      if (recordType === "customer") {
        let query = supabase.from("customers").select("id,name,email,phone,tin")
          .eq("company_id", companyId).order("name").limit(25);
        if (term) query = query.or(`name.ilike.${term},email.ilike.${term},phone.ilike.${term},tin.ilike.${term}`);
        const { data, error } = await query;
        if (error) throw error;
        return (data ?? []).map((row) => ({
          value: row.id,
          label: row.name,
          description: [row.email, row.phone, row.tin].filter(Boolean).join(" · ") || undefined,
        }));
      }

      if (recordType === "contact") {
        let query = supabase.from("crm_contacts").select("id,full_name,job_title,department,email,phone,customer_id")
          .eq("company_id", companyId).eq("is_active", true).order("full_name").limit(25);
        if (customerId) query = query.eq("customer_id", customerId);
        if (term) query = query.or(`full_name.ilike.${term},job_title.ilike.${term},department.ilike.${term},email.ilike.${term},phone.ilike.${term}`);
        const { data, error } = await query;
        if (error) throw error;
        return (data ?? []).map((row) => ({
          value: row.id,
          label: row.full_name,
          description: [row.job_title, row.department, row.email, row.phone].filter(Boolean).join(" · ") || undefined,
          customerId: row.customer_id,
        }));
      }

      let query = supabase.from("crm_leads").select("id,full_name,business_name,email,phone,tin,status")
        .eq("company_id", companyId).neq("status", "Converted").order("created_at", { ascending: false }).limit(25);
      if (term) query = query.or(`full_name.ilike.${term},business_name.ilike.${term},email.ilike.${term},phone.ilike.${term},tin.ilike.${term}`);
      const { data, error } = await query;
      if (error) throw error;
      return (data ?? []).map((row) => ({
        value: row.id,
        label: row.business_name || row.full_name,
        description: [row.full_name, row.email, row.phone, row.tin, row.status].filter(Boolean).join(" · ") || undefined,
      }));
    },
  });
}

export function useCrmLookupOption(recordType: CrmLookupRecordType, value: string, enabled = true) {
  const { companyId, user } = useAuth();

  return useQuery({
    queryKey: ["crm-lookup-option", companyId, user?.id, recordType, value],
    enabled: Boolean(companyId && user && value && enabled),
    staleTime: 30_000,
    queryFn: async (): Promise<CrmLookupOption | null> => {
      if (!companyId || !value) return null;

      if (recordType === "customer") {
        const { data, error } = await supabase.from("customers").select("id,name,email,phone,tin")
          .eq("company_id", companyId).eq("id", value).maybeSingle();
        if (error) throw error;
        return data ? { value: data.id, label: data.name, description: [data.email, data.phone, data.tin].filter(Boolean).join(" · ") || undefined } : null;
      }

      if (recordType === "contact") {
        const { data, error } = await supabase.from("crm_contacts").select("id,full_name,job_title,department,email,phone,customer_id")
          .eq("company_id", companyId).eq("id", value).maybeSingle();
        if (error) throw error;
        return data ? { value: data.id, label: data.full_name, description: [data.job_title, data.department, data.email, data.phone].filter(Boolean).join(" · ") || undefined, customerId: data.customer_id } : null;
      }

      const { data, error } = await supabase.from("crm_leads").select("id,full_name,business_name,email,phone,tin,status")
        .eq("company_id", companyId).eq("id", value).maybeSingle();
      if (error) throw error;
      return data ? { value: data.id, label: data.business_name || data.full_name, description: [data.full_name, data.email, data.phone, data.status].filter(Boolean).join(" · ") || undefined } : null;
    },
  });
}


/**
 * Potential duplicate matches for lead conversion, found server-side without
 * scanning the whole canonical customer directory. The conversion RPC remains
 * the final authority and repeats duplicate checks transactionally.
 */
export function useCrmPotentialCustomerMatches(lead: CrmLead | null, enabled = true) {
  const { companyId, user } = useAuth();
  return useQuery({
    queryKey: ["crm-potential-customer-matches", companyId, user?.id, lead?.id, lead?.email ?? "", lead?.tin ?? "", lead?.business_name ?? ""],
    enabled: Boolean(companyId && user && lead && enabled),
    staleTime: 10_000,
    queryFn: async (): Promise<DBCustomer[]> => {
      if (!companyId || !lead) return [];
      const clauses: string[] = [];
      const email = lead.email?.trim();
      const tin = lead.tin?.trim();
      const businessName = lead.business_name?.trim();
      if (email) clauses.push(`email.ilike.${escapePostgrestOrValue(email, false)}`);
      if (tin) clauses.push(`tin.ilike.${escapePostgrestOrValue(tin, false)}`);
      if (businessName) clauses.push(`name.ilike.${escapePostgrestOrValue(businessName, true)}`);
      if (clauses.length === 0) return [];

      const { data, error } = await supabase.from("customers").select("*")
        .eq("company_id", companyId).or(clauses.join(",")).limit(50);
      if (error) throw error;
      return findCustomerMatches(lead, (data ?? []) as DBCustomer[]);
    },
  });
}
