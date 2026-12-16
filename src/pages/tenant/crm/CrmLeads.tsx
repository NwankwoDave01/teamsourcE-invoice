import { useMemo, useState } from "react";
import { ArrowRight, CalendarClock, Loader2, Pencil, Plus, UsersRound } from "lucide-react";
import { Link } from "react-router-dom";
import { toast } from "sonner";
import { format } from "date-fns";
import { CrmNavigation } from "@/components/crm/CrmNavigation";
import { CrmLeadFormDialog } from "@/components/crm/CrmLeadFormDialog";
import { CrmSavedViewsToolbar } from "@/components/crm/CrmSavedViewsToolbar";
import { LeadConversionDialog } from "@/components/crm/LeadConversionDialog";
import { PageHeader } from "@/components/shared/PageHeader";
import { Badge } from "@/components/ui/badge";
import { Button } from "@/components/ui/button";
import { Card } from "@/components/ui/card";
import { Select, SelectContent, SelectGroup, SelectItem, SelectTrigger, SelectValue } from "@/components/ui/select";
import { useCustomers, useTeam, type DBCustomer } from "@/hooks/useCompanyData";
import { useConvertCrmLead, useCreateCrmLead, useCrmLeads, useUpdateCrmLead } from "@/hooks/useCrm";
import { useAuth } from "@/contexts/AuthContext";
import type { CrmLead, CrmLeadStatus } from "@/integrations/supabase/appSchema";
import type { CrmLeadInput } from "@/hooks/useCrm";
import type { TeamMember } from "@/lib/tenantAdmin";
import { createEmptyFilterConfig, type CrmFilterConfig, type CrmSortConfig } from "@/lib/crm/filterEngine";
import { CRM_MODULE_REGISTRY, getDefaultVisibleColumns } from "@/lib/crm/filterRegistry";

const emptyLeads: CrmLead[] = [];
const emptyMembers: TeamMember[] = [];
const emptyCustomers: DBCustomer[] = [];
const pageSize = 12;
const statuses: Array<CrmLeadStatus | "All"> = ["All", "New", "Contacted", "Qualified", "Unqualified", "Converted"];

function dateLabel(value: string | null) {
  if (!value) return "—";
  const date = new Date(value);
  return Number.isNaN(date.getTime()) ? "—" : format(date, "MMM d, yyyy · h:mm a");
}

function statusVariant(status: CrmLeadStatus) {
  return status === "Qualified" ? "default" : status === "Unqualified" ? "destructive" : "secondary";
}

