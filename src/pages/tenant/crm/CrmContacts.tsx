import { useEffect, useMemo, useState } from "react";
import { Loader2, Plus, Upload, UserRound } from "lucide-react";
import { useQueryClient } from "@tanstack/react-query";
import { Link, useSearchParams } from "react-router-dom";
import { toast } from "sonner";
import { PageHeader } from "@/components/shared/PageHeader";
import { CrmDeleteRecordsDialog } from "@/components/crm/CrmDeleteRecordsDialog";
import { CrmMergeDialog } from "@/components/crm/CrmMergeDialog";
import { CrmContactsPanel } from "@/components/crm/CrmContactsPanel";
import { CrmAvatar, CrmBulkBar } from "@/components/crm/CrmLook";
import { CrmLastActivity, CrmNextStepCell } from "@/components/crm/CrmNextStep";
import { CrmListMain } from "@/components/crm/CrmListMain";
import { CrmNavigation } from "@/components/crm/CrmNavigation";
import { CrmContactFormDialog } from "@/components/crm/CrmContactFormDialog";
import { CrmPagination } from "@/components/crm/CrmPagination";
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
import { ContactPreview } from "@/components/crm/CrmRecordPreviews";
import { LoadError, RefreshFailedNotice } from "@/components/shared/LoadError";
import { Badge } from "@/components/ui/badge";
import { Button } from "@/components/ui/button";
import { Checkbox } from "@/components/ui/checkbox";
import { DropdownMenuCheckboxItem, DropdownMenuItem, DropdownMenuSeparator } from "@/components/ui/dropdown-menu";
import { Select, SelectContent, SelectItem, SelectTrigger, SelectValue } from "@/components/ui/select";
import { useAuth } from "@/contexts/AuthContext";
import { useCanCompleteCrmActivity } from "@/hooks/useCanCompleteCrmActivity";
import { useCrmAccess } from "@/hooks/useCrmAccess";
import { useCrmAssignmentTargets } from "@/hooks/useCrmAssignmentTargets";
import { useBulkUpdateCrmContacts } from "@/hooks/useCrmBulkActions";
import { useTeam } from "@/hooks/useCompanyData";
import { useCreateCrmContact, useUpdateCrmContact, type CrmContactInput } from "@/hooks/useCrm";
import { useCrmCustomColumns } from "@/hooks/useCrmCustomFields";
import { customColumnKey } from "@/lib/crm/customFields";
import { useCrmRowNextSteps } from "@/hooks/useCrmListPanels";
import { fullDay } from "@/lib/crm/when";
import { useCrmGrouping, useCrmListView } from "@/hooks/useCrmListView";
import { useCrmContactsPage, useCrmGroupCounts } from "@/hooks/useCrmPagedLists";
import type { CrmContact, CrmContactSearchRow } from "@/integrations/supabase/appSchema";
import type { TeamMember } from "@/lib/tenantAdmin";
import { countFilterConditions, createEmptyFilterConfig, type CrmFilterConfig, type CrmFilterGroup, type CrmSortConfig } from "@/lib/crm/filterEngine";
import { CRM_MODULE_REGISTRY, getDefaultVisibleColumns } from "@/lib/crm/filterRegistry";
import { currentPeople, OWNER_UNASSIGNED, ownerGroups, withGroupFilter, type CrmGroup, type CrmGrouping } from "@/lib/crm/listViews";

const emptyContacts: CrmContactSearchRow[] = [];
const emptyMembers: TeamMember[] = [];
const noun = { one: "contact", many: "contacts" };
const ACTIVE_GROUPING: CrmGrouping = { key: "is_active", label: "Status", groups: [{ value: "true", label: "Active" }, { value: "false", label: "Inactive" }] };

function containsFilterField(group: CrmFilterGroup, fieldKey: string): boolean {
  return group.conditions.some((condition) => condition.field === fieldKey)
    || (group.groups ?? []).some((child) => containsFilterField(child, fieldKey));
}

type ContactCell = "full_name" | "job_title" | "department" | "email" | "phone" | "assigned_user_id" | "is_active";

