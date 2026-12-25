import { useEffect, useMemo, useState } from "react";
import { Loader2, Plus, UserRound } from "lucide-react";
import { Link, useSearchParams } from "react-router-dom";
import { toast } from "sonner";
import { PageHeader } from "@/components/shared/PageHeader";
import { CrmListMain } from "@/components/crm/CrmListMain";
import { CrmNavigation } from "@/components/crm/CrmNavigation";
import { CrmContactFormDialog } from "@/components/crm/CrmContactFormDialog";
import { CrmPagination } from "@/components/crm/CrmPagination";
import { CrmSavedViewsToolbar } from "@/components/crm/CrmSavedViewsToolbar";
import { CrmActivityMarker } from "@/components/crm/CrmActivityMarker";
import { CrmListEmpty, CrmRowMenu } from "@/components/crm/CrmListParts";
import { isRowClick } from "@/lib/crm/rowClick";
import { ContactPreview } from "@/components/crm/CrmRecordPreviews";
import { LoadError, RefreshFailedNotice } from "@/components/shared/LoadError";
import { Badge } from "@/components/ui/badge";
import { Button } from "@/components/ui/button";
import { Card } from "@/components/ui/card";
import { Checkbox } from "@/components/ui/checkbox";
import { DropdownMenuItem } from "@/components/ui/dropdown-menu";
import { Select, SelectContent, SelectItem, SelectTrigger, SelectValue } from "@/components/ui/select";
import { useAuth } from "@/contexts/AuthContext";
import { useCanCompleteCrmActivity } from "@/hooks/useCanCompleteCrmActivity";
import { useCrmAccess } from "@/hooks/useCrmAccess";
import { useCrmAssignmentTargets } from "@/hooks/useCrmAssignmentTargets";
import { useBulkUpdateCrmContacts } from "@/hooks/useCrmBulkActions";
import { useTeam } from "@/hooks/useCompanyData";
import { useCreateCrmContact, useUpdateCrmContact, type CrmContactInput } from "@/hooks/useCrm";
import { useCrmCustomColumns } from "@/hooks/useCrmCustomFields";
import { useCrmContactsPage } from "@/hooks/useCrmPagedLists";
import type { CrmContact, CrmContactSearchRow } from "@/integrations/supabase/appSchema";
import type { TeamMember } from "@/lib/tenantAdmin";
import { countFilterConditions, createEmptyFilterConfig, type CrmFilterConfig, type CrmFilterGroup, type CrmSortConfig } from "@/lib/crm/filterEngine";
import { CRM_MODULE_REGISTRY, getDefaultVisibleColumns } from "@/lib/crm/filterRegistry";

const emptyContacts: CrmContactSearchRow[] = [];
const emptyMembers: TeamMember[] = [];

function containsFilterField(group: CrmFilterGroup, fieldKey: string): boolean {
  return group.conditions.some((condition) => condition.field === fieldKey)
    || (group.groups ?? []).some((child) => containsFilterField(child, fieldKey));
}

