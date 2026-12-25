import { useEffect, useMemo, useState } from "react";
import { CalendarClock, Loader2, Plus, UsersRound } from "lucide-react";
import { Link, useSearchParams } from "react-router-dom";
import { toast } from "sonner";
import { format } from "date-fns";
import { CrmListMain } from "@/components/crm/CrmListMain";
import { CrmNavigation } from "@/components/crm/CrmNavigation";
import { CrmPagination } from "@/components/crm/CrmPagination";
import { CrmLeadFormDialog } from "@/components/crm/CrmLeadFormDialog";
import { CrmSavedViewsToolbar } from "@/components/crm/CrmSavedViewsToolbar";
import { CrmActivityMarker } from "@/components/crm/CrmActivityMarker";
import { CrmListEmpty, CrmRowMenu } from "@/components/crm/CrmListParts";
import { isRowClick } from "@/lib/crm/rowClick";
import { LeadPreview } from "@/components/crm/CrmRecordPreviews";
import { LoadError, RefreshFailedNotice } from "@/components/shared/LoadError";
import { LeadConversionDialog } from "@/components/crm/LeadConversionDialog";
import { PageHeader } from "@/components/shared/PageHeader";
import { Badge } from "@/components/ui/badge";
import { Button } from "@/components/ui/button";
import { Card } from "@/components/ui/card";
import { Checkbox } from "@/components/ui/checkbox";
import { DropdownMenuItem } from "@/components/ui/dropdown-menu";
import { Select, SelectContent, SelectItem, SelectTrigger, SelectValue } from "@/components/ui/select";
import { useTeam } from "@/hooks/useCompanyData";
import { useConvertCrmLead, useCreateCrmLead, useUpdateCrmLead } from "@/hooks/useCrm";
import { useCrmCustomColumns } from "@/hooks/useCrmCustomFields";
import { useCrmLeadsPage } from "@/hooks/useCrmPagedLists";
import { useBulkUpdateCrmLeads } from "@/hooks/useCrmBulkActions";
import { useAuth } from "@/contexts/AuthContext";
import { useCrmAccess } from "@/hooks/useCrmAccess";
import { useCrmAssignmentTargets } from "@/hooks/useCrmAssignmentTargets";
import type { CrmLead, CrmLeadSearchRow, CrmLeadStatus } from "@/integrations/supabase/appSchema";
import type { CrmLeadInput } from "@/hooks/useCrm";
import type { TeamMember } from "@/lib/tenantAdmin";
import { countFilterConditions, createEmptyFilterConfig, type CrmFilterConfig, type CrmSortConfig } from "@/lib/crm/filterEngine";
import { CRM_MODULE_REGISTRY, getDefaultVisibleColumns } from "@/lib/crm/filterRegistry";

const emptyLeads: CrmLeadSearchRow[] = [];
const emptyMembers: TeamMember[] = [];
// The conversion flow now checks matching customers through a bounded, company-scoped lookup.

function dateLabel(value: string | null) {
  if (!value) return "—";
  const date = new Date(value);
  return Number.isNaN(date.getTime()) ? "—" : format(date, "MMM d, yyyy · h:mm a");
}

function dayLabel(value: string) {
  const date = new Date(value);
  return Number.isNaN(date.getTime()) ? "—" : format(date, "MMM d, yyyy");
}

function statusVariant(status: CrmLeadStatus) {
  return status === "Qualified" ? "default" : status === "Unqualified" ? "destructive" : "secondary";
}

