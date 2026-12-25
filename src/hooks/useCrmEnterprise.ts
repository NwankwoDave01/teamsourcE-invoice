import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import { useAuth } from "@/contexts/AuthContext";
import { supabase } from "@/integrations/supabase/client";
import type {
  CrmAccountProfile,
  CrmAnalyticsReportResult,
  CrmApiToken,
  CrmApprovalProcess,
  CrmApprovalRequest,
  CrmAssignmentRule,
  CrmAttachment,
  CrmChannelConnection,
  CrmDashboardSummaryResult,
  CrmFacetCountsResult,
  CrmGlobalSearchResult,
  CrmImportJob,
  CrmInAppNotification,
  CrmModuleKey,
  CrmNote,
  CrmOrgVariable,
  CrmRecycleBinRow,
  CrmRetentionPolicy,
  CrmSavedReport,
  CrmScoringRule,
  CrmUserPreference,
  CrmWebform,
  CrmWebhook,
  CrmWebhookDelivery,
  CrmWorkflow,
  CrmWorkflowRun,
} from "@/integrations/supabase/appSchema";
import type { Json } from "@/integrations/supabase/types";

export function isMigrationMissingError(error: unknown): boolean {
  if (!error || typeof error !== "object") return false;
  const e = error as { code?: string; message?: string; status?: number };
  const code = e.code ?? "";
  const msg = (e.message ?? "").toLowerCase();
  if (["42P01", "42883", "PGRST202", "PGRST205"].includes(code)) return true;
  if (
    msg.includes("could not find the function") ||
    msg.includes("could not find the table") ||
    msg.includes("does not exist") ||
    msg.includes("schema cache")
  ) {
    return true;
  }
  return false;
}

export type CrmRecordLink = {
  leadId?: string | null;
  contactId?: string | null;
  customerId?: string | null;
  dealId?: string | null;
};

export function useCrmFacetCounts(moduleKey: CrmModuleKey, enabled = true) {
  const { companyId, user } = useAuth();
  return useQuery({
    queryKey: ["crm-facet-counts", companyId, user?.id, moduleKey],
    enabled: Boolean(companyId && user && enabled),
    staleTime: 20_000,
    retry: false,
    queryFn: async (): Promise<{ data: CrmFacetCountsResult | null; migrationPending: boolean }> => {
      if (!companyId) return { data: null, migrationPending: false };
      const { data, error } = await supabase.rpc("crm_get_module_facet_counts", {
        _company_id: companyId,
        _module_key: moduleKey,
      });
      if (error) {
        if (isMigrationMissingError(error)) return { data: null, migrationPending: true };
        throw error;
      }
      return { data: (data as unknown as CrmFacetCountsResult) ?? null, migrationPending: false };
    },
  });
}

export function useCrmGlobalSearch(queryText: string, enabled = true) {
  const { companyId, user } = useAuth();
  const trimmed = queryText.trim();
  return useQuery({
    queryKey: ["crm-global-search", companyId, user?.id, trimmed],
    enabled: Boolean(companyId && user && enabled && trimmed.length >= 2),
    staleTime: 10_000,
    retry: false,
    queryFn: async (): Promise<{ results: CrmGlobalSearchResult[]; migrationPending: boolean }> => {
      if (!companyId || trimmed.length < 2) return { results: [], migrationPending: false };
      const { data, error } = await supabase.rpc("crm_global_search", {
        _company_id: companyId,
        _query: trimmed,
        _limit: 24,
      });
      if (error) {
        if (isMigrationMissingError(error)) {
          // Graceful read-only fallback against existing live CRM tables (no fake rows).
          const safe = `"%${trimmed.replace(/\\/g, "\\\\").replace(/"/g, '\\"') }%"`;
          const [leadsRes, contactsRes, dealsRes, accountsRes] = await Promise.all([
            supabase.from("crm_leads").select("id,full_name,business_name,status").eq("company_id", companyId).or(`full_name.ilike.${safe},business_name.ilike.${safe},email.ilike.${safe}`).limit(6),
            supabase.from("crm_contacts").select("id,full_name,job_title,email").eq("company_id", companyId).or(`full_name.ilike.${safe},email.ilike.${safe},job_title.ilike.${safe}`).limit(6),
            supabase.from("crm_deals").select("id,title,amount,currency").eq("company_id", companyId).ilike("title", `%${trimmed}%`).limit(6),
            supabase.from("customers").select("id,name,email,city").eq("company_id", companyId).or(`name.ilike.${safe},email.ilike.${safe}`).limit(6),
          ]);
          const results: CrmGlobalSearchResult[] = [
            ...(leadsRes.data ?? []).map((l) => ({
              entity_type: "lead" as const,
              entity_id: l.id,
              title: l.full_name,
              subtitle: l.business_name,
              badge: l.status,
              path: `/app/crm/leads/${l.id}`,
            })),
            ...(contactsRes.data ?? []).map((c) => ({
              entity_type: "contact" as const,
              entity_id: c.id,
              title: c.full_name,
              subtitle: c.job_title ?? c.email,
              badge: "Contact",
              path: `/app/crm/contacts/${c.id}`,
            })),
            ...(dealsRes.data ?? []).map((d) => ({
              entity_type: "deal" as const,
              entity_id: d.id,
              title: d.title,
              subtitle: `${d.currency} ${Number(d.amount ?? 0).toLocaleString()}`,
              badge: "Deal",
              path: `/app/crm/deals/${d.id}`,
            })),
            ...(accountsRes.data ?? []).map((a) => ({
              entity_type: "account" as const,
              entity_id: a.id,
              title: a.name,
              subtitle: a.city ?? a.email,
              badge: "Account",
              path: `/app/crm/accounts/${a.id}`,
            })),
          ];
          return { results, migrationPending: true };
        }
        throw error;
      }
      return { results: (data ?? []) as CrmGlobalSearchResult[], migrationPending: false };
    },
  });
}