export default function CrmContacts() {
  const { user, roles, companyId } = useAuth();
  const queryClient = useQueryClient();
  const crmAccess = useCrmAccess();
  const [search, setSearch] = useState("");
  const [activeOnly, setActiveOnly] = useState(true);
  const [filters, setFilters] = useState<CrmFilterConfig>(createEmptyFilterConfig);
  const [sort, setSort] = useState<CrmSortConfig>(CRM_MODULE_REGISTRY.contacts.defaultSort);
  const [visibleColumns, setVisibleColumns] = useState<string[]>(() => getDefaultVisibleColumns("contacts"));
  const [page, setPage] = useState(1);
  const [pageSize, setPageSize] = useState(25);
  const [searchParams, setSearchParams] = useSearchParams();
  const [formOpen, setFormOpen] = useState(false);
  const [view, setView] = useCrmListView("contacts");
  const [previewRow, setPreviewRow] = useState<CrmContactSearchRow | null>(null);
  const [editingContact, setEditingContact] = useState<CrmContact | null>(null);
  const [selectedContactIds, setSelectedContactIds] = useState<string[]>([]);
  const [bulkStatus, setBulkStatus] = useState<"__none__" | "active" | "inactive">("__none__");
  const [bulkOwner, setBulkOwner] = useState<string>("__unchanged__");
  const [deleting, setDeleting] = useState<{ ids: string[]; name: string } | null>(null);
  const [mergeIds, setMergeIds] = useState<string[]>([]);

  useEffect(() => {
    if (searchParams.get("create") === "1") {
      setEditingContact(null);
      setFormOpen(true);
      const next = new URLSearchParams(searchParams);
      next.delete("create");
      setSearchParams(next, { replace: true });
    }
  }, [searchParams, setSearchParams]);

  const showsPage = view === "list" || view === "table" || view === "split";
  const limitToActive = activeOnly && !containsFilterField(filters, "is_active");
  const contactsQuery = useCrmContactsPage({ search, filters, sort, page, pageSize, activeOnly: limitToActive, enabled: showsPage });
  const teamQuery = useTeam();
  const assignmentTargets = useCrmAssignmentTargets("crm.contacts.assign");
  const createContact = useCreateCrmContact();
  const updateContact = useUpdateCrmContact();
  const bulkUpdateContacts = useBulkUpdateCrmContacts();

  const contacts = contactsQuery.data?.rows ?? emptyContacts;
  const contactIds = useMemo(() => contacts.map((contact) => contact.id), [contacts]);
  const nextStep = useCrmRowNextSteps("contact_id", contactIds, view === "list");
  const customColumns = useCrmCustomColumns("contacts", contactIds, visibleColumns, view === "table");
  const totalCount = contactsQuery.data?.totalCount ?? 0;
  const pageCount = contactsQuery.data?.pageCount ?? 1;
  const members = teamQuery.data?.members ?? emptyMembers;
  const crmProfiles = crmAccess.data?.profiles ?? [];
  const canManage = roles.includes("company_admin") || roles.includes("staff_user") || crmProfiles.some((profile) => ["crm_admin", "sales_manager", "sales_rep", "sales_support"].includes(profile));
  const canDelete = Boolean(crmAccess.data?.canCustomize);
  const canAssign = (assignmentTargets.data?.length ?? 0) > 0;
  const memberNames = useMemo(() => new Map(members.map((member) => [member.user_id, member.display_name || member.email || "Team member"])), [members]);
  const ownerName = (id: string | null) => id === user?.id ? "Me" : id ? memberNames.get(id) ?? "Team member" : "Nobody";
  const canEditContact = (contact: CrmContact) => canManage && (canAssign || contact.assigned_user_id === user?.id);
  const canCompleteActivity = useCanCompleteCrmActivity();
  const openContact = contacts.find((contact) => contact.id === previewRow?.id);
  const previewContact = view === "split" ? openContact ?? contacts[0] : view === "kanban" ? previewRow : openContact;
  const previewId = previewContact?.id ?? null;
  const dynamicOptions = useMemo(() => ({
    users: [
      ...currentPeople(members).map((member) => ({ value: member.user_id, label: member.display_name || member.email || "Team member" })),
      ...(!canAssign && user ? [{ value: user.id, label: "Me" }] : []),
    ],
  }), [members, canAssign, user]);

  useEffect(() => {
    if (!contactsQuery.isLoading && page > pageCount) setPage(pageCount);
  }, [contactsQuery.isLoading, page, pageCount]);
  useEffect(() => { setSelectedContactIds([]); }, [page, pageSize, search, filters, sort, activeOnly, view]);

  const groupings: CrmGrouping[] = [
    { key: "assigned_user_id", label: "Looked after by", groups: [...ownerGroups(dynamicOptions.users.map((person) => person.value === user?.id ? { ...person, label: "Me" } : person), (assignmentTargets.data ?? []).map((target) => ({ value: target.user_id, label: target.user_id === user?.id ? "Me" : target.display_name || "Team member" }))), OWNER_UNASSIGNED] },
    ACTIVE_GROUPING,
  ];
  const { grouping, setGrouping } = useCrmGrouping("contacts", groupings);
  const groupsByOwner = grouping.key === "assigned_user_id";
  // Grouping by status needs both kinds, whatever the Active only button says.
  const groupLimitToActive = limitToActive && groupsByOwner;
  const groupCounts = useCrmGroupCounts("contacts", {
    search, filters, column: grouping.key, values: grouping.groups.map((group) => group.value),
    where: groupLimitToActive ? { is_active: true } : undefined,
    enabled: view === "chart" || (view === "kanban" && groupsByOwner),
  });
  const useContactGroup = (group: CrmGroup, limit: number) =>
    useCrmContactsPage({ search, filters, sort, page: 1, pageSize: limit, activeOnly: groupLimitToActive, group: { column: grouping.key, value: group.value } });
  const moveContact = async (contact: CrmContact, group: CrmGroup) => {
    try {
      await bulkUpdateContacts.mutateAsync(groupsByOwner
        ? { contactIds: [contact.id], isActive: null, updateAssignee: true, assignedUserId: group.value }
        : { contactIds: [contact.id], isActive: group.value === "true", updateAssignee: false, assignedUserId: null });
      toast.success(`${contact.full_name} moved to ${group.label}`);
      await queryClient.invalidateQueries({ queryKey: ["crm-contacts", companyId] }, { cancelRefetch: false });
      return true;
    } catch (error) {
      toast.error("The contact could not be moved", { description: error instanceof Error ? error.message : "Check your access and try again." });
      return false;
    }
  };

  const selectableIds = contacts.filter((c) => canManage && (canAssign || c.assigned_user_id === user?.id)).slice(0, 50).map((c) => c.id);
  const allSelected = selectableIds.length > 0 && selectableIds.every((id) => selectedContactIds.includes(id));

  const runBulkContactsStatus = async () => {
    if (bulkStatus === "__none__" || selectedContactIds.length === 0) return;
    try {
      const updated = await bulkUpdateContacts.mutateAsync({
        contactIds: selectedContactIds,
        isActive: bulkStatus === "active",
        updateAssignee: false,
        assignedUserId: null,
      });
      toast.success(`${updated} contact${updated === 1 ? "" : "s"} updated.`);
      setSelectedContactIds([]);
      setBulkStatus("__none__");
    } catch (error) {
      toast.error("Bulk contact update failed", { description: error instanceof Error ? error.message : "Check permissions and try again." });
    }
  };

  const runBulkContactsOwner = async () => {
    if (!canAssign || bulkOwner === "__unchanged__" || selectedContactIds.length === 0) return;
    try {
      const updated = await bulkUpdateContacts.mutateAsync({
        contactIds: selectedContactIds,
        isActive: null,
        updateAssignee: true,
        assignedUserId: bulkOwner === "__unassigned__" ? null : bulkOwner,
      });
      toast.success(`${updated} contact${updated === 1 ? "" : "s"} reassigned.`);
      setSelectedContactIds([]);
      setBulkOwner("__unchanged__");
    } catch (error) {
      toast.error("Bulk contact assignment failed", { description: error instanceof Error ? error.message : "Check permissions and try again." });
    }
  };

  const openCreate = () => { setEditingContact(null); setFormOpen(true); };
  const openEdit = (contact: CrmContact) => { setEditingContact(contact); setFormOpen(true); };
  const saveContact = async (input: CrmContactInput, contactId?: string) => {
    try {
      if (contactId) {
        const { customer_id, ...updates } = input;
        void customer_id;
        await updateContact.mutateAsync({ ...updates, id: contactId });
        toast.success("Contact updated");
        return contactId;
      }
      const created = await createContact.mutateAsync(input);
      toast.success("Contact created");
      return created.id;
    } catch (error) {
      throw new Error(error instanceof Error ? error.message : "Contact could not be saved.");
    }
  };

  const cellEdit = (field: ContactCell, contact: CrmContact): CrmCellEdit | null => {
    if (!canEditContact(contact)) return null;
    const save = (patch: Partial<Omit<CrmContactInput, "customer_id">>) => updateContact.mutateAsync({ id: contact.id, ...patch });
    const text = (label: string, maxLength: number, type: "text" | "email" | "tel" = "text"): CrmCellEdit => ({ type, label, maxLength, value: String(contact[field] ?? ""), save: (value) => save({ [field]: value || null }) });
    switch (field) {
      case "full_name": return { ...text("contact name", 160), required: true };
      case "job_title": return text("job title", 160);
      case "department": return text("department", 120);
      case "email": return text("email", 320, "email");
      case "phone": return text("phone", 40, "tel");
      case "is_active": return { type: "select", label: "status", value: String(contact.is_active), options: [{ value: "true", label: "Active" }, { value: "false", label: "Inactive" }], save: (value) => save({ is_active: value === "true" }) };
      case "assigned_user_id": return canAssign ? {
        type: "select", label: "owner", value: contact.assigned_user_id ?? "",
        options: [{ value: "", label: "Nobody" }, ...(assignmentTargets.data ?? []).map((target) => ({ value: target.user_id, label: target.user_id === user?.id ? "Me" : target.display_name || "Team member" }))],
        save: (value) => save({ assigned_user_id: value || null }),
      } : null;
    }
  };
  const customEdit = (contact: CrmContact, field: Parameters<typeof customColumns.edit>[1]) => canEditContact(contact) ? customColumns.edit(contact.id, field) : null;

  const empty = (
    <CrmListEmpty
      icon={UserRound}
      noun={limitToActive ? "active contacts" : "contacts"}
      filtered={search.trim().length > 0 || countFilterConditions(filters) > 0}
      description="Add people to your customer accounts, or convert a qualified lead to create its account and contact together."
      onClear={() => { setSearch(""); setFilters(createEmptyFilterConfig()); setPage(1); }}
      action={canManage ? <Button size="sm" onClick={openCreate}><Plus data-icon="inline-start" />Add your first contact</Button> : undefined}
    />
  );
  const deleteItem = (contact: CrmContact) => canDelete && <>
    <DropdownMenuSeparator />
    <DropdownMenuItem className="text-destructive focus:text-destructive" onClick={() => setDeleting({ ids: [contact.id], name: contact.full_name })}>Delete</DropdownMenuItem>
  </>;
  const tableColumns: Array<CrmTableColumn<CrmContactSearchRow>> = [
    { key: "account", label: "Company", sortField: "account_name", cell: (contact) => contact.account_name },
    { key: "job_title", label: "Job title", sortField: "job_title", edit: (contact) => cellEdit("job_title", contact), cell: (contact) => contact.job_title },
    { key: "department", label: "Department", sortField: "department", edit: (contact) => cellEdit("department", contact), cell: (contact) => contact.department },
    { key: "email", label: "Email", sortField: "email", edit: (contact) => cellEdit("email", contact), cell: (contact) => contact.email },
    { key: "phone", label: "Phone", sortField: "phone", edit: (contact) => cellEdit("phone", contact), cell: (contact) => contact.phone },
    { key: "assigned_user_id", label: "Looked after by", edit: (contact) => cellEdit("assigned_user_id", contact), cell: (contact) => ownerName(contact.assigned_user_id) },
    { key: "next", label: "Next step", cell: (contact) => <CrmActivityMarker summary={contact} /> },
    { key: "is_primary", label: "Main contact", sortField: "is_primary", cell: (contact) => contact.is_primary ? "Yes" : "No" },
    { key: "is_active", label: "Status", sortField: "is_active", edit: (contact) => cellEdit("is_active", contact), cell: (contact) => <Badge variant={contact.is_active ? "secondary" : "outline"}>{contact.is_active ? "Active" : "Inactive"}</Badge> },
    { key: "created_at", label: "Added", sortField: "created_at", cell: (contact) => fullDay(contact.created_at) },
    ...customColumns.visible.map((field) => ({ key: field.id, label: field.label, sortField: customColumnKey(field.field_key), edit: (contact: CrmContactSearchRow) => customEdit(contact, field), cell: (contact: CrmContactSearchRow) => customColumns.cell(contact.id, field) })),
  ];
  const onSort = (next: CrmSortConfig) => { setSort(next); setPage(1); };
  const preview = previewContact && (
    <ContactPreview
      key={previewContact.id}
      contact={previewContact}
      ownerName={ownerName(previewContact.assigned_user_id)}
      canComplete={canCompleteActivity}
      onClose={() => setPreviewRow(null)}
      actions={canEditContact(previewContact) ? <Button size="sm" variant="outline" className="h-8" onClick={() => openEdit(previewContact)}>Edit</Button> : undefined}
    />
  );

  const createAction = canManage ? <Button size="sm" onClick={openCreate}><Plus data-icon="inline-start" />Add contact</Button> : undefined;

  const canImport = Boolean(crmAccess.data?.canManageSettings);
  const applyFilters = (next: CrmFilterConfig) => { setFilters(next); setPage(1); };

  return (
    <div>
      <PageHeader title="Contacts" description="The people you talk to at each customer." actions={(canImport || createAction) && <>
        {canImport && <Button asChild size="sm" variant="outline"><Link to="/app/crm/setup?section=data&panel=import"><Upload data-icon="inline-start" />Import</Link></Button>}
        {createAction}
      </>} />
      <CrmNavigation />
      <CrmListMain listKey={view === "list" ? "contacts" : `contacts-${view}`} joined={showsPage} openFrom={view === "list" ? 1680 : Infinity}
        before={<>
          {contactsQuery.isError && contactsQuery.data && <RefreshFailedNotice subject="contacts" onRetry={() => void contactsQuery.refetch()} retrying={contactsQuery.isFetching} />}
          {view === "list" && <CrmContactsPanel filters={filters} onFilter={applyFilters} canPlan={canManage} />}
        </>}
        toolbar={
        <CrmSavedViewsToolbar
          moduleKey="contacts"
          search={search}
          onSearchChange={(value) => { setSearch(value); setPage(1); }}
          searchPlaceholder="Search contacts…"
          filters={filters}
          onFiltersChange={applyFilters}
          sort={sort}
          onSortChange={(value) => { setSort(value); setPage(1); }}
          visibleColumns={visibleColumns}
          onVisibleColumnsChange={setVisibleColumns}
          customColumns={customColumns.columns}
          dynamicOptions={dynamicOptions}
          showColumnSelector={view === "list"}
          exportWhere={limitToActive ? { is_active: true } : undefined}
          showSort={view !== "chart"}
          menu={
            <DropdownMenuCheckboxItem checked={activeOnly} disabled={!showsPage && !groupsByOwner} onSelect={(event) => event.preventDefault()} onCheckedChange={(checked) => { setActiveOnly(checked); setPage(1); }}>Active only</DropdownMenuCheckboxItem>
          }
        >
          <CrmViewSwitcher value={view} onChange={(next) => { setView(next); setPreviewRow(null); }} />
        </CrmSavedViewsToolbar>
        }
      >
        {selectedContactIds.length > 0 && (
          <CrmBulkBar>
            <span className="mr-2 text-sm font-medium">{selectedContactIds.length} selected (max 50)</span>
            <Select value={bulkStatus} onValueChange={(v) => setBulkStatus(v as "__none__" | "active" | "inactive")}>
              <SelectTrigger className="h-9 w-40" aria-label="Bulk contact status"><SelectValue placeholder="Status" /></SelectTrigger>
              <SelectContent>
                <SelectItem value="__none__">Choose status…</SelectItem>
                <SelectItem value="active">Mark active</SelectItem>
                <SelectItem value="inactive">Mark inactive</SelectItem>
              </SelectContent>
            </Select>
            <Button size="sm" disabled={bulkStatus === "__none__" || bulkUpdateContacts.isPending} onClick={() => void runBulkContactsStatus()}>Update status</Button>
            {canAssign && (
              <>
                <Select value={bulkOwner} onValueChange={setBulkOwner}>
                  <SelectTrigger className="h-9 w-48" aria-label="Bulk contact owner"><SelectValue placeholder="Change owner" /></SelectTrigger>
                  <SelectContent>
                    <SelectItem value="__unchanged__">Choose a person…</SelectItem>
                    <SelectItem value="__unassigned__">Nobody</SelectItem>
                    {(assignmentTargets.data ?? []).map((member) => (
                      <SelectItem key={member.user_id} value={member.user_id}>{member.display_name || "Team member"}</SelectItem>
                    ))}
                  </SelectContent>
                </Select>
                <Button size="sm" variant="outline" disabled={bulkOwner === "__unchanged__" || bulkUpdateContacts.isPending} onClick={() => void runBulkContactsOwner()}>Hand over</Button>
              </>
            )}
            {canDelete && selectedContactIds.length >= 2 && selectedContactIds.length <= 5 && <Button size="sm" variant="outline" onClick={() => setMergeIds(selectedContactIds)}>Merge</Button>}
            {canDelete && <Button size="sm" variant="outline" className="text-destructive hover:text-destructive" onClick={() => setDeleting({ ids: selectedContactIds, name: selectedContactIds.length === 1 ? "1 contact" : `${selectedContactIds.length} contacts` })}>Delete</Button>}
            <Button size="sm" variant="ghost" onClick={() => setSelectedContactIds([])}>Clear</Button>
          </CrmBulkBar>
        )}
        {view === "kanban" ? (
          <CrmBoardView<CrmContactSearchRow>
            noun={noun}
            grouping={grouping}
            groupings={groupings}
            onGroupingChange={setGrouping}
            useRows={useContactGroup}
            resetKey={JSON.stringify([search, filters, sort, activeOnly])}
            card={(contact) => ({
              title: contact.full_name,
              href: `/app/crm/contacts/${contact.id}`,
              lines: [[contact.job_title, contact.account_name].filter(Boolean).join(" · "), contact.email || contact.phone, groupsByOwner ? null : ownerName(contact.assigned_user_id)],
              footer: <CrmActivityMarker summary={contact} />,
              menu: canEditContact(contact) && <><DropdownMenuItem onClick={() => openEdit(contact)}>Edit</DropdownMenuItem>{deleteItem(contact)}</>,
            })}
            canMove={(contact) => groupsByOwner ? canAssign : canEditContact(contact)}
            onMove={moveContact}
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
              const field = CRM_MODULE_REGISTRY.contacts.fields.find((item) => item.key === grouping.key);
              if (!field || group.value === null) return;
              setFilters(withGroupFilter(filters, field, group.value));
              setPage(1);
              setView("list");
            }}
            empty={empty}
          />
        ) : <>
          {contactsQuery.isLoading ? (
            <div className="flex items-center justify-center gap-2 p-16 text-sm text-muted-foreground"><Loader2 className="h-4 w-4 animate-spin" />Loading contacts</div>
          ) : contactsQuery.isError && !contactsQuery.data ? (
            <LoadError subject="contacts" onRetry={() => void contactsQuery.refetch()} retrying={contactsQuery.isFetching} />
          ) : contacts.length === 0 ? (
            empty
          ) : view === "table" ? (
            <CrmTableView<CrmContactSearchRow> label="Contacts table" nameEdit={(contact) => cellEdit("full_name", contact)} nameLabel="Contact" nameSortField="full_name" name={(contact) => contact.full_name} href={(contact) => `/app/crm/contacts/${contact.id}`} rows={contacts} columns={tableColumns} sort={sort} onSort={onSort} selectedId={previewId} onOpen={setPreviewRow} />
          ) : view === "split" ? (
            <CrmSplitView
              label="Contacts"
              items={contacts.map((contact) => ({ id: contact.id, title: contact.full_name, subtitle: [contact.job_title, contact.account_name].filter(Boolean).join(" · ") }))}
              selectedId={previewId}
              onSelect={(id) => setPreviewRow(contacts.find((contact) => contact.id === id) ?? null)}
            >
              {preview}
            </CrmSplitView>
          ) : (
            <div className="relative overflow-x-auto">
              <table className="w-full min-w-[850px] text-sm">
                <thead className="border-b border-border text-left text-xs text-muted-foreground">
                  <tr>
                    <th scope="col" className="w-10 py-2.5 pl-4 pr-1 [&>button]:block">
                      <Checkbox
                        checked={allSelected}
                        onCheckedChange={(checked) => setSelectedContactIds(checked ? [...selectableIds] : [])}
                        aria-label="Select up to 50 editable contacts on this page"
                      />
                    </th>
                    <CrmSortHeader field="full_name" sort={sort} onSort={onSort} className="px-3 py-2.5">Contact</CrmSortHeader>
                    {visibleColumns.includes("customer_id") && <CrmSortHeader field="account_name" sort={sort} onSort={onSort} className="px-3 py-2.5">Company</CrmSortHeader>}
                    {visibleColumns.includes("contact_info") && <CrmSortHeader field="email" sort={sort} onSort={onSort} className="px-3 py-2.5">Email and phone</CrmSortHeader>}
                    <th scope="col" className="whitespace-nowrap px-3 py-2.5 font-medium">Next step</th>
                    {visibleColumns.includes("last_activity_at") && <th scope="col" className="whitespace-nowrap px-3 py-2.5 font-medium">Last activity</th>}
                    {visibleColumns.includes("assigned_user_id") && <th scope="col" className="whitespace-nowrap px-3 py-2.5 font-medium">Looked after by</th>}
                    {visibleColumns.includes("is_active") && <CrmSortHeader field="is_active" sort={sort} onSort={onSort} className="px-3 py-2.5">Status</CrmSortHeader>}
                    {visibleColumns.includes("created_at") && <CrmSortHeader field="created_at" sort={sort} onSort={onSort} className="px-3 py-2.5">Added</CrmSortHeader>}
                    {customColumns.visible.map((field) => <CrmSortHeader key={field.id} field={customColumnKey(field.field_key)} sort={sort} onSort={onSort} className="px-3 py-2.5">{field.label}</CrmSortHeader>)}
                    <th scope="col" className="px-3 py-2.5 font-medium"><span className="sr-only">Actions</span></th>
                  </tr>
                </thead>
                <tbody>
                  {contacts.map((contact) => (
                    <tr key={contact.id} onClick={(event) => { if (isRowClick(event)) setPreviewRow(contact); }} data-state={previewId === contact.id ? "selected" : undefined} className="cursor-pointer border-b border-border last:border-0 hover:bg-muted/40 data-[state=selected]:bg-primary/5">
                      <td className="w-10 py-2.5 pl-4 pr-1 [&>button]:block">
                        <Checkbox
                          checked={selectedContactIds.includes(contact.id)}
                          disabled={!canManage || (!canAssign && contact.assigned_user_id !== user?.id) || (selectedContactIds.length >= 50 && !selectedContactIds.includes(contact.id))}
                          onCheckedChange={(checked) =>
                            setSelectedContactIds((cur) => checked ? [...cur, contact.id] : cur.filter((id) => id !== contact.id))
                          }
                          aria-label={`Select ${contact.full_name}`}
                        />
                      </td>
                      <td className="max-w-64 px-3 py-2.5">
                        <div className="flex items-center gap-3">
                          <CrmAvatar name={contact.full_name} />
                          <div className="min-w-0 flex-1">
                            <CrmEditableCell edit={cellEdit("full_name", contact)}><Link to={`/app/crm/contacts/${contact.id}`} className="block truncate font-semibold hover:text-primary hover:underline">{contact.full_name}</Link></CrmEditableCell>
                            {visibleColumns.includes("job_title") && <p className="truncate text-xs text-muted-foreground">{[contact.job_title, contact.department].filter(Boolean).join(" · ") || "No job title"}</p>}
                          </div>
                        </div>
                      </td>
                      {visibleColumns.includes("customer_id") && <td className="max-w-52 px-3 py-2.5"><p className="truncate" title={contact.account_name ?? undefined}>{contact.account_name ?? "Customer"}</p>{contact.is_primary && <p className="text-xs text-muted-foreground">Main contact</p>}</td>}
                      {visibleColumns.includes("contact_info") && <td className="max-w-60 px-3 py-2.5 text-muted-foreground"><CrmEditableCell edit={cellEdit(contact.email || !contact.phone ? "email" : "phone", contact)}><p className="truncate" title={contact.email ?? undefined}>{contact.email || contact.phone || "—"}</p></CrmEditableCell>{contact.email && contact.phone && <CrmEditableCell edit={cellEdit("phone", contact)}><p className="truncate text-xs">{contact.phone}</p></CrmEditableCell>}</td>}
                      <td className="px-3 py-2.5"><CrmNextStepCell step={nextStep(contact)} /></td>
                      {visibleColumns.includes("last_activity_at") && <td className="whitespace-nowrap px-3 py-2.5 text-muted-foreground"><CrmLastActivity summary={contact} /></td>}
                      {visibleColumns.includes("assigned_user_id") && <td className="whitespace-nowrap px-3 py-2.5 text-muted-foreground"><CrmEditableCell edit={cellEdit("assigned_user_id", contact)}>{ownerName(contact.assigned_user_id)}</CrmEditableCell></td>}
                      {visibleColumns.includes("is_active") && <td className="px-3 py-2.5"><CrmEditableCell edit={cellEdit("is_active", contact)}><Badge variant={contact.is_active ? "secondary" : "outline"}>{contact.is_active ? "Active" : "Inactive"}</Badge></CrmEditableCell></td>}
                      {visibleColumns.includes("created_at") && <td className="whitespace-nowrap px-3 py-2.5 text-muted-foreground">{fullDay(contact.created_at)}</td>}
                      {customColumns.visible.map((field) => <td key={field.id} className="max-w-52 truncate px-3 py-2.5 text-muted-foreground" title={customColumns.cell(contact.id, field)}><CrmEditableCell edit={customEdit(contact, field)}>{customColumns.cell(contact.id, field)}</CrmEditableCell></td>)}
                      <td className="py-2.5 pl-3 pr-4">
                        <div className="flex justify-end">
                          <CrmRowMenu label={contact.full_name}>
                            <DropdownMenuItem onClick={() => setPreviewRow(contact)}>Preview</DropdownMenuItem>
                            <DropdownMenuItem asChild><Link to={`/app/crm/contacts/${contact.id}`}>Open full record</Link></DropdownMenuItem>
                            {canEditContact(contact) && <DropdownMenuItem onClick={() => openEdit(contact)}>Edit</DropdownMenuItem>}
                            <DropdownMenuItem asChild><Link to={`/app/crm/activities?contact=${encodeURIComponent(contact.id)}`}>Log activity</Link></DropdownMenuItem>
                            {deleteItem(contact)}
                          </CrmRowMenu>
                        </div>
                      </td>
                    </tr>
                  ))}
                </tbody>
              </table>
            </div>
          )}
          <CrmPagination page={page} pageSize={pageSize} totalCount={totalCount} onPageChange={setPage} onPageSizeChange={(size) => { setPageSize(size); setPage(1); }} />
        </>}
      </CrmListMain>
      {view !== "split" && preview}
      <CrmDeleteRecordsDialog moduleKey="contacts" ids={deleting?.ids ?? []} name={deleting?.name ?? ""} onClose={() => setDeleting(null)} onDeleted={() => { setSelectedContactIds([]); setPreviewRow(null); }} />
      <CrmMergeDialog moduleKey="contacts" ids={mergeIds} ownerName={ownerName} onClose={() => setMergeIds([])} onMerged={() => { setSelectedContactIds([]); setPreviewRow(null); }} />
      <CrmContactFormDialog open={formOpen} onOpenChange={setFormOpen} contact={editingContact} members={assignmentTargets.data ?? []} currentUserId={user?.id ?? ""} canAssign={canAssign} isPending={createContact.isPending || updateContact.isPending} onSave={saveContact} />
    </div>
  );
}
