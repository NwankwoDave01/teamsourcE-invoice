import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import { useAuth } from "@/contexts/AuthContext";
import { supabase } from "@/integrations/supabase/client";
import type { CrmActivity, CrmLead } from "@/integrations/supabase/appSchema";

export type CrmLeadInput = Pick<CrmLead,
  "full_name" | "business_name" | "email" | "phone" | "tin" | "source" | "assigned_user_id" | "status" | "notes" | "follow_up_at"
>;
export type CrmActivityInput = Pick<CrmActivity,
  "lead_id" | "customer_id" | "activity_type" | "subject" | "details" | "due_at" | "completed_at"
>;

export function useCrmLeads() {
  const { companyId, user } = useAuth();
  return useQuery({
    queryKey: ["crm-leads", companyId, user?.id],
    enabled: Boolean(companyId && user),
    queryFn: async () => {
      if (!companyId) throw new Error("An active company is required.");
      const { data, error } = await supabase
        .from("crm_leads")
        .select("*")
        .eq("company_id", companyId)
        .order("created_at", { ascending: false });
      if (error) throw error;
      return data ?? [];
    },
  });
}

export function useCreateCrmLead() {
  const { companyId } = useAuth();
  const queryClient = useQueryClient();
  return useMutation({
    mutationFn: async (input: CrmLeadInput) => {
      if (!companyId) throw new Error("An active company is required.");
      const { data, error } = await supabase
        .from("crm_leads")
        .insert({ ...input, company_id: companyId })
        .select("*")
        .single();
      if (error) throw error;
      return data;
    },
    onSuccess: () => queryClient.invalidateQueries({ queryKey: ["crm-leads", companyId] }),
  });
}

export function useUpdateCrmLead() {
  const { companyId } = useAuth();
  const queryClient = useQueryClient();
  return useMutation({
    mutationFn: async ({ id, ...patch }: Partial<CrmLeadInput> & { id: string }) => {
      if (!companyId) throw new Error("An active company is required.");
      const { data, error } = await supabase
        .from("crm_leads")
        .update(patch)
        .eq("id", id)
        .eq("company_id", companyId)
        .select("*")
        .single();
      if (error) throw error;
      return data;
    },
    onSuccess: (_lead, variables) => {
      queryClient.invalidateQueries({ queryKey: ["crm-leads", companyId] });
      queryClient.invalidateQueries({ queryKey: ["crm-lead-activities", variables.id] });
    },
  });
}

export function useCrmActivities() {
  const { companyId, user } = useAuth();
  return useQuery({
    queryKey: ["crm-activities", companyId, user?.id],
    enabled: Boolean(companyId && user),
    queryFn: async () => {
      if (!companyId) throw new Error("An active company is required.");
      const { data, error } = await supabase
        .from("crm_activities")
        .select("*")
        .eq("company_id", companyId)
        .order("created_at", { ascending: false });
      if (error) throw error;
      return data ?? [];
    },
  });
}

export function useCreateCrmActivity() {
  const { companyId } = useAuth();
  const queryClient = useQueryClient();
  return useMutation({
    mutationFn: async (input: CrmActivityInput) => {
      if (!companyId) throw new Error("An active company is required.");
      const { data, error } = await supabase
        .from("crm_activities")
        .insert({ ...input, company_id: companyId })
        .select("*")
        .single();
      if (error) throw error;
      return data;
    },
    onSuccess: () => {
      queryClient.invalidateQueries({ queryKey: ["crm-activities", companyId] });
      queryClient.invalidateQueries({ queryKey: ["crm-leads", companyId] });
    },
  });
}

export function useUpdateCrmActivity() {
  const { companyId } = useAuth();
  const queryClient = useQueryClient();
  return useMutation({
    mutationFn: async ({ id, ...patch }: Partial<CrmActivityInput> & { id: string }) => {
      if (!companyId) throw new Error("An active company is required.");
      const { data, error } = await supabase
        .from("crm_activities")
        .update(patch)
        .eq("id", id)
        .eq("company_id", companyId)
        .select("*")
        .single();
      if (error) throw error;
      return data;
    },
    onSuccess: () => queryClient.invalidateQueries({ queryKey: ["crm-activities", companyId] }),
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
      if (!data || typeof data !== "object" || Array.isArray(data) || typeof data.customer_id !== "string") {
        throw new Error("Lead conversion was not confirmed. Refresh and verify the customer directory.");
      }
      return { customerId: data.customer_id, leadId };
    },
    onSuccess: () => {
      queryClient.invalidateQueries({ queryKey: ["crm-leads", companyId] });
      queryClient.invalidateQueries({ queryKey: ["customers", companyId] });
      queryClient.invalidateQueries({ queryKey: ["crm-activities", companyId] });
    },
  });
}