export function useCrmDashboardSummary(params: { from?: string | null; to?: string | null; ownerId?: string | null }) {
  const { companyId, user } = useAuth();
  return useQuery({
    queryKey: ["crm-dashboard-summary", companyId, user?.id, params.from ?? null, params.to ?? null, params.ownerId ?? null],
    enabled: Boolean(companyId && user),
    staleTime: 25_000,
    retry: false,
    queryFn: async (): Promise<{ data: CrmDashboardSummaryResult | null; migrationPending: boolean }> => {
      if (!companyId) return { data: null, migrationPending: false };
      const { data, error } = await supabase.rpc("crm_dashboard_summary", {
        _company_id: companyId,
        _from: params.from ?? null,
        _to: params.to ?? null,
        _owner_id: params.ownerId ?? null,
      });
      if (error) {
        if (isMigrationMissingError(error)) return { data: null, migrationPending: true };
        throw error;
      }
      return { data: (data as unknown as CrmDashboardSummaryResult) ?? null, migrationPending: false };
    },
  });
}

export function useCrmAnalyticsReport(params: {
  reportType?: string;
  from?: string | null;
  to?: string | null;
  pipelineId?: string | null;
  ownerId?: string | null;
}) {
  const { companyId, user } = useAuth();
  return useQuery({
    queryKey: [
      "crm-analytics-report",
      companyId,
      user?.id,
      params.reportType ?? "sales",
      params.from ?? null,
      params.to ?? null,
      params.pipelineId ?? null,
      params.ownerId ?? null,
    ],
    enabled: Boolean(companyId && user),
    staleTime: 25_000,
    retry: false,
    queryFn: async (): Promise<{ data: CrmAnalyticsReportResult | null; migrationPending: boolean }> => {
      if (!companyId) return { data: null, migrationPending: false };
      const { data, error } = await supabase.rpc("crm_analytics_report", {
        _company_id: companyId,
        _report_type: params.reportType ?? "sales",
        _from: params.from ?? null,
        _to: params.to ?? null,
        _pipeline_id: params.pipelineId ?? null,
        _owner_id: params.ownerId ?? null,
      });
      if (error) {
        if (isMigrationMissingError(error)) return { data: null, migrationPending: true };
        throw error;
      }
      return { data: (data as unknown as CrmAnalyticsReportResult) ?? null, migrationPending: false };
    },
  });
}