export default function CrmLeads() {
  const { user, roles } = useAuth();
  const crmAccess = useCrmAccess();
  const assignmentTargetsQuery = useCrmAssignmentTargets("crm.leads.assign");
  const [search, setSearch] = useState("");
  const [filters, setFilters] = useState<CrmFilterConfig>(createEmptyFilterConfig);
  const [sort, setSort] = useState<CrmSortConfig>(CRM_MODULE_REGISTRY.leads.defaultSort);
  const [visibleColumns, setVisibleColumns] = useState<string[]>(() => getDefaultVisibleColumns("leads"));
  const [page, setPage] = useState(1);
  const [pageSize, setPageSize] = useState(25);
  const [searchParams, setSearchParams] = useSearchParams();
  const [formOpen, setFormOpen] = useState(false);
  const [previewId, setPreviewId] = useState<string | null>(null);
  const [editingLead, setEditingLead] = useState<CrmLead | null>(null);
  const [convertingLead, setConvertingLead] = useState<CrmLead | null>(null);
  const [selectedLeadIds, setSelectedLeadIds] = useState<string[]>([]);
  const [bulkLeadStatus, setBulkLeadStatus] = useState<CrmLeadStatus | "__none__">("__none__");
  const [bulkLeadOwner, setBulkLeadOwner] = useState<string>("__unchanged__");
  useEffect(() => {
    if (searchParams.get("create") === "1") {
      setEditingLead(null);
      setFormOpen(true);
      const next = new URLSearchParams(searchParams);
      next.delete("create");
      setSearchParams(next, { replace: true });
    }
  }, [searchParams, setSearchParams]);

  const leadsQuery = useCrmLeadsPage({ search, filters, sort, page, pageSize });
  const teamQuery = useTeam();
  const createLead = useCreateCrmLead();
  const updateLead = useUpdateCrmLead();
  const convertLead = useConvertCrmLead();
  const bulkUpdateLeads = useBulkUpdateCrmLeads();

  const leads = leadsQuery.data?.rows ?? emptyLeads;
  const leadIds = useMemo(() => leads.map((lead) => lead.id), [leads]);
  const customColumns = useCrmCustomColumns("leads", leadIds, visibleColumns);
  const totalCount = leadsQuery.data?.totalCount ?? 0;
  const pageCount = leadsQuery.data?.pageCount ?? 1;
  useEffect(() => {
    if (!leadsQuery.isLoading && page > pageCount) setPage(pageCount);
  }, [leadsQuery.isLoading, page, pageCount]);
  const members = teamQuery.data?.members ?? emptyMembers;
  const assignmentTargets = assignmentTargetsQuery.data ?? [];
  const canAssign = assignmentTargets.length > 0;
  const crmAdmin = crmAccess.data?.profiles.includes("crm_admin") ?? false;
  const salesManager = crmAccess.data?.profiles.includes("sales_manager") ?? false;
  const salesRep = crmAccess.data?.profiles.includes("sales_rep") ?? false;
  const isFinanceOfficer = roles.includes("finance_officer");
  const canCreateLead = canAssign || roles.includes("staff_user") || crmAdmin || salesManager || salesRep;
  const canEditLead = (lead: CrmLead) => canAssign || crmAdmin || salesManager || ((roles.includes("staff_user") || salesRep) && lead.assigned_user_id === user?.id);
  const canConvertLead = (lead: CrmLead) => !isFinanceOfficer && (canAssign || crmAdmin || salesManager || (lead.assigned_user_id === user?.id && (roles.includes("staff_user") || salesRep)));
  const memberNames = useMemo(() => new Map(members.map((member) => [member.user_id, member.display_name || member.email || "Team member"])), [members]);
  const ownerName = (id: string | null) => id ? memberNames.get(id) ?? (id === user?.id ? "Me" : "Team member") : "Unassigned";
  const dynamicOptions = useMemo(() => ({
    users: [
      ...members.map((m) => ({ value: m.user_id, label: m.display_name || m.email || "Team member" })),
      ...(!canAssign && user ? [{ value: user.id, label: "Me" }] : []),
    ],
  }), [members, canAssign, user]);

  const currentPage = page;
  const previewLead = leads.find((lead) => lead.id === previewId);
  const pageLeads = leads;
  const selectableLeadIds = pageLeads.filter((lead) => lead.status !== "Converted" && canEditLead(lead)).slice(0, 50).map((lead) => lead.id);
  const allSelectableLeadsSelected = selectableLeadIds.length > 0 && selectableLeadIds.every((id) => selectedLeadIds.includes(id));
  useEffect(() => { setSelectedLeadIds([]); }, [page, pageSize, search, filters, sort]);

  const openCreate = () => { setEditingLead(null); setFormOpen(true); };
  const openEdit = (lead: CrmLead) => { setEditingLead(lead); setFormOpen(true); };

  const saveLead = async (input: CrmLeadInput, leadId?: string) => {
    try {
      const saved = leadId ? await updateLead.mutateAsync({ ...input, id: leadId }) : await createLead.mutateAsync(input);
      toast.success(leadId ? "Lead updated" : "Lead added");
      return saved.id;
    } catch (error) {
      const isDuplicate = error instanceof Error && (error.message.includes("crm_leads_company_email_unique") || error.message.includes("duplicate key"));
      throw new Error(isDuplicate ? "A lead with this email already exists in this company." : error instanceof Error ? error.message : "Lead could not be saved.");
    }
  };

  const runBulkLeadStatus = async () => {
    if (bulkLeadStatus === "__none__" || selectedLeadIds.length === 0) return;
    try {
      const updated = await bulkUpdateLeads.mutateAsync({ leadIds: selectedLeadIds, status: bulkLeadStatus, updateAssignee: false, assignedUserId: null });
      toast.success(`${updated} lead${updated === 1 ? "" : "s"} updated.`);
      setSelectedLeadIds([]);
      setBulkLeadStatus("__none__");
    } catch (error) {
      toast.error("Bulk lead status update failed", { description: error instanceof Error ? error.message : "Check your access and try again." });
    }
  };
  const runBulkLeadOwner = async () => {
    if (!canAssign || bulkLeadOwner === "__unchanged__" || selectedLeadIds.length === 0) return;
    try {
      const updated = await bulkUpdateLeads.mutateAsync({
        leadIds: selectedLeadIds,
        status: null,
        updateAssignee: true,
        assignedUserId: bulkLeadOwner === "__unassigned__" ? null : bulkLeadOwner,
      });
      toast.success(`${updated} lead${updated === 1 ? "" : "s"} reassigned.`);
      setSelectedLeadIds([]);
      setBulkLeadOwner("__unchanged__");
    } catch (error) {
      toast.error("Bulk lead assignment failed", { description: error instanceof Error ? error.message : "Check your access and try again." });
    }
  };

  const handleConvert = async (leadId: string, customerId?: string) => {
    await convertLead.mutateAsync({ leadId, existingCustomerId: customerId });
    toast.success("Lead converted", { description: "The customer account and its contact are now available in CRM." });
    setConvertingLead(null);
  };

  const createAction = canCreateLead ? <Button size="sm" onClick={openCreate}><Plus data-icon="inline-start" />Add lead</Button> : undefined;

  return (
    <div>
      <PageHeader title="Leads" description="Capture prospects, assign ownership and move qualified opportunities forward." actionsInToolbar actions={createAction} />
      <CrmNavigation />
      <CrmListMain listKey="leads"
        before={leadsQuery.isError && leadsQuery.data && <RefreshFailedNotice subject="leads" onRetry={() => void leadsQuery.refetch()} retrying={leadsQuery.isFetching} />}
        toolbar={
        <CrmSavedViewsToolbar
          moduleKey="leads"
          search={search}
          onSearchChange={(v) => { setSearch(v); setPage(1); }}
          searchPlaceholder="Filter leads…"
          filters={filters}
          onFiltersChange={(next) => { setFilters(next); setPage(1); }}
          sort={sort}
          onSortChange={(next) => { setSort(next); setPage(1); }}
          visibleColumns={visibleColumns}
          onVisibleColumnsChange={setVisibleColumns}
          customColumns={customColumns.columns}
          dynamicOptions={dynamicOptions}
          action={createAction}
        />
        }
      >
        {selectedLeadIds.length > 0 && <Card className="flex flex-wrap items-center gap-2 p-3">
          <span className="mr-2 text-sm font-medium">{selectedLeadIds.length} selected (maximum 50)</span>
          <Select value={bulkLeadStatus} onValueChange={(value) => setBulkLeadStatus(value as CrmLeadStatus | "__none__")}>
            <SelectTrigger className="h-9 w-44" aria-label="Bulk lead status"><SelectValue placeholder="Change status" /></SelectTrigger>
            <SelectContent><SelectItem value="__none__">Choose status…</SelectItem>{(["New", "Contacted", "Qualified", "Unqualified"] as CrmLeadStatus[]).map((status) => <SelectItem key={status} value={status}>{status}</SelectItem>)}</SelectContent>
          </Select>
          <Button size="sm" disabled={bulkLeadStatus === "__none__" || bulkUpdateLeads.isPending} onClick={() => void runBulkLeadStatus()}>Update status</Button>
          {canAssign && <>
            <Select value={bulkLeadOwner} onValueChange={setBulkLeadOwner}>
              <SelectTrigger className="h-9 w-48" aria-label="Bulk lead owner"><SelectValue placeholder="Change owner" /></SelectTrigger>
              <SelectContent>
                <SelectItem value="__unchanged__">Choose owner…</SelectItem>
                <SelectItem value="__unassigned__">Unassigned</SelectItem>
                {assignmentTargets.map((member) => <SelectItem key={member.user_id} value={member.user_id}>{member.display_name || "Team member"}</SelectItem>)}
              </SelectContent>
            </Select>
            <Button size="sm" variant="outline" disabled={bulkLeadOwner === "__unchanged__" || bulkUpdateLeads.isPending} onClick={() => void runBulkLeadOwner()}>Update owner</Button>
          </>}
          <Button size="sm" variant="ghost" onClick={() => setSelectedLeadIds([])}>Clear selection</Button>
        </Card>}
        <Card className="overflow-hidden">
          {leadsQuery.isLoading ? (
            <div className="flex items-center justify-center gap-2 p-16 text-sm text-muted-foreground"><Loader2 className="h-4 w-4 animate-spin" />Loading leads</div>
          ) : leadsQuery.isError && !leadsQuery.data ? (
            <LoadError subject="leads" onRetry={() => void leadsQuery.refetch()} retrying={leadsQuery.isFetching} />
          ) : pageLeads.length === 0 ? (
            <CrmListEmpty
              icon={UsersRound}
              noun="leads"
              filtered={search.trim().length > 0 || countFilterConditions(filters) > 0}
              description="Add a prospect to begin tracking conversations and follow-ups."
              onClear={() => { setSearch(""); setFilters(createEmptyFilterConfig()); setPage(1); }}
              action={canCreateLead ? <Button onClick={openCreate} size="sm"><Plus data-icon="inline-start" />Add your first lead</Button> : undefined}
            />
          ) : (
            <>
              <div className="relative overflow-x-auto">
                <table className="w-full min-w-[820px] text-sm">
                  <thead className="border-b border-border bg-muted/30 text-left text-xs uppercase tracking-wide text-muted-foreground">
                    <tr>
                      <th scope="col" className="w-10 px-3 py-2 [&>button]:block"><Checkbox checked={allSelectableLeadsSelected} onCheckedChange={(checked) => setSelectedLeadIds(checked ? [...selectableLeadIds] : [])} aria-label="Select up to 50 editable leads on this page" /></th>
                      <th scope="col" className="px-4 py-2 font-medium">Lead</th>
                      {visibleColumns.includes("source") && <th scope="col" className="px-4 py-2 font-medium">Source</th>}
                      {visibleColumns.includes("created_at") && <th scope="col" className="px-4 py-2 font-medium">Created</th>}
                      {visibleColumns.includes("assigned_user_id") && <th scope="col" className="px-4 py-2 font-medium">Owner</th>}
                      <th scope="col" className="px-4 py-2 whitespace-nowrap font-medium">Next activity</th>
                      {visibleColumns.includes("follow_up_at") && <th scope="col" className="px-4 py-2 font-medium">Follow-up</th>}
                      {visibleColumns.includes("status") && <th scope="col" className="px-4 py-2 font-medium">Status</th>}
                      {customColumns.visible.map((field) => <th key={field.id} scope="col" className="max-w-52 truncate px-4 py-2 font-medium" title={field.label}>{field.label}</th>)}
                      <th scope="col" className="px-4 py-2 font-medium"><span className="sr-only">Actions</span></th>
                    </tr>
                  </thead>
                  <tbody>
                    {pageLeads.map((lead) => (
                      <tr key={lead.id} onClick={(event) => { if (isRowClick(event)) setPreviewId(lead.id); }} data-state={previewId === lead.id ? "selected" : undefined} className="cursor-pointer border-b border-border last:border-0 hover:bg-muted/30 data-[state=selected]:bg-primary/5">
                        <td className="w-10 px-3 py-2 [&>button]:block"><Checkbox checked={selectedLeadIds.includes(lead.id)} disabled={lead.status === "Converted" || !canEditLead(lead) || (selectedLeadIds.length >= 50 && !selectedLeadIds.includes(lead.id))} onCheckedChange={(checked) => setSelectedLeadIds((current) => checked ? [...current, lead.id] : current.filter((id) => id !== lead.id))} aria-label={`Select ${lead.business_name || lead.full_name}`} /></td>
                        <td className="max-w-64 px-4 py-2">
                          <Link to={`/app/crm/leads/${lead.id}`} className="block truncate font-medium text-primary hover:underline">
                            {visibleColumns.includes("business_name") ? (lead.business_name || lead.full_name) : lead.full_name}
                          </Link>
                          {visibleColumns.includes("contact") && (
                            <p className="mt-0.5 truncate text-xs text-muted-foreground">{[lead.full_name, lead.email, lead.phone].filter(Boolean).join(" · ")}</p>
                          )}
                        </td>
                        {visibleColumns.includes("source") && <td className="px-4 py-2 text-muted-foreground">{lead.source}</td>}
                        {visibleColumns.includes("created_at") && <td className="whitespace-nowrap px-4 py-2 text-muted-foreground">{dayLabel(lead.created_at)}</td>}
                        {visibleColumns.includes("assigned_user_id") && <td className="whitespace-nowrap px-4 py-2 text-muted-foreground">{ownerName(lead.assigned_user_id)}</td>}
                        <td className="px-4 py-2">{lead.status === "Converted" ? "—" : <CrmActivityMarker summary={lead} />}</td>
                        {visibleColumns.includes("follow_up_at") && <td className="whitespace-nowrap px-4 py-2 text-muted-foreground">{lead.follow_up_at ? <span className="inline-flex items-center gap-1.5"><CalendarClock aria-hidden="true" className="h-3.5 w-3.5" />{dateLabel(lead.follow_up_at)}</span> : "—"}</td>}
                        {visibleColumns.includes("status") && <td className="px-4 py-2"><Badge variant={statusVariant(lead.status)}>{lead.status}</Badge></td>}
                        {customColumns.visible.map((field) => <td key={field.id} className="max-w-52 truncate px-4 py-2 text-muted-foreground" title={customColumns.cell(lead.id, field)}>{customColumns.cell(lead.id, field)}</td>)}
                        <td className="px-4 py-2">
                          <div className="flex justify-end">
                            <CrmRowMenu label={lead.business_name || lead.full_name}>
                              <DropdownMenuItem onClick={() => setPreviewId(lead.id)}>Preview</DropdownMenuItem>
                              <DropdownMenuItem asChild><Link to={`/app/crm/leads/${lead.id}`}>Open full record</Link></DropdownMenuItem>
                              {lead.status !== "Converted" && canEditLead(lead) && <DropdownMenuItem onClick={() => openEdit(lead)}>Edit</DropdownMenuItem>}
                              {canConvertLead(lead) && lead.status !== "Converted" && lead.status !== "Unqualified" && <DropdownMenuItem onClick={() => setConvertingLead(lead)}>Convert to customer</DropdownMenuItem>}
                              <DropdownMenuItem asChild><Link to={`/app/crm/activities?lead=${encodeURIComponent(lead.id)}`}>Log activity</Link></DropdownMenuItem>
                            </CrmRowMenu>
                          </div>
                        </td>
                      </tr>
                    ))}
                  </tbody>
                </table>
              </div>
              <CrmPagination page={currentPage} pageSize={pageSize} totalCount={totalCount} onPageChange={setPage} onPageSizeChange={(size) => { setPageSize(size); setPage(1); }} />
            </>
          )}
        </Card>
      </CrmListMain>
      {previewLead && (
        <LeadPreview
          key={previewLead.id}
          lead={previewLead}
          ownerName={ownerName(previewLead.assigned_user_id)}
          canComplete={previewLead.status !== "Converted" && canEditLead(previewLead)}
          onClose={() => setPreviewId(null)}
          actions={<>
            {previewLead.status !== "Converted" && canEditLead(previewLead) && <Button size="sm" variant="outline" className="h-8" onClick={() => openEdit(previewLead)}>Edit</Button>}
            {canConvertLead(previewLead) && previewLead.status !== "Converted" && previewLead.status !== "Unqualified" && <Button size="sm" variant="outline" className="h-8" onClick={() => setConvertingLead(previewLead)}>Convert</Button>}
          </>}
        />
      )}
      <CrmLeadFormDialog
        open={formOpen}
        onOpenChange={setFormOpen}
        lead={editingLead}
        currentUserId={user?.id ?? ""}
        canAssign={canAssign}
        members={assignmentTargets}
        isPending={createLead.isPending || updateLead.isPending}
        onSave={saveLead}
      />
      <LeadConversionDialog
        open={!!convertingLead}
        onOpenChange={(open) => !open && setConvertingLead(null)}
        lead={convertingLead}
        isPending={convertLead.isPending}
        onConvert={handleConvert}
      />
    </div>
  );
}
