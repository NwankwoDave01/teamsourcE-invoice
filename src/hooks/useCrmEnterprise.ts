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
import { refreshCrm } from "@/hooks/useCrmRecordCare";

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
  /** A record in one of the company's own modules. */
  customRecordId?: string | null;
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
      const raw = (data ?? {}) as { views?: Record<string, number>; system_views?: Record<string, number>; facets?: Record<string, Record<string, number>> };
      return {
        data: data
          ? {
              system_views: raw.system_views ?? raw.views ?? {},
              facets: raw.facets ?? {},
            }
          : null,
        migrationPending: false,
      };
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
      const rows = (Array.isArray(data) ? data : []) as Array<{
        module_key?: string;
        record_id?: string;
        entity_type?: CrmGlobalSearchResult["entity_type"];
        entity_id?: string;
        title?: string;
        subtitle?: string | null;
        badge?: string | null;
        route?: string;
        path?: string;
      }>;
      const mapped: CrmGlobalSearchResult[] = rows.map((r) => {
        const mod = r.module_key ?? r.entity_type ?? "lead";
        const entityType: CrmGlobalSearchResult["entity_type"] =
          mod === "leads" || mod === "lead"
            ? "lead"
            : mod === "contacts" || mod === "contact"
              ? "contact"
              : mod === "deals" || mod === "deal"
                ? "deal"
                : mod === "accounts" || mod === "account"
                  ? "account"
                  : "activity";
        return {
          entity_type: entityType,
          entity_id: String(r.record_id ?? r.entity_id ?? ""),
          title: String(r.title ?? ""),
          subtitle: r.subtitle ?? null,
          badge: r.badge ?? null,
          path: String(r.route ?? r.path ?? "/app/crm"),
        };
      });
      return { results: mapped, migrationPending: false };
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
      if (!data || typeof data !== "object") return { data: null, migrationPending: false };
      const raw = data as Record<string, unknown>;
      const kpis = (raw.kpis ?? {}) as Record<string, number>;
      const rawFunnel = (Array.isArray(raw.pipeline_stages) ? raw.pipeline_stages : Array.isArray(raw.pipeline_funnel) ? raw.pipeline_funnel : []) as Array<Record<string, unknown>>;
      const rawActs = (Array.isArray(raw.my_activities) ? raw.my_activities : Array.isArray(raw.upcoming_activities) ? raw.upcoming_activities : []) as Array<Record<string, unknown>>;
      const rawRecs = (Array.isArray(raw.recent_records) ? raw.recent_records : []) as Array<Record<string, unknown>>;
      const normalized: CrmDashboardSummaryResult = {
        period: (raw.period as CrmDashboardSummaryResult["period"]) ?? {
          from: params.from ?? "",
          to: params.to ?? "",
          prev_from: "",
          prev_to: "",
        },
        kpis: {
          new_leads: Number(kpis.new_leads ?? 0),
          prev_new_leads: Number(kpis.prev_new_leads ?? 0),
          open_deals_count: Number(kpis.open_deals_count ?? 0),
          open_deals_value: Number(kpis.open_deals_value ?? 0),
          // Open value and due activities are point-in-time figures with no stored history to compare.
          prev_open_deals_value: kpis.prev_open_deals_value === undefined ? null : Number(kpis.prev_open_deals_value),
          won_deals_count: Number(kpis.won_deals_count ?? 0),
          won_deals_value: Number(kpis.won_deals_value ?? 0),
          prev_won_deals_value: Number(kpis.prev_won_deals_value ?? 0),
          activities_due: Number(kpis.activities_due ?? 0),
          prev_activities_due: kpis.prev_activities_due === undefined ? null : Number(kpis.prev_activities_due),
          overdue_activities: Number(kpis.overdue_activities ?? 0),
          total_contacts: Number(kpis.total_contacts ?? 0),
          total_accounts: Number(kpis.total_accounts ?? 0),
        },
        pipeline_stages: rawFunnel.map((s) => ({
          stage_id: String(s.stage_id ?? ""),
          stage_name: String(s.stage_name ?? ""),
          position: Number(s.position ?? 0),
          is_won: Boolean(s.is_won),
          is_lost: Boolean(s.is_lost),
          deal_count: Number(s.deal_count ?? s.count ?? 0),
          total_amount: Number(s.total_amount ?? 0),
        })),
        deal_trend: (Array.isArray(raw.deal_trend) ? raw.deal_trend : []) as CrmDashboardSummaryResult["deal_trend"],
        my_activities: rawActs.map((a) => ({
          id: String(a.id ?? ""),
          subject: String(a.subject ?? ""),
          activity_type: String(a.activity_type ?? "Task"),
          due_at: (a.due_at as string | null) ?? null,
          completed_at: (a.completed_at as string | null) ?? null,
          related_label: (a.related_label as string | null) ?? null,
          lead_id: (a.lead_id as string | null) ?? null,
          contact_id: (a.contact_id as string | null) ?? null,
          deal_id: (a.deal_id as string | null) ?? null,
          customer_id: (a.customer_id as string | null) ?? null,
        })),
        recent_records: rawRecs.map((r) => ({
          entity_type: String(r.entity_type ?? r.module_key ?? ""),
          entity_id: String(r.entity_id ?? r.id ?? ""),
          title: String(r.title ?? r.label ?? ""),
          subtitle: (r.subtitle ?? r.meta ?? null) as string | null,
          value: typeof r.value === "number" ? r.value : null,
          occurred_at: String(r.occurred_at ?? r.updated_at ?? ""),
          path: String(r.path ?? r.route ?? "/app/crm"),
        })),
      };
      return { data: normalized, migrationPending: false };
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
    // "custom" lists saved reports; it is not a report the server can compute.
    enabled: Boolean(companyId && user && params.reportType !== "custom"),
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
      if (!data || typeof data !== "object") return { data: null, migrationPending: false };
      const raw = data as Record<string, unknown>;
      const kpis = ((raw.summary ?? raw.kpis ?? {}) as Record<string, number>);
      const byStage = (Array.isArray(raw.deals_by_stage) ? raw.deals_by_stage : Array.isArray(raw.by_stage) ? raw.by_stage : []) as Array<Record<string, unknown>>;
      const byOwner = (Array.isArray(raw.sales_by_owner) ? raw.sales_by_owner : Array.isArray(raw.by_owner) ? raw.by_owner : []) as Array<Record<string, unknown>>;
      const bySource = (Array.isArray(raw.leads_by_source) ? raw.leads_by_source : Array.isArray(raw.by_source) ? raw.by_source : []) as Array<Record<string, unknown>>;
      const byStatus = (Array.isArray(raw.leads_by_status) ? raw.leads_by_status : Array.isArray(raw.by_status) ? raw.by_status : []) as Array<Record<string, unknown>>;
      const byType = (Array.isArray(raw.activities_by_type) ? raw.activities_by_type : Array.isArray(raw.by_type) ? raw.by_type : []) as Array<Record<string, unknown>>;
      const trend = (Array.isArray(raw.monthly_trend) ? raw.monthly_trend : Array.isArray(raw.trend) ? raw.trend : []) as Array<Record<string, unknown>>;
      const normalized: CrmAnalyticsReportResult = {
        summary: {
          total_revenue: Number(kpis.total_revenue ?? 0),
          won_deals: Number(kpis.won_deals ?? 0),
          lost_deals: Number(kpis.lost_deals ?? 0),
          open_deals: Number(kpis.open_deals ?? 0),
          win_rate: Number(kpis.win_rate ?? 0),
          avg_deal_size: Number(kpis.avg_deal_size ?? 0),
          total_leads: Number(kpis.total_leads ?? kpis.total ?? 0),
          converted_leads: Number(kpis.converted_leads ?? kpis.converted ?? 0),
          conversion_rate: Number(kpis.conversion_rate ?? 0),
          completed_activities: Number(kpis.completed_activities ?? kpis.completed ?? 0),
          overdue_activities: Number(kpis.overdue_activities ?? kpis.overdue ?? 0),
        },
        deals_by_stage: byStage.map((s) => ({
          stage_name: String(s.stage_name ?? s.name ?? ""),
          deal_count: Number(s.deal_count ?? s.count ?? 0),
          total_amount: Number(s.total_amount ?? s.amount ?? 0),
          is_won: Boolean(s.is_won),
          is_lost: Boolean(s.is_lost),
        })),
        sales_by_owner: byOwner.map((o) => ({
          owner_id: String(o.owner_id ?? ""),
          display_name: String(o.display_name ?? o.owner_id ?? "Unassigned"),
          won_count: Number(o.won_count ?? 0),
          won_amount: Number(o.won_amount ?? o.won_amt ?? 0),
          open_amount: Number(o.open_amount ?? o.open_amt ?? 0),
        })),
        leads_by_source: bySource.map((s) => ({
          source: String(s.source ?? s.name ?? ""),
          count: Number(s.count ?? 0),
          converted: Number(s.converted ?? 0),
        })),
        leads_by_status: byStatus.map((s) => ({
          status: String(s.status ?? s.name ?? ""),
          count: Number(s.count ?? 0),
        })),
        activities_by_type: byType.map((t) => ({
          activity_type: String(t.activity_type ?? t.name ?? ""),
          total: Number(t.total ?? t.count ?? 0),
          completed: Number(t.completed ?? 0),
          overdue: Number(t.overdue ?? 0),
        })),
        monthly_trend: trend.map((m) => ({
          month: String(m.month ?? m.period ?? ""),
          won_amount: Number(m.won_amount ?? 0),
          deal_count: Number(m.deal_count ?? m.count ?? 0),
          leads_created: Number(m.leads_created ?? 0),
        })),
      };
      return { data: normalized, migrationPending: false };
    },
  });
}

