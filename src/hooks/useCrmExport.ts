import { useMutation } from "@tanstack/react-query";
import { toast } from "sonner";
import { useAuth } from "@/contexts/AuthContext";
import { useTeam } from "@/hooks/useCompanyData";
import { loadCrmRecordFields } from "@/hooks/useCrmCustomFields";
import { supabase } from "@/integrations/supabase/client";
import { ACCOUNT_LIST } from "@/lib/crm/accounts";
import { buildCrmCsv, collectPages, type CrmExportModule, type CrmExportNames, type CrmExportRows } from "@/lib/crm/exportRecords";
import { applyCrmFilterQuery, type CrmFilterConfig, type CrmSortConfig } from "@/lib/crm/filterEngine";
import { withCustomFields } from "@/lib/crm/filterRegistry";
import { downloadCsv } from "@/lib/csvExport";

export interface CrmExportRequest {
  moduleKey: CrmExportModule;
  search?: string;
  filters?: CrmFilterConfig;
  sort?: CrmSortConfig;
  where?: Record<string, string | boolean>;
}

/** Downloads every matching record the person may see, however many there are, as a CSV file. */
export function useCrmExport() {
  const { companyId, user } = useAuth();
  const members = useTeam().data?.members;

  const loadNames = async (company: string): Promise<CrmExportNames> => {
    const [owners, pipelines, stages] = await Promise.all([
      supabase.rpc("crm_list_assignment_targets", { _company_id: company, _permission: "crm.leads.assign" }),
      supabase.from("crm_pipelines").select("id,name").eq("company_id", company),
      supabase.from("crm_pipeline_stages").select("id,name").eq("company_id", company),
    ]);
    if (pipelines.error) throw pipelines.error;
    if (stages.error) throw stages.error;
    // Names of colleagues are a nicety here, so a refusal does not stop the export.
    const people = new Map<string, string>((owners.data ?? []).map((person) => [person.user_id, person.display_name || "Team member"]));
    for (const member of members ?? []) people.set(member.user_id, member.display_name || member.email || "Team member");
    const pipelineNames = new Map(pipelines.data.map((row) => [row.id, row.name]));
    const stageNames = new Map(stages.data.map((row) => [row.id, row.name]));
    return {
      user: (id) => id ? people.get(id) ?? (id === user?.id ? "Me" : "Team member") : "",
      pipeline: (id) => pipelineNames.get(id) ?? "",
      stage: (id) => stageNames.get(id) ?? "",
    };
  };

  return useMutation({
    mutationFn: async ({ moduleKey, search, filters, sort, where }: CrmExportRequest) => {
      if (!companyId) throw new Error("An active company is required.");
      const progress = toast.loading(`Exporting ${moduleKey}…`);
      try {
        const [names, fields] = await Promise.all([loadNames(companyId), moduleKey === "accounts" ? [] : loadCrmRecordFields(companyId, moduleKey).then((result) => result.fields)]);
        const definition = moduleKey === "accounts" ? ACCOUNT_LIST : withCustomFields(moduleKey, fields);
        const source = `crm_${moduleKey}_search${fields.length > 0 ? "_custom" : ""}` as "crm_leads_search";
        type Row = CrmExportRows[typeof moduleKey] & { cf?: unknown };
        const rows = await collectPages<Row>(async (from, to) => {
          let query = supabase.from(source).select("*", from === 0 ? { count: "exact" } : undefined).eq("company_id", companyId);
          for (const [column, value] of Object.entries(where ?? {})) query = query.eq(column as "company_id", value as string);
          const { data, count, error } = await applyCrmFilterQuery(query, definition, { search, filters, sort }).range(from, to);
          if (error) throw error;
          return { rows: (data ?? []) as unknown as Row[], total: count };
        }, (done, total) => { if (total > done) toast.loading(`Exporting ${moduleKey}: ${done.toLocaleString()} of ${total.toLocaleString()}…`, { id: progress }); });
        if (rows.length === 0) {
          toast.info(`There are no ${moduleKey} to export.`, { id: progress });
          return 0;
        }
        downloadCsv(buildCrmCsv(moduleKey, rows as never, names, fields), `ts360-crm-${moduleKey}-${new Date().toISOString().slice(0, 10)}.csv`);
        toast.success(`Exported ${rows.length.toLocaleString()} ${rows.length === 1 ? moduleKey.slice(0, -1) : moduleKey}`, { id: progress });
        return rows.length;
      } catch (error) {
        toast.error("The export didn’t finish, so no file was saved", { id: progress, description: (error as { message?: string })?.message ?? "Try again." });
        throw error;
      }
    },
  });
}
