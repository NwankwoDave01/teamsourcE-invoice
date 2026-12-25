import { useMutation, useQueryClient } from "@tanstack/react-query";
import { useAuth } from "@/contexts/AuthContext";
import { supabase } from "@/integrations/supabase/client";

export interface BulkUpdateCrmLeadsInput {
  leadIds: string[];
  status: string | null;
  updateAssignee: boolean;
  assignedUserId: string | null;
}

function validateBatch(ids: string[]) {
  if (!Array.isArray(ids) || ids.length < 1 || ids.length > 50) {
    throw new Error("Select between 1 and 50 records.");
  }
  if (new Set(ids).size !== ids.length) {
    throw new Error("The selection contains duplicate records.");
  }
}

export function useBulkUpdateCrmLeads() {
  const { companyId } = useAuth();
  const queryClient = useQueryClient();

  return useMutation({
    mutationFn: async (input: BulkUpdateCrmLeadsInput) => {
      validateBatch(input.leadIds);
      if (input.status === null && !input.updateAssignee) {
        throw new Error("Choose a status or an owner change.");
      }

      const { data, error } = await supabase.rpc("crm_bulk_update_leads", {
        p_lead_ids: input.leadIds,
        p_status: input.status,
        p_update_assignee: input.updateAssignee,
        p_assigned_user_id: input.assignedUserId,
      });

      if (error) throw error;
      return Number(data ?? 0);
    },
    onSuccess: (_updated, variables) => {
      queryClient.invalidateQueries({ queryKey: ["crm-leads", companyId] });
      queryClient.invalidateQueries({ queryKey: ["crm-dashboard-metrics", companyId] });

      for (const leadId of variables.leadIds) {
        queryClient.invalidateQueries({ queryKey: ["crm-lead-detail", companyId, leadId] });
        queryClient.invalidateQueries({ queryKey: ["crm-lead-timeline", companyId, leadId] });
        queryClient.invalidateQueries({ queryKey: ["crm-lead-next-action", companyId, leadId] });
        queryClient.invalidateQueries({ queryKey: ["crm-lead-activities", leadId] });
      }
    },
  });
}

export function useBulkAssignCrmDeals() {
  const { companyId } = useAuth();
  const queryClient = useQueryClient();

  return useMutation({
    mutationFn: async ({ dealIds, ownerId }: { dealIds: string[]; ownerId: string }) => {
      validateBatch(dealIds);
      if (!ownerId) throw new Error("Choose an active CRM owner.");

      const { data, error } = await supabase.rpc("crm_bulk_assign_deals", {
        p_deal_ids: dealIds,
        p_owner_id: ownerId,
      });

      if (error) throw error;
      return Number(data ?? 0);
    },
    onSuccess: (_updated, variables) => {
      queryClient.invalidateQueries({ queryKey: ["crm-deals", companyId] });
      queryClient.invalidateQueries({ queryKey: ["crm-deal-pipeline-metrics", companyId] });

      for (const dealId of variables.dealIds) {
        queryClient.invalidateQueries({ queryKey: ["crm-deal-detail", companyId, dealId] });
        queryClient.invalidateQueries({ queryKey: ["crm-deal-timeline", companyId, dealId] });
        queryClient.invalidateQueries({ queryKey: ["crm-deal-next-action", companyId, dealId] });
      }
    },
  });
}

export function useBulkMoveCrmDealsStage() {
  const { companyId } = useAuth();
  const queryClient = useQueryClient();

  return useMutation({
    mutationFn: async ({ dealIds, stageId }: { dealIds: string[]; stageId: string }) => {
      validateBatch(dealIds);
      if (!stageId) throw new Error("Choose a destination stage.");

      const { data, error } = await supabase.rpc("crm_bulk_move_deals_stage", {
        p_deal_ids: dealIds,
        p_stage_id: stageId,
      });

      if (error) throw error;
      return Number(data ?? 0);
    },
    onSuccess: (_updated, variables) => {
      queryClient.invalidateQueries({ queryKey: ["crm-deals", companyId] });
      queryClient.invalidateQueries({ queryKey: ["crm-deal-stage-history", companyId] });
      queryClient.invalidateQueries({ queryKey: ["crm-deal-pipeline-metrics", companyId] });
      queryClient.invalidateQueries({ queryKey: ["crm-deal-date-metrics", companyId] });
      queryClient.invalidateQueries({ queryKey: ["crm-deal-stage-ageing-metrics", companyId] });

      for (const dealId of variables.dealIds) {
        queryClient.invalidateQueries({ queryKey: ["crm-deal-detail", companyId, dealId] });
        queryClient.invalidateQueries({ queryKey: ["crm-deal-timeline", companyId, dealId] });
      }
    },
  });
}

export interface BulkUpdateCrmContactsInput {
  contactIds: string[];
  isActive: boolean | null;
  updateAssignee: boolean;
  assignedUserId: string | null;
}

export function useBulkUpdateCrmContacts() {
  const { companyId } = useAuth();
  const queryClient = useQueryClient();

  return useMutation({
    mutationFn: async (input: BulkUpdateCrmContactsInput) => {
      validateBatch(input.contactIds);
      if (input.isActive === null && !input.updateAssignee) {
        throw new Error("Choose an active status or an owner change.");
      }

      const { data, error } = await supabase.rpc("crm_bulk_update_contacts", {
        p_contact_ids: input.contactIds,
        p_is_active: input.isActive,
        p_update_assignee: input.updateAssignee,
        p_assigned_user_id: input.assignedUserId,
      });

      if (error) throw error;
      return Number(data ?? 0);
    },
    onSuccess: (_updated, variables) => {
      queryClient.invalidateQueries({ queryKey: ["crm-contacts", companyId] });
      queryClient.invalidateQueries({ queryKey: ["crm-facet-counts", companyId, "contacts"] });
      for (const contactId of variables.contactIds) {
        queryClient.invalidateQueries({ queryKey: ["crm-contact-detail", companyId, contactId] });
      }
    },
  });
}

export interface BulkUpdateCrmActivitiesInput {
  activityIds: string[];
  markComplete: boolean | null;
  updateAssignee: boolean;
  assignedUserId: string | null;
  dueAt?: string | null;
}

export function useBulkUpdateCrmActivities() {
  const { companyId } = useAuth();
  const queryClient = useQueryClient();

  return useMutation({
    mutationFn: async (input: BulkUpdateCrmActivitiesInput) => {
      validateBatch(input.activityIds);
      if (input.markComplete === null && !input.updateAssignee && input.dueAt === undefined) {
        throw new Error("Choose a completion status, owner, or due date change.");
      }

      const { data, error } = await supabase.rpc("crm_bulk_update_activities", {
        p_activity_ids: input.activityIds,
        p_mark_complete: input.markComplete,
        p_update_assignee: input.updateAssignee,
        p_assigned_user_id: input.assignedUserId,
        p_due_at: input.dueAt ?? null,
      });

      if (error) throw error;
      return Number(data ?? 0);
    },
    onSuccess: () => {
      queryClient.invalidateQueries({ queryKey: ["crm-activities", companyId] });
      queryClient.invalidateQueries({ queryKey: ["crm-dashboard-metrics", companyId] });
      queryClient.invalidateQueries({ queryKey: ["crm-dashboard-summary", companyId] });
      queryClient.invalidateQueries({ queryKey: ["crm-facet-counts", companyId, "activities"] });
    },
  });
}