export default function CrmContacts() {
  const { user, roles } = useAuth();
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
  const [previewId, setPreviewId] = useState<string | null>(null);
  const [editingContact, setEditingContact] = useState<CrmContact | null>(null);
  const [selectedContactIds, setSelectedContactIds] = useState<string[]>([]);
  const [bulkStatus, setBulkStatus] = useState<"__none__" | "active" | "inactive">("__none__");
  const [bulkOwner, setBulkOwner] = useState<string>("__unchanged__");

  useEffect(() => {
    if (searchParams.get("create") === "1") {
      setEditingContact(null);
      setFormOpen(true);
      const next = new URLSearchParams(searchParams);
      next.delete("create");
      setSearchParams(next, { replace: true });
    }
  }, [searchParams, setSearchParams]);

  const contactsQuery = useCrmContactsPage({ search, filters, sort, page, pageSize, activeOnly: activeOnly && !containsFilterField(filters, "is_active") });
  const teamQuery = useTeam();
  const assignmentTargets = useCrmAssignmentTargets("crm.contacts.assign");
  const createContact = useCreateCrmContact();
  const updateContact = useUpdateCrmContact();
  const bulkUpdateContacts = useBulkUpdateCrmContacts();

  const contacts = contactsQuery.data?.rows ?? emptyContacts;
  const contactIds = useMemo(() => contacts.map((contact) => contact.id), [contacts]);
  const customColumns = useCrmCustomColumns("contacts", contactIds, visibleColumns);
  const totalCount = contactsQuery.data?.totalCount ?? 0;
  const pageCount = contactsQuery.data?.pageCount ?? 1;
  const members = teamQuery.data?.members ?? emptyMembers;
  const crmProfiles = crmAccess.data?.profiles ?? [];
  const canManage = roles.includes("company_admin") || roles.includes("staff_user") || crmProfiles.some((profile) => ["crm_admin", "sales_manager", "sales_rep", "sales_support"].includes(profile));
  const canAssign = (assignmentTargets.data?.length ?? 0) > 0;
  const memberNames = useMemo(() => new Map(members.map((member) => [member.user_id, member.display_name || member.email || "Team member"])), [members]);
  const ownerName = (id: string | null) => id === user?.id ? "Me" : id ? memberNames.get(id) ?? "Team member" : "Unassigned";
  const canEditContact = (contact: CrmContact) => canManage && (canAssign || contact.assigned_user_id === user?.id);
  const canCompleteActivity = useCanCompleteCrmActivity();
  const previewContact = contacts.find((contact) => contact.id === previewId);
  const dynamicOptions = useMemo(() => ({
    users: [
      ...members.map((member) => ({ value: member.user_id, label: member.display_name || member.email || "Team member" })),
      ...(!canAssign && user ? [{ value: user.id, label: "Me" }] : []),
    ],
  }), [members, canAssign, user]);

  useEffect(() => {
    if (!contactsQuery.isLoading && page > pageCount) setPage(pageCount);
  }, [contactsQuery.isLoading, page, pageCount]);
  useEffect(() => { setSelectedContactIds([]); }, [page, pageSize, search, filters, sort, activeOnly]);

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

  const createAction = canManage ? <Button size="sm" onClick={openCreate}><Plus data-icon="inline-start" />Add contact</Button> : undefined;

  return (
    <div>
      <PageHeader title="Contacts" description="Manage the people connected to your customer accounts." actionsInToolbar actions={createAction} />
      <CrmNavigation />
      <CrmListMain listKey="contacts" openFrom={1680}
        before={contactsQuery.isError && contactsQuery.data && <RefreshFailedNotice subject="contacts" onRetry={() => void contactsQuery.refetch()} retrying={contactsQuery.isFetching} />}
        toolbar={
        <CrmSavedViewsToolbar
          moduleKey="contacts"
          search={search}
          onSearchChange={(value) => { setSearch(value); setPage(1); }}
          searchPlaceholder="Filter contacts…"
          filters={filters}
          onFiltersChange={(value) => { setFilters(value); setPage(1); }}
          sort={sort}
          onSortChange={(value) => { setSort(value); setPage(1); }}
          visibleColumns={visibleColumns}
          onVisibleColumnsChange={setVisibleColumns}
          customColumns={customColumns.columns}
          dynamicOptions={dynamicOptions}
          action={createAction}
        >
          <Button type="button" size="sm" className="h-9" aria-pressed={activeOnly} variant={activeOnly ? "secondary" : "outline"} onClick={() => { setActiveOnly((value) => !value); setPage(1); }}>
            Active only
          </Button>
        </CrmSavedViewsToolbar>
        }
      >
        {selectedContactIds.length > 0 && (
          <Card className="flex flex-wrap items-center gap-2 p-3">
            <span className="mr-2 text-sm font-medium">{selectedContactIds.length} selected (max 50)</span>
            <Select value={bulkStatus} onValueChange={(v) => setBulkStatus(v as "__none__" | "active" | "inactive")}>
              <SelectTrigger className="h-9 w-40" aria-label="Bulk contact status"><SelectValue placeholder="Status" /></SelectTrigger>
              <SelectContent>
                <SelectItem value="__none__">Choose status…</SelectItem>
                <SelectItem value="active">Mark Active</SelectItem>
                <SelectItem value="inactive">Mark Inactive</SelectItem>
              </SelectContent>
            </Select>
            <Button size="sm" disabled={bulkStatus === "__none__" || bulkUpdateContacts.isPending} onClick={() => void runBulkContactsStatus()}>Update status</Button>
            {canAssign && (
              <>
                <Select value={bulkOwner} onValueChange={setBulkOwner}>
                  <SelectTrigger className="h-9 w-48" aria-label="Bulk contact owner"><SelectValue placeholder="Change owner" /></SelectTrigger>
                  <SelectContent>
                    <SelectItem value="__unchanged__">Choose owner…</SelectItem>
                    <SelectItem value="__unassigned__">Unassigned</SelectItem>
                    {(assignmentTargets.data ?? []).map((member) => (
                      <SelectItem key={member.user_id} value={member.user_id}>{member.display_name || "Team member"}</SelectItem>
                    ))}
                  </SelectContent>
                </Select>
                <Button size="sm" variant="outline" disabled={bulkOwner === "__unchanged__" || bulkUpdateContacts.isPending} onClick={() => void runBulkContactsOwner()}>Update owner</Button>
              </>
            )}
            <Button size="sm" variant="ghost" onClick={() => setSelectedContactIds([])}>Clear</Button>
          </Card>
        )}
        <Card className="overflow-hidden">
          {contactsQuery.isLoading ? (
            <div className="flex items-center justify-center gap-2 p-16 text-sm text-muted-foreground"><Loader2 className="h-4 w-4 animate-spin" />Loading contacts</div>
          ) : contactsQuery.isError && !contactsQuery.data ? (
            <LoadError subject="contacts" onRetry={() => void contactsQuery.refetch()} retrying={contactsQuery.isFetching} />
          ) : contacts.length === 0 ? (
            <CrmListEmpty
              icon={UserRound}
              noun={activeOnly ? "active contacts" : "contacts"}
              filtered={search.trim().length > 0 || countFilterConditions(filters) > 0}
              description="Add people to your customer accounts, or convert a qualified lead to create its account and contact together."
              onClear={() => { setSearch(""); setFilters(createEmptyFilterConfig()); setPage(1); }}
              action={canManage ? <Button size="sm" onClick={openCreate}><Plus data-icon="inline-start" />Add your first contact</Button> : undefined}
            />
          ) : (
            <div className="relative overflow-x-auto">
              <table className="w-full min-w-[850px] text-sm">
                <thead className="border-b border-border bg-muted/30 text-left text-xs uppercase tracking-wide text-muted-foreground">
                  <tr>
                    <th className="w-10 px-3 py-2 [&>button]:block">
                      <Checkbox
                        checked={allSelected}
                        onCheckedChange={(checked) => setSelectedContactIds(checked ? [...selectableIds] : [])}
                        aria-label="Select up to 50 editable contacts on this page"
                      />
                    </th>
                    <th className="px-3 py-2 font-medium">Contact</th>
                    {visibleColumns.includes("customer_id") && <th className="px-3 py-2 font-medium">Account</th>}
                    {visibleColumns.includes("contact_info") && <th className="px-3 py-2 font-medium">Email / phone</th>}
                    <th className="px-3 py-2 whitespace-nowrap font-medium">Next activity</th>
                    {visibleColumns.includes("assigned_user_id") && <th className="px-3 py-2 font-medium">Owner</th>}
                    {visibleColumns.includes("is_active") && <th className="px-3 py-2 font-medium">Status</th>}
                    {visibleColumns.includes("created_at") && <th className="px-3 py-2 font-medium">Created</th>}
                    {customColumns.visible.map((field) => <th key={field.id} className="max-w-52 truncate px-3 py-2 font-medium" title={field.label}>{field.label}</th>)}
                    <th className="px-3 py-2 font-medium"><span className="sr-only">Actions</span></th>
                  </tr>
                </thead>
                <tbody>
                  {contacts.map((contact) => (
                    <tr key={contact.id} onClick={(event) => { if (isRowClick(event)) setPreviewId(contact.id); }} data-state={previewId === contact.id ? "selected" : undefined} className="cursor-pointer border-b border-border last:border-0 hover:bg-muted/30 data-[state=selected]:bg-primary/5">
                      <td className="w-10 px-3 py-2 [&>button]:block">
                        <Checkbox
                          checked={selectedContactIds.includes(contact.id)}
                          disabled={!canManage || (!canAssign && contact.assigned_user_id !== user?.id) || (selectedContactIds.length >= 50 && !selectedContactIds.includes(contact.id))}
                          onCheckedChange={(checked) =>
                            setSelectedContactIds((cur) => checked ? [...cur, contact.id] : cur.filter((id) => id !== contact.id))
                          }
                          aria-label={`Select ${contact.full_name}`}
                        />
                      </td>
                      <td className="max-w-72 px-3 py-2">
                        <div className="flex items-center gap-2">
                          <Link to={`/app/crm/contacts/${contact.id}`} className="truncate font-medium text-primary hover:underline">{contact.full_name}</Link>
                          {contact.is_primary && <Badge className="shrink-0 px-1.5 py-0 text-[10px]" variant="outline">Primary</Badge>}
                        </div>
                        {visibleColumns.includes("job_title") && <p className="mt-0.5 truncate text-xs text-muted-foreground">{[contact.job_title, contact.department].filter(Boolean).join(" · ") || "No title added"}</p>}
                      </td>
                      {visibleColumns.includes("customer_id") && <td className="max-w-52 truncate px-3 py-2" title={contact.account_name ?? undefined}>{contact.account_name ?? "Customer account"}</td>}
                      {visibleColumns.includes("contact_info") && <td className="max-w-60 px-3 py-2 text-muted-foreground"><p className="truncate" title={contact.email ?? undefined}>{contact.email || contact.phone || "—"}</p>{contact.email && contact.phone && <p className="mt-0.5 truncate text-xs">{contact.phone}</p>}</td>}
                      <td className="px-3 py-2"><CrmActivityMarker summary={contact} /></td>
                      {visibleColumns.includes("assigned_user_id") && <td className="whitespace-nowrap px-3 py-2 text-muted-foreground">{ownerName(contact.assigned_user_id)}</td>}
                      {visibleColumns.includes("is_active") && <td className="px-3 py-2"><Badge variant={contact.is_active ? "secondary" : "outline"}>{contact.is_active ? "Active" : "Inactive"}</Badge></td>}
                      {visibleColumns.includes("created_at") && <td className="px-3 py-2 text-muted-foreground">{contact.created_at.slice(0, 10)}</td>}
                      {customColumns.visible.map((field) => <td key={field.id} className="max-w-52 truncate px-3 py-2 text-muted-foreground" title={customColumns.cell(contact.id, field)}>{customColumns.cell(contact.id, field)}</td>)}
                      <td className="px-3 py-2">
                        <div className="flex justify-end">
                          <CrmRowMenu label={contact.full_name}>
                            <DropdownMenuItem onClick={() => setPreviewId(contact.id)}>Preview</DropdownMenuItem>
                            <DropdownMenuItem asChild><Link to={`/app/crm/contacts/${contact.id}`}>Open full record</Link></DropdownMenuItem>
                            {canEditContact(contact) && <DropdownMenuItem onClick={() => openEdit(contact)}>Edit</DropdownMenuItem>}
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
        </Card>
      </CrmListMain>
      {previewContact && (
        <ContactPreview
          key={previewContact.id}
          contact={previewContact}
          ownerName={ownerName(previewContact.assigned_user_id)}
          canComplete={canCompleteActivity}
          onClose={() => setPreviewId(null)}
          actions={canEditContact(previewContact) ? <Button size="sm" variant="outline" className="h-8" onClick={() => openEdit(previewContact)}>Edit</Button> : undefined}
        />
      )}
      <CrmContactFormDialog open={formOpen} onOpenChange={setFormOpen} contact={editingContact} members={assignmentTargets.data ?? []} currentUserId={user?.id ?? ""} canAssign={canAssign} isPending={createContact.isPending || updateContact.isPending} onSave={saveContact} />
    </div>
  );
}
