import { useEffect, useMemo, useState } from "react";
import { CalendarClock, Loader2, Plus, Upload, UsersRound } from "lucide-react";
import { useQueryClient } from "@tanstack/react-query";
import { Link, useSearchParams } from "react-router-dom";
import { toast } from "sonner";
import { format } from "date-fns";
import { CrmDeleteRecordsDialog } from "@/components/crm/CrmDeleteRecordsDialog";
import { CrmMergeDialog } from "@/components/crm/CrmMergeDialog";
import { CrmAvatar, CrmBulkBar, LeadStagePill } from "@/components/crm/CrmLook";
import { CrmLeadsPanel } from "@/components/crm/CrmLeadsPanel";
import { CrmLastActivity, CrmNextStepCell, CrmStepButton } from "@/components/crm/CrmNextStep";
import { CrmListMain } from "@/components/crm/CrmListMain";
import { CrmNavigation } from "@/components/crm/CrmNavigation";
import { CrmPagination } from "@/components/crm/CrmPagination";
import { CrmLeadFormDialog } from "@/components/crm/CrmLeadFormDialog";
import { CrmSavedViewsToolbar } from "@/components/crm/CrmSavedViewsToolbar";
import { CrmActivityMarker } from "@/components/crm/CrmActivityMarker";
import { CrmEditableCell, type CrmCellEdit } from "@/components/crm/CrmEditableCell";
import { CrmListEmpty, CrmRowMenu } from "@/components/crm/CrmListParts";
import { CrmBoardNote } from "@/components/crm/views/CrmBoardNote";
import { CrmBoardView } from "@/components/crm/views/CrmBoardView";
import { CrmChartView } from "@/components/crm/views/CrmChartView";
import { CrmSortHeader } from "@/components/crm/views/CrmSortHeader";
import { CrmSplitView } from "@/components/crm/views/CrmSplitView";
import { CrmTableView, type CrmTableColumn } from "@/components/crm/views/CrmTableView";
import { CrmViewSwitcher } from "@/components/crm/views/CrmViewSwitcher";
import { isRowClick } from "@/lib/crm/rowClick";
import { LeadPreview } from "@/components/crm/CrmRecordPreviews";
import { LoadError, RefreshFailedNotice } from "@/components/shared/LoadError";
import { LeadConversionDialog } from "@/components/crm/LeadConversionDialog";
import { PageHeader } from "@/components/shared/PageHeader";
import { Button } from "@/components/ui/button";
import { Checkbox } from "@/components/ui/checkbox";
import { DropdownMenuItem, DropdownMenuSeparator } from "@/components/ui/dropdown-menu";
import { Select, SelectContent, SelectItem, SelectTrigger, SelectValue } from "@/components/ui/select";
import { useTeam } from "@/hooks/useCompanyData";
import { useConvertCrmLead, useCreateCrmLead, useUpdateCrmLead } from "@/hooks/useCrm";
import { useCrmCustomColumns } from "@/hooks/useCrmCustomFields";
import { customColumnKey } from "@/lib/crm/customFields";
import { useCrmGrouping, useCrmListView } from "@/hooks/useCrmListView";
import { useCrmGroupCounts, useCrmLeadsPage } from "@/hooks/useCrmPagedLists";
import { useBulkUpdateCrmLeads } from "@/hooks/useCrmBulkActions";
import { useAuth } from "@/contexts/AuthContext";
import { useCrmAccess } from "@/hooks/useCrmAccess";
import { useCrmAssignmentTargets } from "@/hooks/useCrmAssignmentTargets";
import type { CrmLead, CrmLeadSearchRow, CrmLeadStatus } from "@/integrations/supabase/appSchema";
import type { CrmLeadInput } from "@/hooks/useCrm";
import type { TeamMember } from "@/lib/tenantAdmin";
import { countFilterConditions, createEmptyFilterConfig, type CrmFilterConfig, type CrmSortConfig } from "@/lib/crm/filterEngine";
import { useCrmRowNextSteps } from "@/hooks/useCrmListPanels";
import { useMarkActivityDone } from "@/hooks/useMarkActivityDone";
import { LEAD_STAGES } from "@/lib/crm/look";
import { toLocalInput } from "@/lib/crm/activities";
import { LEAD_SOURCES } from "@/lib/crm/leads";
import { CRM_MODULE_REGISTRY, getDefaultVisibleColumns } from "@/lib/crm/filterRegistry";
import { currentPeople, OWNER_UNASSIGNED, ownerGroups, withGroupFilter, type CrmGroup, type CrmGrouping } from "@/lib/crm/listViews";