// ---------------------------------------------------------------------------
// Notes (crm_notes)
// ---------------------------------------------------------------------------
export function useCrmNotes(link: CrmRecordLink, enabled = true) {
  const { companyId, user } = useAuth();
  const hasLink = Boolean(link.leadId || link.contactId || link.customerId || link.dealId);
  return useQuery({
    queryKey: ["crm-notes", companyId, link.leadId ?? null, link.contactId ?? null, link.customerId ?? null, link.dealId ?? null],
    enabled: Boolean(companyId && user && enabled && hasLink),
    retry: false,
    queryFn: async (): Promise<{ rows: CrmNote[]; migrationPending: boolean }> => {
      if (!companyId) return { rows: [], migrationPending: false };
      let q = supabase.from("crm_notes").select("*").eq("company_id", companyId);
      if (link.leadId) q = q.eq("lead_id", link.leadId);
      if (link.contactId) q = q.eq("contact_id", link.contactId);
      if (link.customerId) q = q.eq("customer_id", link.customerId);
      if (link.dealId) q = q.eq("deal_id", link.dealId);
      const { data, error } = await q.order("is_pinned", { ascending: false }).order("created_at", { ascending: false });
      if (error) {
        if (isMigrationMissingError(error)) return { rows: [], migrationPending: true };
        throw error;
      }
      return { rows: (data ?? []) as CrmNote[], migrationPending: false };
    },
  });
}

export function useCreateCrmNote(link: CrmRecordLink) {
  const { companyId, user } = useAuth();
  const qc = useQueryClient();
  return useMutation({
    mutationFn: async (input: { title?: string; body: string }) => {
      if (!companyId || !user) throw new Error("Authentication required.");
      const body = input.body.trim();
      if (!body) throw new Error("Note content is required.");
      const { data, error } = await supabase
        .from("crm_notes")
        .insert({
          company_id: companyId,
          lead_id: link.leadId ?? null,
          contact_id: link.contactId ?? null,
          customer_id: link.customerId ?? null,
          deal_id: link.dealId ?? null,
          title: input.title?.trim() || null,
          body,
        })
        .select("*")
        .single();
      if (error) throw error;
      return data as CrmNote;
    },
    onSuccess: () => qc.invalidateQueries({ queryKey: ["crm-notes", companyId] }),
  });
}

export function useUpdateCrmNote() {
  const { companyId } = useAuth();
  const qc = useQueryClient();
  return useMutation({
    mutationFn: async (input: { id: string; title?: string | null; body?: string; is_pinned?: boolean }) => {
      if (!companyId) throw new Error("Company required.");
      const { data, error } = await supabase
        .from("crm_notes")
        .update({ title: input.title, body: input.body, is_pinned: input.is_pinned })
        .eq("company_id", companyId)
        .eq("id", input.id)
        .select("*")
        .single();
      if (error) throw error;
      return data as CrmNote;
    },
    onSuccess: () => qc.invalidateQueries({ queryKey: ["crm-notes", companyId] }),
  });
}

export function useDeleteCrmNote() {
  const { companyId } = useAuth();
  const qc = useQueryClient();
  return useMutation({
    mutationFn: async (id: string) => {
      if (!companyId) throw new Error("Company required.");
      const { error } = await supabase.from("crm_notes").delete().eq("company_id", companyId).eq("id", id);
      if (error) throw error;
    },
    onSuccess: () => qc.invalidateQueries({ queryKey: ["crm-notes", companyId] }),
  });
}

// ---------------------------------------------------------------------------
// Attachments (crm_attachments)
// ---------------------------------------------------------------------------
export function useCrmAttachments(link: CrmRecordLink, enabled = true) {
  const { companyId, user } = useAuth();
  const hasLink = Boolean(link.leadId || link.contactId || link.customerId || link.dealId);
  return useQuery({
    queryKey: ["crm-attachments", companyId, link.leadId ?? null, link.contactId ?? null, link.customerId ?? null, link.dealId ?? null],
    enabled: Boolean(companyId && user && enabled && hasLink),
    retry: false,
    queryFn: async (): Promise<{ rows: CrmAttachment[]; migrationPending: boolean }> => {
      if (!companyId) return { rows: [], migrationPending: false };
      let q = supabase.from("crm_attachments").select("*").eq("company_id", companyId);
      if (link.leadId) q = q.eq("lead_id", link.leadId);
      if (link.contactId) q = q.eq("contact_id", link.contactId);
      if (link.customerId) q = q.eq("customer_id", link.customerId);
      if (link.dealId) q = q.eq("deal_id", link.dealId);
      const { data, error } = await q.order("created_at", { ascending: false });
      if (error) {
        if (isMigrationMissingError(error)) return { rows: [], migrationPending: true };
        throw error;
      }
      return { rows: (data ?? []) as CrmAttachment[], migrationPending: false };
    },
  });
}