export default function CrmLeads() {
  const { user, roles } = useAuth();
  const [search, setSearch] = useState("");
  const [statusFilter, setStatusFilter] = useState<CrmLeadStatus | "All">("All");
  const [filters, setFilters] = useState<CrmFilterConfig>(createEmptyFilterConfig);
  const [sort, setSort] = useState<CrmSortConfig>(CRM_MODULE_REGISTRY.leads.defaultSort);
  const [visibleColumns, setVisibleColumns] = useState<string[]>(() => getDefaultVisibleColumns("leads"));
  const [page, setPage] = useState(0);
  const [formOpen, setFormOpen] = useState(false);
  const [editingLead, setEditingLead] = useState<CrmLead | null>(null);
  const [convertingLead, setConvertingLead] = useState<CrmLead | null>(null);

  const leadsQuery = useCrmLeads({ search, filters, sort });
  const customersQuery = useCustomers();
  const teamQuery = useTeam();
  const createLead = useCreateCrmLead();
  const updateLead = useUpdateCrmLead();
  const convertLead = useConvertCrmLead();

  const leads = leadsQuery.data ?? emptyLeads;
  const customers = customersQuery.data ?? emptyCustomers;
  const members = teamQuery.data?.members ?? emptyMembers;
  const canAssign = roles.includes("company_admin");
  const isFinanceOfficer = roles.includes("finance_officer");
  const canCreateLead = canAssign || roles.includes("staff_user");
  const canEditLead = (lead: CrmLead) => canAssign || (roles.includes("staff_user") && lead.assigned_user_id === user?.id);
  const canConvertLead = (lead: CrmLead) => !isFinanceOfficer && (canAssign || (roles.includes("staff_user") && lead.assigned_user_id === user?.id));
  const memberNames = useMemo(() => new Map(members.map((member) => [member.user_id, member.display_name || member.email || "Team member"])), [members]);
  const dynamicOptions = useMemo(() => ({
    users: members.map((m) => ({ value: m.user_id, label: m.display_name || m.email || "Team member" })),
  }), [members]);

  const filtered = useMemo(() => {
    if (statusFilter === "All") return leads;
    return leads.filter((lead) => lead.status === statusFilter);
  }, [leads, statusFilter]);
  const pageCount = Math.max(1, Math.ceil(filtered.length / pageSize));
  const currentPage = Math.min(page, pageCount - 1);
  const pageLeads = filtered.slice(currentPage * pageSize, (currentPage + 1) * pageSize);

  const openCreate = () => { setEditingLead(null); setFormOpen(true); };
  const openEdit = (lead: CrmLead) => { setEditingLead(lead); setFormOpen(true); };

  const saveLead = async (input: CrmLeadInput, leadId?: string) => {
    try {
      if (leadId) await updateLead.mutateAsync({ ...input, id: leadId });
      else await createLead.mutateAsync(input);
      toast.success(leadId ? "Lead updated" : "Lead added");
    } catch (error) {
      const isDuplicate = error instanceof Error && (error.message.includes("crm_leads_company_email_unique") || error.message.includes("duplicate key"));
      throw new Error(isDuplicate ? "A lead with this email already exists in this company." : error instanceof Error ? error.message : "Lead could not be saved.");
    }
  };

  const handleConvert = async (leadId: string, customerId?: string) => {
    await convertLead.mutateAsync({ leadId, existingCustomerId: customerId });
    toast.success("Lead converted", { description: "The customer account and its contact are now available in CRM." });
    setConvertingLead(null);
  };

  return (
    <div>
      <PageHeader title="Leads" description="Capture prospects, assign ownership and move qualified opportunities forward." actions={
        canCreateLead ? <Button size="sm" onClick={openCreate}><Plus data-icon="inline-start" />Add lead</Button> : undefined
      } />
      <CrmNavigation />
      <main className="flex flex-col gap-4 p-6">
        {leadsQuery.isError && <p role="alert" className="rounded-md border border-destructive/30 bg-destructive/5 p-3 text-sm text-destructive">Leads could not be loaded. Confirm the CRM migration is installed and your company access is active.</p>}
        <Card className="space-y-3 p-3">
          <CrmSavedViewsToolbar
            moduleKey="leads"
            search={search}
            onSearchChange={(v) => { setSearch(v); setPage(0); }}
            searchPlaceholder="Search contact, business, email, phone or TIN"
            filters={filters}
            onFiltersChange={(next) => { setFilters(next); setPage(0); }}
            sort={sort}
            onSortChange={(next) => { setSort(next); setPage(0); }}
            visibleColumns={visibleColumns}
            onVisibleColumnsChange={setVisibleColumns}
            dynamicOptions={dynamicOptions}
          />
          <div className="flex items-center justify-end">
            <Select value={statusFilter} onValueChange={(value) => { setStatusFilter(value as CrmLeadStatus | "All"); setPage(0); }}>
              <SelectTrigger aria-label="Filter by lead status" className="w-full sm:w-44"><SelectValue /></SelectTrigger>
              <SelectContent><SelectGroup>{statuses.map((status) => <SelectItem key={status} value={status}>{status === "All" ? "All statuses" : status}</SelectItem>)}</SelectGroup></SelectContent>
            </Select>
          </div>
        </Card>
        <Card className="overflow-hidden">
          {leadsQuery.isLoading ? (
            <div className="flex items-center justify-center gap-2 p-16 text-sm text-muted-foreground"><Loader2 className="h-4 w-4 animate-spin" />Loading leads</div>
          ) : pageLeads.length === 0 ? (
            <div className="flex flex-col items-center gap-3 p-12 text-center">
              <span className="flex size-12 items-center justify-center rounded-full bg-muted text-muted-foreground"><UsersRound aria-hidden="true" className="h-5 w-5" /></span>
              <div><h2 className="font-medium">{leads.length ? "No leads match these filters" : "No leads yet"}</h2><p className="mt-1 max-w-md text-sm text-muted-foreground">{leads.length ? "Adjust the search or status filter." : "Add a prospect to begin tracking conversations and follow-ups."}</p></div>
              {!leads.length && canCreateLead && <Button onClick={openCreate} size="sm"><Plus data-icon="inline-start" />Add your first lead</Button>}
            </div>
          ) : (
            <>
              <div className="overflow-x-auto">
                <table className="w-full min-w-[820px] text-sm">
                  <thead className="border-b border-border bg-muted/30 text-left text-xs uppercase tracking-wide text-muted-foreground">
                    <tr>
                      <th scope="col" className="px-5 py-3 font-medium">Lead</th>
                      {visibleColumns.includes("source") && <th scope="col" className="px-5 py-3 font-medium">Source</th>}
                      {visibleColumns.includes("created_at") && <th scope="col" className="px-5 py-3 font-medium">Created</th>}
                      {visibleColumns.includes("assigned_user_id") && <th scope="col" className="px-5 py-3 font-medium">Owner</th>}
                      {visibleColumns.includes("follow_up_at") && <th scope="col" className="px-5 py-3 font-medium">Next follow-up</th>}
                      {visibleColumns.includes("status") && <th scope="col" className="px-5 py-3 font-medium">Status</th>}
                      <th scope="col" className="px-5 py-3 text-right font-medium">Actions</th>
                    </tr>
                  </thead>
                  <tbody>
                    {pageLeads.map((lead) => (
                      <tr key={lead.id} className="border-b border-border last:border-0 hover:bg-muted/20">
                        <td className="max-w-64 px-5 py-3">
                          <p className="truncate font-medium">{visibleColumns.includes("business_name") ? (lead.business_name || lead.full_name) : lead.full_name}</p>
                          {visibleColumns.includes("contact") && (
                            <p className="mt-1 truncate text-xs text-muted-foreground">{[lead.full_name, lead.email, lead.phone].filter(Boolean).join(" · ")}</p>
                          )}
                        </td>
                        {visibleColumns.includes("source") && <td className="px-5 py-3 text-muted-foreground">{lead.source}</td>}
                        {visibleColumns.includes("created_at") && <td className="whitespace-nowrap px-5 py-3 text-muted-foreground">{dateLabel(lead.created_at)}</td>}
                        {visibleColumns.includes("assigned_user_id") && <td className="px-5 py-3 text-muted-foreground">{lead.assigned_user_id ? memberNames.get(lead.assigned_user_id) ?? (lead.assigned_user_id === user?.id ? "Me" : "Team member") : "Unassigned"}</td>}
                        {visibleColumns.includes("follow_up_at") && <td className="px-5 py-3 text-muted-foreground">{lead.follow_up_at ? <span className="inline-flex items-center gap-1.5"><CalendarClock aria-hidden="true" className="h-3.5 w-3.5" />{dateLabel(lead.follow_up_at)}</span> : "—"}</td>}
                        {visibleColumns.includes("status") && <td className="px-5 py-3"><Badge variant={statusVariant(lead.status)}>{lead.status}</Badge></td>}
                        <td className="px-5 py-3">
                          <div className="flex justify-end gap-2">
                            {lead.status !== "Converted" && canEditLead(lead) && <Button variant="ghost" size="sm" onClick={() => openEdit(lead)} aria-label={`Edit ${lead.business_name || lead.full_name}`}><Pencil data-icon="inline-start" />Edit</Button>}
                            {canConvertLead(lead) && lead.status !== "Converted" && lead.status !== "Unqualified" && <Button variant="outline" size="sm" onClick={() => setConvertingLead(lead)}>Convert <ArrowRight data-icon="inline-end" /></Button>}
                            <Button asChild variant="ghost" size="sm"><Link to={`/app/crm/activities?lead=${encodeURIComponent(lead.id)}`}>Activity</Link></Button>
                          </div>
                        </td>
                      </tr>
                    ))}
                  </tbody>
                </table>
              </div>
              <div className="flex items-center justify-between border-t border-border px-5 py-3 text-sm text-muted-foreground">
                <span>Showing {filtered.length ? currentPage * pageSize + 1 : 0}–{Math.min((currentPage + 1) * pageSize, filtered.length)} of {filtered.length}</span>
                <div className="flex gap-2">
                  <Button variant="outline" size="sm" disabled={currentPage === 0} onClick={() => setPage((value) => Math.max(0, value - 1))}>Previous</Button>
                  <Button variant="outline" size="sm" disabled={currentPage >= pageCount - 1} onClick={() => setPage((value) => Math.min(pageCount - 1, value + 1))}>Next</Button>
                </div>
              </div>
            </>
          )}
        </Card>
      </main>
      <CrmLeadFormDialog
        open={formOpen}
        onOpenChange={setFormOpen}
        lead={editingLead}
        members={members}
        currentUserId={user?.id ?? ""}
        canAssign={canAssign}
        isPending={createLead.isPending || updateLead.isPending}
        onSave={saveLead}
      />
      <LeadConversionDialog
        open={!!convertingLead}
        onOpenChange={(open) => !open && setConvertingLead(null)}
        lead={convertingLead}
        customers={customers}
        isPending={convertLead.isPending}
        onConvert={handleConvert}
      />
    </div>
  );
}