const emptyLeads: CrmLeadSearchRow[] = [];
const emptyMembers: TeamMember[] = [];
const noun = { one: "lead", many: "leads" };
const STATUS_GROUPING: CrmGrouping = {
  key: "status",
  label: "Stage",
  groups: LEAD_STAGES.map((stage) => ({ ...stage, label: stage.value === "Converted" ? "Customers" : stage.label })),
};
// The conversion flow now checks matching customers through a bounded, company-scoped lookup.

function dateLabel(value: string | null) {
  if (!value) return "—";
  const date = new Date(value);
  return Number.isNaN(date.getTime()) ? "—" : format(date, "d MMM yyyy, h:mm aaa");
}

function dayLabel(value: string) {
  const date = new Date(value);
  return Number.isNaN(date.getTime()) ? "—" : format(date, "d MMM yyyy");
}

type LeadCell = "full_name" | "business_name" | "email" | "phone" | "tin" | "status" | "source" | "follow_up_at" | "assigned_user_id";
const EDITABLE_STAGES = LEAD_STAGES.filter((stage) => stage.value !== "Converted").map(({ value, label }) => ({ value, label }));
const toOptions = (values: string[]) => values.map((value) => ({ value, label: value }));

function leadSaveError(error: unknown): Error {
  const message = error instanceof Error ? error.message : String((error as { message?: string } | null)?.message ?? "");
  if (message.includes("crm_leads_company_email_unique") || message.includes("duplicate key")) return new Error("A lead with this email already exists in this company.");
  return error instanceof Error ? error : new Error(message || "Lead could not be saved.");
}