export function useCreateCrmAttachment(link: CrmRecordLink) {
  const { companyId, user } = useAuth();
  const qc = useQueryClient();
  return useMutation({
    mutationFn: async (file: File) => {
      if (!companyId || !user) throw new Error("Authentication required.");
      if (file.size > 20 * 1024 * 1024) throw new Error("File must be 20 MB or smaller.");
      const safeName = file.name.replace(/[^a-zA-Z0-9._-]/g, "_").slice(0, 120);
      const storagePath = `${companyId}/${crypto.randomUUID()}-${safeName}`;
      const bucket = "crm-attachments";
      const upload = await supabase.storage.from(bucket).upload(storagePath, file, { upsert: false });
      if (upload.error) {
        throw new Error(`Storage upload failed (${upload.error.message}). Ensure the private "${bucket}" bucket is provisioned.`);
      }
      const { data, error } = await supabase
        .from("crm_attachments")
        .insert({
          company_id: companyId,
          lead_id: link.leadId ?? null,
          contact_id: link.contactId ?? null,
          customer_id: link.customerId ?? null,
          deal_id: link.dealId ?? null,
          file_name: file.name.slice(0, 200),
          content_type: file.type || "application/octet-stream",
          file_size: file.size,
          storage_bucket: bucket,
          storage_path: storagePath,
        })
        .select("*")
        .single();
      if (error) {
        await supabase.storage.from(bucket).remove([storagePath]).catch(() => undefined);
        throw error;
      }
      return data as CrmAttachment;
    },
    onSuccess: () => qc.invalidateQueries({ queryKey: ["crm-attachments", companyId] }),
  });
}

export function useDeleteCrmAttachment() {
  const { companyId } = useAuth();
  const qc = useQueryClient();
  return useMutation({
    mutationFn: async (row: CrmAttachment) => {
      if (!companyId) throw new Error("Company required.");
      const { error } = await supabase.from("crm_attachments").delete().eq("company_id", companyId).eq("id", row.id);
      if (error) throw error;
      await supabase.storage.from(row.storage_bucket).remove([row.storage_path]).catch(() => undefined);
    },
    onSuccess: () => qc.invalidateQueries({ queryKey: ["crm-attachments", companyId] }),
  });
}

// ---------------------------------------------------------------------------
// Account Sidecar Profiles (crm_account_profiles)
// ---------------------------------------------------------------------------
export function useCrmAccountProfiles() {
  const { companyId, user } = useAuth();
  return useQuery({
    queryKey: ["crm-account-profiles", companyId],
    enabled: Boolean(companyId && user),
    retry: false,
    queryFn: async (): Promise<{ rows: CrmAccountProfile[]; migrationPending: boolean }> => {
      if (!companyId) return { rows: [], migrationPending: false };
      const { data, error } = await supabase.from("crm_account_profiles").select("*").eq("company_id", companyId);
      if (error) {
        if (isMigrationMissingError(error)) return { rows: [], migrationPending: true };
        throw error;
      }
      return { rows: (data ?? []) as CrmAccountProfile[], migrationPending: false };
    },
  });
}

export function useUpsertCrmAccountProfile() {
  const { companyId } = useAuth();
  const qc = useQueryClient();
  return useMutation({
    mutationFn: async (profile: Partial<Omit<CrmAccountProfile, "created_at" | "updated_at">> & { customer_id: string }) => {
      if (!companyId) throw new Error("Company required.");
      const { data, error } = await supabase
        .from("crm_account_profiles")
        .upsert({ ...profile, company_id: companyId }, { onConflict: "customer_id" })
        .select("*")
        .single();
      if (error) throw error;
      return data as CrmAccountProfile;
    },
    onSuccess: () => qc.invalidateQueries({ queryKey: ["crm-account-profiles", companyId] }),
  });
}

// ---------------------------------------------------------------------------
// User Preferences (crm_user_preferences)
// ---------------------------------------------------------------------------
export function useCrmUserPreferences() {
  const { companyId, user } = useAuth();
  return useQuery({
    queryKey: ["crm-user-preferences", companyId, user?.id],
    enabled: Boolean(companyId && user),
    retry: false,
    queryFn: async (): Promise<CrmUserPreference | null> => {
      if (!companyId || !user) return null;
      const { data, error } = await supabase
        .from("crm_user_preferences")
        .select("*")
        .eq("company_id", companyId)
        .eq("user_id", user.id)
        .maybeSingle();
      if (error) {
        if (isMigrationMissingError(error)) return null;
        throw error;
      }
      return (data as CrmUserPreference) ?? null;
    },
  });
}