// ---------------------------------------------------------------------------
// Notes (crm_notes)
// ---------------------------------------------------------------------------
export function useCrmNotes(link: CrmRecordLink, enabled = true) {
  const { companyId, user } = useAuth();
  const hasLink = Boolean(link.leadId || link.contactId || link.customerId || link.dealId || link.customRecordId);
  return useQuery({
    queryKey: ["crm-notes", companyId, link.leadId ?? null, link.contactId ?? null, link.customerId ?? null, link.dealId ?? null, link.customRecordId ?? null],
    enabled: Boolean(companyId && user && enabled && hasLink),
    retry: false,
    queryFn: async (): Promise<{ rows: CrmNote[]; migrationPending: boolean }> => {
      if (!companyId) return { rows: [], migrationPending: false };
      let q = supabase.from("crm_notes").select("*").eq("company_id", companyId);
      if (link.leadId) q = q.eq("lead_id", link.leadId);
      if (link.contactId) q = q.eq("contact_id", link.contactId);
      if (link.customerId) q = q.eq("customer_id", link.customerId);
      if (link.dealId) q = q.eq("deal_id", link.dealId);
      if (link.customRecordId) q = q.eq("custom_record_id", link.customRecordId);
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
          // Left out for other records, so their notes work before the column exists.
          ...(link.customRecordId ? { custom_record_id: link.customRecordId } : {}),
          title: input.title?.trim() || null,
          body,
          created_by: user.id,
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
      if (file.size <= 0 || file.size > 26_214_400) throw new Error("File must be between 1 byte and 25 MB.");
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
          file_name: file.name.slice(0, 255),
          mime_type: file.type || "application/octet-stream",
          size_bytes: file.size,
          storage_path: storagePath,
          uploaded_by: user.id,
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
      await supabase.storage.from("crm-attachments").remove([row.storage_path]).catch(() => undefined);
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
  const { companyId, user } = useAuth();
  const qc = useQueryClient();
  return useMutation({
    mutationFn: async (profile: Partial<Omit<CrmAccountProfile, "created_at" | "updated_at">> & { customer_id: string }) => {
      if (!companyId || !user) throw new Error("Company and authentication required.");
      const { data, error } = await supabase
        .from("crm_account_profiles")
        .upsert({ ...profile, company_id: companyId, updated_by: user.id }, { onConflict: "customer_id" })
        .select("*")
        .single();
      if (error) throw error;
      return data as CrmAccountProfile;
    },
    onSuccess: () => {
      qc.invalidateQueries({ queryKey: ["crm-account-profiles", companyId] });
      qc.invalidateQueries({ queryKey: ["crm-accounts", companyId] });
    },
  });
}

/** Sets one sales detail on many accounts at once. Their billing details are never touched. */
export function useBulkUpdateCrmAccounts() {
  const { companyId, user } = useAuth();
  const qc = useQueryClient();
  return useMutation({
    mutationFn: async ({ ids, change }: { ids: string[]; change: Pick<CrmAccountProfile, "account_owner_id"> | Pick<CrmAccountProfile, "classification"> }) => {
      if (!companyId || !user) throw new Error("Company and authentication required.");
      const { data, error } = await supabase
        .from("crm_account_profiles")
        .upsert(ids.map((id) => ({ customer_id: id, company_id: companyId, updated_by: user.id, ...change })), { onConflict: "customer_id" })
        .select("customer_id");
      if (error) throw new Error(error.code === "42501" ? "You can only change accounts that belong to you." : error.message);
      return data.length;
    },
    onSuccess: () => {
      qc.invalidateQueries({ queryKey: ["crm-account-profiles", companyId] });
      qc.invalidateQueries({ queryKey: ["crm-accounts", companyId] });
    },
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
        .eq("recipient_user_id", user.id)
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
      let q = supabase
        .from("crm_in_app_notifications")
        .update({ is_read: true })
        .eq("company_id", companyId)
        .eq("recipient_user_id", user.id);
      if (id !== "all") q = q.eq("id", id);
      else q = q.eq("is_read", false);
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
          created_by: user.id,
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
function useCompanyTableQuery<T>(tableName: string, queryKey: string, orderBy = "created_at", enabled = true, columns = "*", ascending = false) {
  const { companyId, user } = useAuth();
  return useQuery({
    queryKey: [queryKey, companyId],
    enabled: Boolean(companyId && user && enabled),
    retry: false,
    queryFn: async (): Promise<{ rows: T[]; migrationPending: boolean }> => {
      if (!companyId) return { rows: [], migrationPending: false };
      // eslint-disable-next-line @typescript-eslint/no-explicit-any
      const { data, error } = await (supabase.from(tableName as any) as any)
        .select(columns)
        .eq("company_id", companyId)
        .order(orderBy, { ascending });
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
export const useCrmAssignmentRules = (enabled = true) => useCompanyTableQuery<CrmAssignmentRule>("crm_assignment_rules", "crm-assignment-rules", "priority", enabled, "*", true);
export const useCrmScoringRules = (enabled = true) => useCompanyTableQuery<CrmScoringRule>("crm_scoring_rules", "crm-scoring-rules", "created_at", enabled);
export const useCrmApprovalProcesses = (enabled = true) => useCompanyTableQuery<CrmApprovalProcess>("crm_approval_processes", "crm-approval-processes", "created_at", enabled);
export const useCrmApprovalRequests = (enabled = true) => useCompanyTableQuery<CrmApprovalRequest>("crm_approval_requests", "crm-approval-requests", "created_at", enabled);
export const useCrmImportJobs = (enabled = true) => useCompanyTableQuery<CrmImportJob>("crm_import_jobs", "crm-import-jobs", "created_at", enabled);
// The full snapshots can be large and are only needed by the restore function.
export type CrmRecycleBinItem = Pick<CrmRecycleBinRow, "id" | "module_key" | "label" | "deleted_at" | "restored_at"> & { custom_module_key: string | null };
const CRM_RECYCLE_BIN_COLUMNS = "id,module_key,label,deleted_at,restored_at,custom_module_key:snapshot->>module_key";
export const useCrmRecycleBin = (enabled = true) => useCompanyTableQuery<CrmRecycleBinItem>("crm_recycle_bin", "crm-recycle-bin", "deleted_at", enabled, CRM_RECYCLE_BIN_COLUMNS);
export const useCrmRetentionPolicies = (enabled = true) => useCompanyTableQuery<CrmRetentionPolicy>("crm_retention_policies", "crm-retention-policies", "updated_at", enabled);
// secret_hash and token_hash are not granted to browsers, so select("*") would be refused.
export const CRM_WEBHOOK_COLUMNS = "id,company_id,name,target_url,event_types,is_active,created_by,created_at";
export const CRM_API_TOKEN_COLUMNS = "id,company_id,name,token_prefix,scopes,expires_at,revoked_at,last_used_at,created_by,created_at";
export const useCrmWebhooks = (enabled = true) => useCompanyTableQuery<CrmWebhook>("crm_webhooks", "crm-webhooks", "created_at", enabled, CRM_WEBHOOK_COLUMNS);
export const useCrmWebhookDeliveries = (enabled = true) => useCompanyTableQuery<CrmWebhookDelivery>("crm_webhook_deliveries", "crm-webhook-deliveries", "created_at", enabled);
export const useCrmApiTokens = (enabled = true) => useCompanyTableQuery<CrmApiToken>("crm_api_tokens", "crm-api-tokens", "created_at", enabled, CRM_API_TOKEN_COLUMNS);
export const useCrmOrgVariables = (enabled = true) => useCompanyTableQuery<CrmOrgVariable>("crm_org_variables", "crm-org-variables", "updated_at", enabled);
export const useCrmWebforms = (enabled = true) => useCompanyTableQuery<CrmWebform>("crm_webforms", "crm-webforms", "created_at", enabled);
export const useCrmChannelConnections = (enabled = true) => useCompanyTableQuery<CrmChannelConnection>("crm_channel_connections", "crm-channel-connections", "updated_at", enabled);

export function useDecideCrmApprovalRequest() {
  const { companyId } = useAuth();
  const qc = useQueryClient();
  return useMutation({
    mutationFn: async (input: { requestId: string; decision: "approved" | "rejected"; note?: string }) => {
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

/** Approval requests for one record, or (with no record) those waiting for the signed-in user. */
export function useCrmRecordApprovals(record: { entityType: "deal" | "lead"; entityId: string } | null) {
  const { companyId, user } = useAuth();
  return useQuery({
    queryKey: ["crm-approval-requests", companyId, record?.entityType ?? "inbox", record?.entityId ?? user?.id],
    enabled: Boolean(companyId && user),
    retry: false,
    queryFn: async (): Promise<CrmApprovalRequest[]> => {
      if (!companyId || !user) return [];
      let q = supabase.from("crm_approval_requests").select("*").eq("company_id", companyId);
      q = record
        ? q.eq("entity_type", record.entityType).eq("entity_id", record.entityId)
        : q.eq("status", "pending").neq("requested_by", user.id);
      const { data, error } = await q.order("created_at", { ascending: false }).limit(20);
      if (error) {
        if (isMigrationMissingError(error)) return [];
        throw error;
      }
      return (data ?? []) as CrmApprovalRequest[];
    },
  });
}

export function useRequestCrmApproval() {
  const { companyId, user } = useAuth();
  const qc = useQueryClient();
  return useMutation({
    mutationFn: async (input: { entityType: "deal" | "lead"; entityId: string; reason?: string }) => {
      if (!companyId || !user) throw new Error("Authentication required.");
      // The server picks the process, approver and amount.
      const { error } = await supabase.from("crm_approval_requests").insert({
        company_id: companyId,
        entity_type: input.entityType,
        entity_id: input.entityId,
        requested_by: user.id,
        reason: input.reason?.trim() || null,
      });
      if (error) throw error.code === "23505" ? new Error("An approval request is already pending for this record.") : error;
    },
    onSuccess: () => qc.invalidateQueries({ queryKey: ["crm-approval-requests", companyId] }),
  });
}

export function useRestoreCrmRecycleBinItem() {
  const qc = useQueryClient();
  return useMutation({
    mutationFn: async (id: string) => {
      const { error } = await supabase.rpc("crm_restore_recycle_bin_item", { _item_id: id });
      if (error) throw error;
    },
    onSuccess: () => refreshCrm(qc),
  });
}