export default function CrmLeads() {
  const { user, roles, companyId } = useAuth();
  const queryClient = useQueryClient();
  const { markDone, isSaving: markingDone } = useMarkActivityDone();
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
  const [view, setView] = useCrmListView("leads");
  const [previewRow, setPreviewRow] = useState<CrmLeadSearchRow | null>(null);
  const [editingLead, setEditingLead] = useState<CrmLead | null>(null);
  const [convertingLead, setConvertingLead] = useState<CrmLead | null>(null);
  const [selectedLeadIds, setSelectedLeadIds] = useState<string[]>([]);
  const [bulkLeadStatus, setBulkLeadStatus] = useState<CrmLeadStatus | "__none__">("__none__");
  const [bulkLeadOwner, setBulkLeadOwner] = useState<string>("__unchanged__");
  const [deleting, setDeleting] = useState<{ ids: string[]; name: string } | null>(null);
  const [mergeIds, setMergeIds] = useState<string[]>([]);
  useEffect(() => {
    if (searchParams.get("create") === "1") {
      setEditingLead(null);
      setFormOpen(true);
      const next = new URLSearchParams(searchParams);
      next.delete("create");
      setSearchParams(next, { replace: true });
    }
  }, [searchParams, setSearchParams]);

  const showsPage = view === "list" || view === "table" || view === "split";
  const leadsQuery = useCrmLeadsPage({ search, filters, sort, page, pageSize, enabled: showsPage });
  const teamQuery = useTeam();
  const createLead = useCreateCrmLead();
  const updateLead = useUpdateCrmLead();
  const convertLead = useConvertCrmLead();
  const bulkUpdateLeads = useBulkUpdateCrmLeads();

  const leads = leadsQuery.data?.rows ?? emptyLeads;
  const leadIds = useMemo(() => leads.map((lead) => lead.id), [leads]);
  const nextStep = useCrmRowNextSteps("lead_id", leadIds, view === "list");
  const customColumns = useCrmCustomColumns("leads", leadIds, visibleColumns, view === "table");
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
  const canDelete = Boolean(crmAccess.data?.canCustomize);
  const isFinanceOfficer = roles.includes("finance_officer");
  const canCreateLead = canAssign || roles.includes("staff_user") || crmAdmin || salesManager || salesRep;
  const canEditLead = (lead: CrmLead) => canAssign || crmAdmin || salesManager || ((roles.includes("staff_user") || salesRep) && lead.assigned_user_id === user?.id);
  const canConvertLead = (lead: CrmLead) => !isFinanceOfficer && (canAssign || crmAdmin || salesManager || (lead.assigned_user_id === user?.id && (roles.includes("staff_user") || salesRep)));
  const memberNames = useMemo(() => new Map(members.map((member) => [member.user_id, member.display_name || member.email || "Team member"])), [members]);
  const ownerName = (id: string | null) => id ? memberNames.get(id) ?? (id === user?.id ? "Me" : "Team member") : "Nobody";
  const dynamicOptions = useMemo(() => ({
    users: [
      ...currentPeople(members).map((m) => ({ value: m.user_id, label: m.display_name || m.email || "Team member" })),
      ...(!canAssign && user ? [{ value: user.id, label: "Me" }] : []),
    ],
  }), [members, canAssign, user]);

  const currentPage = page;
  const openLead = leads.find((lead) => lead.id === previewRow?.id);
  // Split view always has a record open; the board keeps its own rows, so it hands over the one clicked.
  const previewLead = view === "split" ? openLead ?? leads[0] : view === "kanban" ? previewRow : openLead;
  const previewId = previewLead?.id ?? null;
  const pageLeads = leads;
  const selectableLeadIds = pageLeads.filter((lead) => lead.status !== "Converted" && canEditLead(lead)).slice(0, 50).map((lead) => lead.id);
  const allSelectableLeadsSelected = selectableLeadIds.length > 0 && selectableLeadIds.every((id) => selectedLeadIds.includes(id));
  useEffect(() => { setSelectedLeadIds([]); }, [page, pageSize, search, filters, sort, view]);

  const groupings: CrmGrouping[] = [
    STATUS_GROUPING,
    { key: "assigned_user_id", label: "Looked after by", groups: [...ownerGroups(dynamicOptions.users.map((person) => person.value === user?.id ? { ...person, label: "Me" } : person), assignmentTargets.map((target) => ({ value: target.user_id, label: target.user_id === user?.id ? "Me" : target.display_name || "Team member" }))), OWNER_UNASSIGNED] },
  ];
  const { grouping, setGrouping } = useCrmGrouping("leads", groupings);
  const groupsByOwner = grouping.key === "assigned_user_id";
  const groupCounts = useCrmGroupCounts("leads", {
    search, filters, column: grouping.key, values: grouping.groups.map((group) => group.value),
    enabled: view === "chart" || (view === "kanban" && groupsByOwner),
  });
  const useLeadGroup = (group: CrmGroup, limit: number) =>
    useCrmLeadsPage({ search, filters, sort, page: 1, pageSize: limit, group: { column: grouping.key, value: group.value } });
  const moveLead = async (lead: CrmLead, group: CrmGroup) => {
    try {
      await bulkUpdateLeads.mutateAsync(groupsByOwner
        ? { leadIds: [lead.id], status: null, updateAssignee: true, assignedUserId: group.value }
        : { leadIds: [lead.id], status: group.value as CrmLeadStatus, updateAssignee: false, assignedUserId: null });
      toast.success(`${lead.business_name || lead.full_name} moved to ${group.label}`);
      await queryClient.invalidateQueries({ queryKey: ["crm-leads", companyId] }, { cancelRefetch: false });
      return true;
    } catch (error) {
      toast.error("The lead could not be moved", { description: error instanceof Error ? error.message : "Check your access and try again." });
      return false;
    }
  };

  const openCreate = () => { setEditingLead(null); setFormOpen(true); };
  const openEdit = (lead: CrmLead) => { setEditingLead(lead); setFormOpen(true); };

  const saveLead = async (input: CrmLeadInput, leadId?: string) => {
    try {
      const saved = leadId ? await updateLead.mutateAsync({ ...input, id: leadId }) : await createLead.mutateAsync(input);
      toast.success(leadId ? "Lead updated" : "Lead added");
      return saved.id;
    } catch (error) {
      throw leadSaveError(error);
    }
  };

  const savePatch = async (lead: CrmLead, patch: Partial<CrmLeadInput>) => {
    try {
      await updateLead.mutateAsync({ id: lead.id, ...patch });
    } catch (error) {
      throw leadSaveError(error);
    }
  };
  const cellEdit = (field: LeadCell, lead: CrmLead): CrmCellEdit | null => {
    if (lead.status === "Converted" || !canEditLead(lead)) return null;
    const text = (label: string, maxLength: number, type: "text" | "email" | "tel" = "text"): CrmCellEdit => ({ type, label, maxLength, value: String(lead[field] ?? ""), save: (value) => savePatch(lead, { [field]: value || null }) });
    switch (field) {
      case "full_name": return { ...text("contact name", 160), required: true };
      case "business_name": return text("company", 200);
      case "email": return text("email", 320, "email");
      case "phone": return text("phone", 40, "tel");
      case "tin": return text("TIN", 80);
      case "status": return { type: "select", label: "stage", value: lead.status, options: EDITABLE_STAGES, save: (value) => savePatch(lead, { status: value as CrmLeadStatus }) };
      case "source": return { type: "select", label: "source", value: lead.source, options: toOptions(LEAD_SOURCES), save: (value) => savePatch(lead, { source: value }) };
      case "follow_up_at": return { type: "datetime-local", label: "follow-up date", value: toLocalInput(lead.follow_up_at), save: (value) => savePatch(lead, { follow_up_at: value ? new Date(value).toISOString() : null }) };
      case "assigned_user_id": return canAssign ? {
        type: "select", label: "owner", value: lead.assigned_user_id ?? "",
        options: [{ value: "", label: "Nobody" }, ...assignmentTargets.map((target) => ({ value: target.user_id, label: target.user_id === user?.id ? "Me" : target.display_name || "Team member" }))],
        save: (value) => savePatch(lead, { assigned_user_id: value || null }),
      } : null;
    }
  };
  const nameEdit = (lead: CrmLead) => cellEdit(lead.business_name ? "business_name" : "full_name", lead);
  const customEdit = (lead: CrmLead, field: Parameters<typeof customColumns.edit>[1]) => lead.status !== "Converted" && canEditLead(lead) ? customColumns.edit(lead.id, field) : null;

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
    toast.success("They are now a customer", { description: "The company and its contact are ready to use." });
    setConvertingLead(null);
  };

  const isFiltered = search.trim().length > 0 || countFilterConditions(filters) > 0;
  const empty = (
    <CrmListEmpty
      icon={UsersRound}
      noun="leads"
      filtered={isFiltered}
      description="Add a prospect to begin tracking conversations and follow-ups."
      onClear={() => { setSearch(""); setFilters(createEmptyFilterConfig()); setPage(1); }}
      action={canCreateLead ? <Button onClick={openCreate} size="sm"><Plus data-icon="inline-start" />Add your first lead</Button> : undefined}
    />
  );
  const editItem = (lead: CrmLead) => lead.status !== "Converted" && canEditLead(lead) && <DropdownMenuItem onClick={() => openEdit(lead)}>Edit</DropdownMenuItem>;
  const deleteItem = (lead: CrmLead) => canDelete && lead.status !== "Converted" && <>
    <DropdownMenuSeparator />
    <DropdownMenuItem className="text-destructive focus:text-destructive" onClick={() => setDeleting({ ids: [lead.id], name: lead.business_name || lead.full_name })}>Delete</DropdownMenuItem>
  </>;
  const tableColumns: Array<CrmTableColumn<CrmLeadSearchRow>> = [
    { key: "full_name", label: "Contact name", sortField: "full_name", edit: (lead) => cellEdit("full_name", lead), cell: (lead) => lead.full_name },
    { key: "email", label: "Email", sortField: "email", edit: (lead) => cellEdit("email", lead), cell: (lead) => lead.email },
    { key: "phone", label: "Phone", sortField: "phone", edit: (lead) => cellEdit("phone", lead), cell: (lead) => lead.phone },
    { key: "status", label: "Stage", sortField: "status", edit: (lead) => cellEdit("status", lead), cell: (lead) => <LeadStagePill status={lead.status} /> },
    { key: "assigned_user_id", label: "Looked after by", edit: (lead) => cellEdit("assigned_user_id", lead), cell: (lead) => ownerName(lead.assigned_user_id) },
    { key: "source", label: "Came from", sortField: "source", edit: (lead) => cellEdit("source", lead), cell: (lead) => lead.source },
    { key: "next", label: "Next step", cell: (lead) => lead.status === "Converted" ? null : <CrmActivityMarker summary={lead} /> },
    { key: "follow_up_at", label: "Follow-up", sortField: "follow_up_at", edit: (lead) => cellEdit("follow_up_at", lead), cell: (lead) => lead.follow_up_at && dateLabel(lead.follow_up_at) },
    { key: "tin", label: "TIN", sortField: "tin", edit: (lead) => cellEdit("tin", lead), cell: (lead) => lead.tin },
    { key: "created_at", label: "Created", sortField: "created_at", cell: (lead) => dayLabel(lead.created_at) },
    ...customColumns.visible.map((field) => ({ key: field.id, label: field.label, sortField: customColumnKey(field.field_key), edit: (lead: CrmLeadSearchRow) => customEdit(lead, field), cell: (lead: CrmLeadSearchRow) => customColumns.cell(lead.id, field) })),
  ];
  const onSort = (next: CrmSortConfig) => { setSort(next); setPage(1); };
  const preview = previewLead && (
    <LeadPreview
      key={previewLead.id}
      lead={previewLead}
      ownerName={ownerName(previewLead.assigned_user_id)}
      canComplete={previewLead.status !== "Converted" && canEditLead(previewLead)}
      onClose={() => setPreviewRow(null)}
      actions={<>
        {previewLead.status !== "Converted" && canEditLead(previewLead) && <Button size="sm" variant="outline" className="h-8" onClick={() => openEdit(previewLead)}>Edit</Button>}
        {canConvertLead(previewLead) && previewLead.status !== "Converted" && previewLead.status !== "Unqualified" && <Button size="sm" variant="outline" className="h-8" onClick={() => setConvertingLead(previewLead)}>Make a customer</Button>}
      </>}
    />
  );

  const canImport = Boolean(crmAccess.data?.canManageSettings);
  const applyFilters = (next: CrmFilterConfig) => { setFilters(next); setPage(1); };
  const createAction = canCreateLead ? <Button size="sm" onClick={openCreate}><Plus data-icon="inline-start" />Add lead</Button> : undefined;

  return (
    <div>
      <PageHeader title="Leads" description="People and companies who may buy from you." actions={(canImport || createAction) && <>
        {canImport && <Button asChild size="sm" variant="outline"><Link to="/app/crm/setup?section=data&panel=import"><Upload data-icon="inline-start" />Import</Link></Button>}
        {createAction}
      </>} />
      <CrmNavigation />
      <CrmListMain listKey={view === "list" ? "leads" : `leads-${view}`} joined={showsPage} openFrom={view === "list" ? 1680 : Infinity}
        before={<>
          {leadsQuery.isError && leadsQuery.data && <RefreshFailedNotice subject="leads" onRetry={() => void leadsQuery.refetch()} retrying={leadsQuery.isFetching} />}
          {view === "list" && <CrmLeadsPanel filters={filters} onFilter={applyFilters} />}
        </>}
        toolbar={
        <CrmSavedViewsToolbar
          moduleKey="leads"
          search={search}
          onSearchChange={(v) => { setSearch(v); setPage(1); }}
          searchPlaceholder="Search leads…"
          filters={filters}
          onFiltersChange={applyFilters}
          sort={sort}
          onSortChange={(next) => { setSort(next); setPage(1); }}
          visibleColumns={visibleColumns}
          onVisibleColumnsChange={setVisibleColumns}
          customColumns={customColumns.columns}
          dynamicOptions={dynamicOptions}
          showColumnSelector={view === "list"}
          showSort={view !== "chart"}
        >
          <CrmViewSwitcher value={view} onChange={(next) => { setView(next); setPreviewRow(null); }} />
        </CrmSavedViewsToolbar>
        }
      >
        {selectedLeadIds.length > 0 && <CrmBulkBar>
          <span className="mr-2 text-sm font-medium">{selectedLeadIds.length} selected (maximum 50)</span>
          <Select value={bulkLeadStatus} onValueChange={(value) => setBulkLeadStatus(value as CrmLeadStatus | "__none__")}>
            <SelectTrigger className="h-9 w-44" aria-label="Bulk lead stage"><SelectValue placeholder="Change stage" /></SelectTrigger>
            <SelectContent><SelectItem value="__none__">Choose stage…</SelectItem>{EDITABLE_STAGES.map((stage) => <SelectItem key={stage.value} value={stage.value}>{stage.label}</SelectItem>)}</SelectContent>
          </Select>
          <Button size="sm" disabled={bulkLeadStatus === "__none__" || bulkUpdateLeads.isPending} onClick={() => void runBulkLeadStatus()}>Change stage</Button>
          {canAssign && <>
            <Select value={bulkLeadOwner} onValueChange={setBulkLeadOwner}>
              <SelectTrigger className="h-9 w-48" aria-label="Bulk lead owner"><SelectValue placeholder="Change owner" /></SelectTrigger>
              <SelectContent>
                <SelectItem value="__unchanged__">Choose a person…</SelectItem>
                <SelectItem value="__unassigned__">Nobody</SelectItem>
                {assignmentTargets.map((member) => <SelectItem key={member.user_id} value={member.user_id}>{member.display_name || "Team member"}</SelectItem>)}
              </SelectContent>
            </Select>
            <Button size="sm" variant="outline" disabled={bulkLeadOwner === "__unchanged__" || bulkUpdateLeads.isPending} onClick={() => void runBulkLeadOwner()}>Hand over</Button>
          </>}
          {canDelete && selectedLeadIds.length >= 2 && selectedLeadIds.length <= 5 && <Button size="sm" variant="outline" onClick={() => setMergeIds(selectedLeadIds)}>Merge</Button>}
          {canDelete && <Button size="sm" variant="outline" className="text-destructive hover:text-destructive" onClick={() => setDeleting({ ids: selectedLeadIds, name: selectedLeadIds.length === 1 ? "1 lead" : `${selectedLeadIds.length} leads` })}>Delete</Button>}
          <Button size="sm" variant="ghost" onClick={() => setSelectedLeadIds([])}>Clear selection</Button>
        </CrmBulkBar>}
        {view === "kanban" ? (
          <CrmBoardView<CrmLeadSearchRow>
            noun={noun}
            grouping={grouping}
            groupings={groupings}
            onGroupingChange={setGrouping}
            useRows={useLeadGroup}
            resetKey={JSON.stringify([search, filters, sort])}
            card={(lead) => ({
              title: lead.business_name || lead.full_name,
              href: `/app/crm/leads/${lead.id}`,
              lines: [lead.business_name ? lead.full_name : lead.email || lead.phone, groupsByOwner ? null : lead.assigned_user_id === user?.id ? null : ownerName(lead.assigned_user_id)],
              footer: <>
                {lead.status === "Converted" ? <span className="font-medium text-success">Now a customer</span> : <CrmActivityMarker summary={lead} />}
                {groupsByOwner ? <LeadStagePill status={lead.status} /> : <span className="truncate">{lead.source}</span>}
              </>,
              menu: lead.status !== "Converted" && <>{editItem(lead)}{deleteItem(lead)}</>,
            })}
            canMove={(lead) => lead.status !== "Converted" && (groupsByOwner ? canAssign : canEditLead(lead))}
            canReceive={(group) => group.value !== "Converted"}
            onMove={moveLead}
            selected={previewRow}
            onOpen={setPreviewRow}
            onSelectedRefresh={setPreviewRow}
            note={<CrmBoardNote counts={groupsByOwner ? groupCounts.data : undefined} grouping={grouping} noun={noun} />}
          />
        ) : view === "chart" ? (
          <CrmChartView
            noun={noun}
            grouping={grouping}
            groupings={groupings}
            onGroupingChange={setGrouping}
            query={groupCounts}
            sortBars={groupsByOwner}
            canOpen={(group) => group.value !== null}
            onOpen={(group) => {
              const field = CRM_MODULE_REGISTRY.leads.fields.find((item) => item.key === grouping.key);
              if (!field || group.value === null) return;
              setFilters(withGroupFilter(filters, field, group.value));
              setPage(1);
              setView("list");
            }}
            empty={empty}
          />
        ) : <>
          {leadsQuery.isLoading ? (
            <div className="flex items-center justify-center gap-2 p-16 text-sm text-muted-foreground"><Loader2 className="h-4 w-4 animate-spin" />Loading leads</div>
          ) : leadsQuery.isError && !leadsQuery.data ? (
            <LoadError subject="leads" onRetry={() => void leadsQuery.refetch()} retrying={leadsQuery.isFetching} />
          ) : pageLeads.length === 0 ? (
            empty
          ) : (
            <>
              {view === "table" ? (
                <CrmTableView<CrmLeadSearchRow> label="Leads table" nameEdit={nameEdit} nameLabel="Lead" nameSortField="business_name" name={(lead) => lead.business_name || lead.full_name} href={(lead) => `/app/crm/leads/${lead.id}`} rows={pageLeads} columns={tableColumns} sort={sort} onSort={onSort} selectedId={previewId} onOpen={setPreviewRow} />
              ) : view === "split" ? (
                <CrmSplitView
                  label="Leads"
                  items={pageLeads.map((lead) => ({ id: lead.id, title: lead.business_name || lead.full_name, subtitle: [lead.full_name, lead.email || lead.phone].filter(Boolean).join(" · "), badge: <LeadStagePill status={lead.status} /> }))}
                  selectedId={previewId}
                  onSelect={(id) => setPreviewRow(leads.find((lead) => lead.id === id) ?? null)}
                >
                  {preview}
                </CrmSplitView>
              ) : <div className="relative overflow-x-auto">
                <table className="w-full min-w-[820px] text-sm max-[1400px]:[&_td:not(:first-child)]:px-2 max-[1400px]:[&_th:not(:first-child)]:px-2">
                  <thead className="border-b border-border text-left text-xs text-muted-foreground">
                    <tr>
                      <th scope="col" className="w-10 py-2.5 pl-4 pr-1 [&>button]:block"><Checkbox checked={allSelectableLeadsSelected} onCheckedChange={(checked) => setSelectedLeadIds(checked ? [...selectableLeadIds] : [])} aria-label="Select up to 50 editable leads on this page" /></th>
                      <CrmSortHeader field={visibleColumns.includes("business_name") ? "business_name" : "full_name"} sort={sort} onSort={onSort} className="px-3 py-2.5">Lead</CrmSortHeader>
                      {visibleColumns.includes("source") && <CrmSortHeader field="source" sort={sort} onSort={onSort} className="px-3 py-2.5">Came from</CrmSortHeader>}
                      <th scope="col" className="whitespace-nowrap px-3 py-2.5 font-medium">Next step</th>
                      {visibleColumns.includes("last_activity_at") && <th scope="col" className="whitespace-nowrap px-3 py-2.5 font-medium">Last activity</th>}
                      {visibleColumns.includes("status") && <CrmSortHeader field="status" sort={sort} onSort={onSort} className="px-3 py-2.5">Stage</CrmSortHeader>}
                      {visibleColumns.includes("assigned_user_id") && <th scope="col" className="whitespace-nowrap px-3 py-2.5 font-medium">Looked after by</th>}
                      {visibleColumns.includes("follow_up_at") && <CrmSortHeader field="follow_up_at" sort={sort} onSort={onSort} className="px-3 py-2.5">Follow-up</CrmSortHeader>}
                      {visibleColumns.includes("created_at") && <CrmSortHeader field="created_at" sort={sort} onSort={onSort} className="px-3 py-2.5">Added</CrmSortHeader>}
                      {customColumns.visible.map((field) => <CrmSortHeader key={field.id} field={customColumnKey(field.field_key)} sort={sort} onSort={onSort} className="px-3 py-2.5">{field.label}</CrmSortHeader>)}
                      <th scope="col" className="px-3 py-2.5 font-medium"><span className="sr-only">Actions</span></th>
                    </tr>
                  </thead>
                  <tbody>
                    {pageLeads.map((lead) => {
                      const name = lead.business_name || lead.full_name;
                      const showsCompany = visibleColumns.includes("business_name") && Boolean(lead.business_name);
                      const under = [showsCompany && lead.full_name, ...(visibleColumns.includes("contact") ? [lead.email, lead.phone] : [])].filter(Boolean).join(" · ");
                      const open = lead.status !== "Converted";
                      const step = nextStep(lead);
                      return (
                      <tr key={lead.id} onClick={(event) => { if (isRowClick(event)) setPreviewRow(lead); }} data-state={previewId === lead.id ? "selected" : undefined} className="cursor-pointer border-b border-border last:border-0 hover:bg-muted/40 data-[state=selected]:bg-primary/5">
                        <td className="w-10 py-2.5 pl-4 pr-1 [&>button]:block"><Checkbox checked={selectedLeadIds.includes(lead.id)} disabled={!open || !canEditLead(lead) || (selectedLeadIds.length >= 50 && !selectedLeadIds.includes(lead.id))} onCheckedChange={(checked) => setSelectedLeadIds((current) => checked ? [...current, lead.id] : current.filter((id) => id !== lead.id))} aria-label={`Select ${name}`} /></td>
                        <td className="max-w-56 px-3 py-2.5">
                          <div className="flex items-center gap-3">
                            <CrmAvatar name={name} />
                            <div className="min-w-0 flex-1">
                              <CrmEditableCell edit={visibleColumns.includes("business_name") ? nameEdit(lead) : cellEdit("full_name", lead)}>
                                <Link to={`/app/crm/leads/${lead.id}`} className="block truncate font-semibold hover:text-primary hover:underline">{showsCompany ? lead.business_name : lead.full_name}</Link>
                              </CrmEditableCell>
                              {under && <p className="truncate text-xs text-muted-foreground">{under}</p>}
                            </div>
                          </div>
                        </td>
                        {visibleColumns.includes("source") && <td className="px-3 py-2.5 text-muted-foreground"><CrmEditableCell edit={cellEdit("source", lead)}>{lead.source}</CrmEditableCell></td>}
                        <td className="px-3 py-2.5">{open ? <CrmNextStepCell step={step} /> : <span className="text-muted-foreground">—</span>}</td>
                        {visibleColumns.includes("last_activity_at") && <td className="whitespace-nowrap px-3 py-2.5 text-muted-foreground"><CrmLastActivity summary={lead} /></td>}
                        {visibleColumns.includes("status") && <td className="px-3 py-2.5"><CrmEditableCell edit={cellEdit("status", lead)}><LeadStagePill status={lead.status} /></CrmEditableCell></td>}
                        {visibleColumns.includes("assigned_user_id") && <td className="whitespace-nowrap px-3 py-2.5 text-muted-foreground"><CrmEditableCell edit={cellEdit("assigned_user_id", lead)}>{ownerName(lead.assigned_user_id)}</CrmEditableCell></td>}
                        {visibleColumns.includes("follow_up_at") && <td className="whitespace-nowrap px-3 py-2.5 text-muted-foreground"><CrmEditableCell edit={cellEdit("follow_up_at", lead)}>{lead.follow_up_at ? <span className="inline-flex items-center gap-1.5"><CalendarClock aria-hidden="true" className="h-3.5 w-3.5" />{dateLabel(lead.follow_up_at)}</span> : "—"}</CrmEditableCell></td>}
                        {visibleColumns.includes("created_at") && <td className="whitespace-nowrap px-3 py-2.5 text-muted-foreground">{dayLabel(lead.created_at)}</td>}
                        {customColumns.visible.map((field) => <td key={field.id} className="max-w-52 truncate px-3 py-2.5 text-muted-foreground" title={customColumns.cell(lead.id, field)}><CrmEditableCell edit={customEdit(lead, field)}>{customColumns.cell(lead.id, field)}</CrmEditableCell></td>)}
                        <td className="py-2.5 pl-3 pr-4">
                          <div className="flex items-center justify-end gap-1">
                            {open && canEditLead(lead) && <CrmStepButton step={step} name={name} planTo={`/app/crm/activities?lead=${encodeURIComponent(lead.id)}`} onDone={markDone} disabled={markingDone} />}
                            <CrmRowMenu label={name}>
                              <DropdownMenuItem onClick={() => setPreviewRow(lead)}>Preview</DropdownMenuItem>
                              <DropdownMenuItem asChild><Link to={`/app/crm/leads/${lead.id}`}>Open full record</Link></DropdownMenuItem>
                              {open && canEditLead(lead) && <DropdownMenuItem onClick={() => openEdit(lead)}>Edit</DropdownMenuItem>}
                              {canConvertLead(lead) && open && lead.status !== "Unqualified" && <DropdownMenuItem onClick={() => setConvertingLead(lead)}>Make a customer</DropdownMenuItem>}
                              <DropdownMenuItem asChild><Link to={`/app/crm/activities?lead=${encodeURIComponent(lead.id)}`}>Log activity</Link></DropdownMenuItem>
                              {deleteItem(lead)}
                            </CrmRowMenu>
                          </div>
                        </td>
                      </tr>
                      );
                    })}
                  </tbody>
                </table>
              </div>}
              <CrmPagination page={currentPage} pageSize={pageSize} totalCount={totalCount} onPageChange={setPage} onPageSizeChange={(size) => { setPageSize(size); setPage(1); }} />
            </>
          )}
        </>}
      </CrmListMain>
      {view !== "split" && preview}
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
      <CrmDeleteRecordsDialog moduleKey="leads" ids={deleting?.ids ?? []} name={deleting?.name ?? ""} onClose={() => setDeleting(null)} onDeleted={() => { setSelectedLeadIds([]); setPreviewRow(null); }} />
      <CrmMergeDialog moduleKey="leads" ids={mergeIds} ownerName={ownerName} onClose={() => setMergeIds([])} onMerged={() => { setSelectedLeadIds([]); setPreviewRow(null); }} />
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