// ---------------------------------------------------------------------------
// In-App Notifications (crm_in_app_notifications)
// ---------------------------------------------------------------------------
export function useCrmNotifications() {
  const { companyId, user } = useAuth();
  return useQuery({
    queryKey: ["crm-notifications", companyId, user?.id],
    enabled: Boolean(companyId && user),
    refetchInterval: 60_000,
    retry: false,
    queryFn: async (): Promise<{ rows: CrmInAppNotification[]; migrationPending: boolean }> => {
      if (!companyId || !user) return { rows: [], migrationPending: false };
      const { data, error } = await supabase
        .from("crm_in_app_notifications")
        .select("*")
        .eq("company_id", companyId)
        .eq("user_id", user.id)
        .order("created_at", { ascending: false })
        .limit(20);
      if (error) {
        if (isMigrationMissingError(error)) return { rows: [], migrationPending: true };
        throw error;
      }
      return { rows: (data ?? []) as CrmInAppNotification[], migrationPending: false };
    },
  });
}

export function useMarkCrmNotificationRead() {
  const { companyId, user } = useAuth();
  const qc = useQueryClient();
  return useMutation({
    mutationFn: async (id: string | "all") => {
      if (!companyId || !user) return;
      let q = supabase.from("crm_in_app_notifications").update({ read_at: new Date().toISOString() }).eq("company_id", companyId).eq("user_id", user.id);
      if (id !== "all") q = q.eq("id", id);
      else q = q.is("read_at", null);
      const { error } = await q;
      if (error) throw error;
    },
    onSuccess: () => qc.invalidateQueries({ queryKey: ["crm-notifications", companyId, user?.id] }),
  });
}

// ---------------------------------------------------------------------------
// Saved Reports (crm_saved_reports)
// ---------------------------------------------------------------------------
export function useCrmSavedReports() {
  const { companyId, user } = useAuth();
  return useQuery({
    queryKey: ["crm-saved-reports", companyId],
    enabled: Boolean(companyId && user),
    retry: false,
    queryFn: async (): Promise<{ rows: CrmSavedReport[]; migrationPending: boolean }> => {
      if (!companyId) return { rows: [], migrationPending: false };
      const { data, error } = await supabase
        .from("crm_saved_reports")
        .select("*")
        .eq("company_id", companyId)
        .order("updated_at", { ascending: false });
      if (error) {
        if (isMigrationMissingError(error)) return { rows: [], migrationPending: true };
        throw error;
      }
      return { rows: (data ?? []) as CrmSavedReport[], migrationPending: false };
    },
  });
}

export function useSaveCrmReport() {
  const { companyId, user } = useAuth();
  const qc = useQueryClient();
  return useMutation({
    mutationFn: async (input: { name: string; description?: string; report_type: CrmSavedReport["report_type"]; visibility: "personal" | "shared"; config: Json }) => {
      if (!companyId || !user) throw new Error("Authentication required.");
      const { data, error } = await supabase
        .from("crm_saved_reports")
        .insert({
          company_id: companyId,
          name: input.name.trim(),
          description: input.description?.trim() || null,
          report_type: input.report_type,
          visibility: input.visibility,
          config: input.config,
        })
        .select("*")
        .single();
      if (error) throw error;
      return data as CrmSavedReport;
    },
    onSuccess: () => qc.invalidateQueries({ queryKey: ["crm-saved-reports", companyId] }),
  });
}

export function useDeleteCrmReport() {
  const { companyId } = useAuth();
  const qc = useQueryClient();
  return useMutation({
    mutationFn: async (id: string) => {
      if (!companyId) throw new Error("Company required.");
      const { error } = await supabase.from("crm_saved_reports").delete().eq("company_id", companyId).eq("id", id);
      if (error) throw error;
    },
    onSuccess: () => qc.invalidateQueries({ queryKey: ["crm-saved-reports", companyId] }),
  });
}

