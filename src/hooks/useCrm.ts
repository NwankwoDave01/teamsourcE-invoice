import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import { useAuth } from "@/contexts/AuthContext";
import { supabase } from "@/integrations/supabase/client";
import type { CrmActivity, CrmContact, CrmLead } from "@/integrations/supabase/appSchema";
import { applyCrmFilterQuery, type CrmFilterConfig, type CrmSortConfig } from "@/lib/crm/filterEngine";
import { CRM_MODULE_REGISTRY } from "@/lib/crm/filterRegistry";

export interface CrmListQueryOptions {
  search?: string;
  filters?: CrmFilterConfig;
  sort?: CrmSortConfig;
}

export type CrmLeadInput = Pick<CrmLead,
  "full_name" | "business_name" | "email" | "phone" | "tin" | "source" | "assigned_user_id" | "status" | "notes" | "follow_up_at"
>;
export type CrmContactInput = Pick<CrmContact,
  "customer_id" | "full_name" | "job_title" | "department" | "email" | "phone" | "assigned_user_id" | "is_primary" | "is_active" | "notes"
>;
export type CrmActivityInput = Pick<CrmActivity,
  "lead_id" | "customer_id" | "contact_id" | "assigned_user_id" | "activity_type" | "subject" | "details" | "due_at" | "completed_at"
> & { deal_id?: string | null; remind_before_minutes?: number | null };

export function useCrmLeads(options?: CrmListQueryOptions) {
  const { companyId, user } = useAuth();
  return useQuery({
    queryKey: ["crm-leads", companyId, user?.id, options?.search ?? "", options?.filters ?? null, options?.sort ?? null],
    enabled: Boolean(companyId && user),
    queryFn: async () => {
      if (!companyId) throw new Error("An active company is required.");
      const base = supabase.from("crm_leads").select("*").eq("company_id", companyId);
      const query = applyCrmFilterQuery(base, CRM_MODULE_REGISTRY.leads, options);
      const { data, error } = await query;
      if (error) throw error;
      return (data ?? []) as CrmLead[];
    },
  });
}

export function useCreateCrmLead() {
  const { companyId } = useAuth();
  const queryClient = useQueryClient();
  return useMutation({
    mutationFn: async (input: CrmLeadInput) => {
      if (!companyId) throw new Error("An active company is required.");
      const { data, error } = await supabase.from("crm_leads")
        .insert({ ...input, company_id: companyId }).select("*").single();
      if (error) throw error;
      return data;
    },
    onSuccess: () => {
      queryClient.invalidateQueries({ queryKey: ["crm-leads", companyId] });
      queryClient.invalidateQueries({ queryKey: ["crm-dashboard-metrics", companyId] });
    },
  });
}

export function useUpdateCrmLead() {
  const { companyId } = useAuth();
  const queryClient = useQueryClient();
  return useMutation({
    mutationFn: async ({ id, ...patch }: Partial<CrmLeadInput> & { id: string }) => {
      if (!companyId) throw new Error("An active company is required.");
      const { data, error } = await supabase.from("crm_leads").update(patch)
        .eq("id", id).eq("company_id", companyId).select("*").single();
      if (error) throw error;
      return data;
    },
    onSuccess: (_lead, variables) => {
      queryClient.invalidateQueries({ queryKey: ["crm-leads", companyId] });
      queryClient.invalidateQueries({ queryKey: ["crm-lead-activities", variables.id] });
      queryClient.invalidateQueries({ queryKey: ["crm-lead-detail", companyId, variables.id] });
      queryClient.invalidateQueries({ queryKey: ["crm-lead-timeline", companyId, variables.id] });
      queryClient.invalidateQueries({ queryKey: ["crm-lead-next-action", companyId, variables.id] });
      queryClient.invalidateQueries({ queryKey: ["crm-dashboard-metrics", companyId] });
    },
  });
}

export function useCrmContacts(options?: CrmListQueryOptions) {
  const { companyId, user } = useAuth();
  return useQuery({
    queryKey: ["crm-contacts", companyId, user?.id, options?.search ?? "", options?.filters ?? null, options?.sort ?? null],
    enabled: Boolean(companyId && user),
    queryFn: async () => {
      if (!companyId) throw new Error("An active company is required.");
      const base = supabase.from("crm_contacts").select("*").eq("company_id", companyId);
      const query = applyCrmFilterQuery(base, CRM_MODULE_REGISTRY.contacts, options);
      const { data, error } = await query;
      if (error) throw error;
      return (data ?? []) as CrmContact[];
    },
  });
}

export function useCreateCrmContact() {
  const { companyId } = useAuth();
  const queryClient = useQueryClient();
  return useMutation({
    mutationFn: async (input: CrmContactInput) => {
      if (!companyId) throw new Error("An active company is required.");
      const { data, error } = await supabase.from("crm_contacts")
        .insert({ ...input, company_id: companyId }).select("*").single();
      if (error) throw error;
      return data;
    },
    onSuccess: () => queryClient.invalidateQueries({ queryKey: ["crm-contacts", companyId] }),
  });
}

export function useUpdateCrmContact() {
  const { companyId } = useAuth();
  const queryClient = useQueryClient();
  return useMutation({
    mutationFn: async ({ id, ...patch }: Partial<Omit<CrmContactInput, "customer_id">> & { id: string }) => {
      if (!companyId) throw new Error("An active company is required.");
      const { data, error } = await supabase.from("crm_contacts").update(patch)
        .eq("id", id).eq("company_id", companyId).select("*").single();
      if (error) throw error;
      return data;
    },
    onSuccess: (_contact, variables) => {
      queryClient.invalidateQueries({ queryKey: ["crm-contacts", companyId] });
      queryClient.invalidateQueries({ queryKey: ["crm-contact", variables.id] });
      queryClient.invalidateQueries({ queryKey: ["crm-contact-detail", companyId] });
    },
  });
}