// ---------------------------------------------------------------------------
// Generic Phase 7 Table Hook Helper
// ---------------------------------------------------------------------------
function useCompanyTableQuery<T>(tableName: string, queryKey: string, orderBy = "created_at", enabled = true) {
  const { companyId, user } = useAuth();
  return useQuery({
    queryKey: [queryKey, companyId],
    enabled: Boolean(companyId && user && enabled),
    retry: false,
    queryFn: async (): Promise<{ rows: T[]; migrationPending: boolean }> => {
      if (!companyId) return { rows: [], migrationPending: false };
      // eslint-disable-next-line @typescript-eslint/no-explicit-any
      const { data, error } = await (supabase.from(tableName as any) as any)
        .select("*")
        .eq("company_id", companyId)
        .order(orderBy, { ascending: false });
      if (error) {
        if (isMigrationMissingError(error)) return { rows: [], migrationPending: true };
        throw error;
      }
      return { rows: (data ?? []) as T[], migrationPending: false };
    },
  });
}

export const useCrmWorkflows = (enabled = true) => useCompanyTableQuery<CrmWorkflow>("crm_workflows", "crm-workflows", "updated_at", enabled);
export const useCrmWorkflowRuns = (enabled = true) => useCompanyTableQuery<CrmWorkflowRun>("crm_workflow_runs", "crm-workflow-runs", "executed_at", enabled);
export const useCrmAssignmentRules = (enabled = true) => useCompanyTableQuery<CrmAssignmentRule>("crm_assignment_rules", "crm-assignment-rules", "priority", enabled);
export const useCrmScoringRules = (enabled = true) => useCompanyTableQuery<CrmScoringRule>("crm_scoring_rules", "crm-scoring-rules", "created_at", enabled);
export const useCrmApprovalProcesses = (enabled = true) => useCompanyTableQuery<CrmApprovalProcess>("crm_approval_processes", "crm-approval-processes", "created_at", enabled);
export const useCrmApprovalRequests = (enabled = true) => useCompanyTableQuery<CrmApprovalRequest>("crm_approval_requests", "crm-approval-requests", "created_at", enabled);
export const useCrmImportJobs = (enabled = true) => useCompanyTableQuery<CrmImportJob>("crm_import_jobs", "crm-import-jobs", "created_at", enabled);
export const useCrmRecycleBin = (enabled = true) => useCompanyTableQuery<CrmRecycleBinRow>("crm_recycle_bin", "crm-recycle-bin", "deleted_at", enabled);
export const useCrmRetentionPolicies = (enabled = true) => useCompanyTableQuery<CrmRetentionPolicy>("crm_retention_policies", "crm-retention-policies", "updated_at", enabled);
export const useCrmWebhooks = (enabled = true) => useCompanyTableQuery<CrmWebhook>("crm_webhooks", "crm-webhooks", "created_at", enabled);
export const useCrmWebhookDeliveries = (enabled = true) => useCompanyTableQuery<CrmWebhookDelivery>("crm_webhook_deliveries", "crm-webhook-deliveries", "created_at", enabled);
export const useCrmApiTokens = (enabled = true) => useCompanyTableQuery<CrmApiToken>("crm_api_tokens", "crm-api-tokens", "created_at", enabled);
export const useCrmOrgVariables = (enabled = true) => useCompanyTableQuery<CrmOrgVariable>("crm_org_variables", "crm-org-variables", "updated_at", enabled);
export const useCrmWebforms = (enabled = true) => useCompanyTableQuery<CrmWebform>("crm_webforms", "crm-webforms", "created_at", enabled);
export const useCrmChannelConnections = (enabled = true) => useCompanyTableQuery<CrmChannelConnection>("crm_channel_connections", "crm-channel-connections", "updated_at", enabled);

export function useDecideCrmApprovalRequest() {
  const { companyId } = useAuth();
  const qc = useQueryClient();
  return useMutation({
    mutationFn: async (input: { requestId: string; decision: "approved" | "rejected" | "cancelled"; note?: string }) => {
      const { data, error } = await supabase.rpc("crm_decide_approval_request", {
        _request_id: input.requestId,
        _decision: input.decision,
        _note: input.note?.trim() || null,
      });
      if (error) throw error;
      return data;
    },
    onSuccess: () => {
      qc.invalidateQueries({ queryKey: ["crm-approval-requests", companyId] });
      qc.invalidateQueries({ queryKey: ["crm-notifications", companyId] });
    },
  });
}

export async function sha256Hex(value: string): Promise<string> {
  const bytes = new TextEncoder().encode(value);
  const digest = await crypto.subtle.digest("SHA-256", bytes);
  return Array.from(new Uint8Array(digest)).map((b) => b.toString(16).padStart(2, "0")).join("");
}