export function useCrmActivities(options?: CrmListQueryOptions) {
  const { companyId, user } = useAuth();
  return useQuery({
    queryKey: ["crm-activities", companyId, user?.id, options?.search ?? "", options?.filters ?? null, options?.sort ?? null],
    enabled: Boolean(companyId && user),
    queryFn: async () => {
      if (!companyId) throw new Error("An active company is required.");
      const base = supabase.from("crm_activities").select("*").eq("company_id", companyId);
      const query = applyCrmFilterQuery(base, CRM_MODULE_REGISTRY.activities, options);
      const { data, error } = await query;
      if (error) throw error;
      return (data ?? []) as CrmActivity[];
    },
  });
}

export function useCreateCrmActivity() {
  const { companyId } = useAuth();
  const queryClient = useQueryClient();
  return useMutation({
    mutationFn: async (input: CrmActivityInput) => {
      if (!companyId) throw new Error("An active company is required.");
      const { data, error } = await supabase.from("crm_activities")
        .insert({ ...input, deal_id: input.deal_id ?? null, company_id: companyId }).select("*").single();
      if (error) throw error;
      return data;
    },
    onSuccess: () => {
      queryClient.invalidateQueries({ queryKey: ["crm-activities", companyId] });
      queryClient.invalidateQueries({ queryKey: ["crm-contact-activities", companyId] });
      queryClient.invalidateQueries({ queryKey: ["crm-lead-timeline", companyId] });
      queryClient.invalidateQueries({ queryKey: ["crm-deal-timeline", companyId] });
      queryClient.invalidateQueries({ queryKey: ["crm-lead-next-action", companyId] });
      queryClient.invalidateQueries({ queryKey: ["crm-deal-next-action", companyId] });
      queryClient.invalidateQueries({ queryKey: ["crm-deals", companyId] });
      queryClient.invalidateQueries({ queryKey: ["crm-leads", companyId] });
      queryClient.invalidateQueries({ queryKey: ["crm-contacts", companyId] });
      queryClient.invalidateQueries({ queryKey: ["crm-dashboard-metrics", companyId] });
      queryClient.invalidateQueries({ queryKey: ["crm-dashboard-summary", companyId] });
    },
  });
}

export function useUpdateCrmActivity() {
  const { companyId } = useAuth();
  const queryClient = useQueryClient();
  return useMutation({
    mutationFn: async ({ id, ...patch }: Partial<CrmActivityInput> & { id: string }) => {
      if (!companyId) throw new Error("An active company is required.");
      const { data, error } = await supabase.from("crm_activities").update(patch)
        .eq("id", id).eq("company_id", companyId).select("*").single();
      if (error) throw error;
      return data;
    },
    onSuccess: () => {
      queryClient.invalidateQueries({ queryKey: ["crm-activities", companyId] });
      queryClient.invalidateQueries({ queryKey: ["crm-contact-activities", companyId] });
      queryClient.invalidateQueries({ queryKey: ["crm-lead-timeline", companyId] });
      queryClient.invalidateQueries({ queryKey: ["crm-deal-timeline", companyId] });
      queryClient.invalidateQueries({ queryKey: ["crm-lead-next-action", companyId] });
      queryClient.invalidateQueries({ queryKey: ["crm-deal-next-action", companyId] });
      queryClient.invalidateQueries({ queryKey: ["crm-deals", companyId] });
      queryClient.invalidateQueries({ queryKey: ["crm-leads", companyId] });
      queryClient.invalidateQueries({ queryKey: ["crm-contacts", companyId] });
      queryClient.invalidateQueries({ queryKey: ["crm-dashboard-metrics", companyId] });
      queryClient.invalidateQueries({ queryKey: ["crm-dashboard-summary", companyId] });
    },
  });
}

export function useConvertCrmLead() {
  const { companyId } = useAuth();
  const queryClient = useQueryClient();
  return useMutation({
    mutationFn: async ({ leadId, existingCustomerId }: { leadId: string; existingCustomerId?: string }) => {
      if (!companyId) throw new Error("An active company is required.");
      const { data, error } = await supabase.rpc("crm_convert_lead", {
        p_lead_id: leadId,
        p_existing_customer_id: existingCustomerId ?? null,
      });
      if (error) throw error;
      if (!data || typeof data !== "object" || Array.isArray(data)
        || typeof data.customer_id !== "string" || typeof data.contact_id !== "string") {
        throw new Error("Lead conversion was not confirmed. Refresh and verify the account and contact directories.");
      }
      return { customerId: data.customer_id, contactId: data.contact_id, leadId };
    },
    onSuccess: (_result, variables) => {
      queryClient.invalidateQueries({ queryKey: ["crm-leads", companyId] });
      queryClient.invalidateQueries({ queryKey: ["crm-lead-detail", companyId, variables.leadId] });
      queryClient.invalidateQueries({ queryKey: ["crm-lead-timeline", companyId, variables.leadId] });
      queryClient.invalidateQueries({ queryKey: ["crm-lead-next-action", companyId, variables.leadId] });
      queryClient.invalidateQueries({ queryKey: ["customers", companyId] });
      queryClient.invalidateQueries({ queryKey: ["crm-contacts", companyId] });
      queryClient.invalidateQueries({ queryKey: ["crm-record-values", companyId] });
      queryClient.invalidateQueries({ queryKey: ["crm-activities", companyId] });
      queryClient.invalidateQueries({ queryKey: ["crm-dashboard-metrics", companyId] });
    },
  });
}
