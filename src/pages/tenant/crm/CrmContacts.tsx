import { useEffect, useMemo, useState } from "react";
import { Building2, Loader2, Mail, Phone, Plus, UserRound } from "lucide-react";
import { Link, useSearchParams } from "react-router-dom";
import { toast } from "sonner";
import { PageHeader } from "@/components/shared/PageHeader";
import { CrmNavigation } from "@/components/crm/CrmNavigation";
import { CrmContactFormDialog } from "@/components/crm/CrmContactFormDialog";
import { CrmPagination } from "@/components/crm/CrmPagination";
import { CrmSavedViewsToolbar } from "@/components/crm/CrmSavedViewsToolbar";
import { CrmFilterSidebar } from "@/components/crm/CrmFilterSidebar";
import { Badge } from "@/components/ui/badge";
import { Button } from "@/components/ui/button";
import { Card } from "@/components/ui/card";
import { Checkbox } from "@/components/ui/checkbox";
import { Select, SelectContent, SelectItem, SelectTrigger, SelectValue } from "@/components/ui/select";
import { useAuth } from "@/contexts/AuthContext";
import { useCrmAccess } from "@/hooks/useCrmAccess";
import { useCrmAssignmentTargets } from "@/hooks/useCrmAssignmentTargets";
import { useBulkUpdateCrmContacts } from "@/hooks/useCrmBulkActions";
import { useTeam } from "@/hooks/useCompanyData";
import { useCreateCrmContact, useUpdateCrmContact, type CrmContactInput } from "@/hooks/useCrm";
import { useCrmContactsPage } from "@/hooks/useCrmPagedLists";
import type { CrmContact, CrmContactSearchRow } from "@/integrations/supabase/appSchema";
import type { TeamMember } from "@/lib/tenantAdmin";
import { createEmptyFilterConfig, type CrmFilterConfig, type CrmFilterGroup, type CrmSortConfig } from "@/lib/crm/filterEngine";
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
  const totalCount = contactsQuery.data?.totalCount ?? 0;
  const pageCount = contactsQuery.data?.pageCount ?? 1;
  const members = teamQuery.data?.members ?? emptyMembers;
  const crmProfiles = crmAccess.data?.profiles ?? [];
  const canManage = roles.includes("company_admin") || roles.includes("staff_user") || crmProfiles.some((profile) => ["crm_admin", "sales_manager", "sales_rep", "sales_support"].includes(profile));
  const canAssign = (assignmentTargets.data?.length ?? 0) > 0;
  const memberNames = useMemo(() => new Map(members.map((member) => [member.user_id, member.display_name || member.email || "Team member"])), [members]);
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
      } else await createContact.mutateAsync(input);
      toast.success(contactId ? "Contact updated" : "Contact created");
    } catch (error) {
      throw new Error(error instanceof Error ? error.message : "Contact could not be saved.");
    }
  };

  return (
    <div>
      <PageHeader title="Contacts" description="Manage the people connected to your customer accounts." actions={canManage ? <Button size="sm" onClick={openCreate}><Plus data-icon="inline-start" />Add contact</Button> : undefined} />
      <CrmNavigation />
      <main className="flex flex-col gap-4 p-6">
        {contactsQuery.isError && <p role="alert" className="rounded-md border border-destructive/30 bg-destructive/5 p-3 text-sm text-destructive">Contacts could not be loaded. Check your company access and CRM database connection.</p>}
        <Card className="space-y-3 p-3">
          <CrmSavedViewsToolbar
            moduleKey="contacts"
            showAdvancedFilterButton={false}
            search={search}
            onSearchChange={(value) => { setSearch(value); setPage(1); }}
            searchPlaceholder="Search contact, account, title, department, email or phone"
            filters={filters}
            onFiltersChange={(value) => { setFilters(value); setPage(1); }}
            sort={sort}
            onSortChange={(value) => { setSort(value); setPage(1); }}
            visibleColumns={visibleColumns}
            onVisibleColumnsChange={setVisibleColumns}
            dynamicOptions={dynamicOptions}
          />
          <div className="flex justify-end">
            <Button type="button" size="sm" variant={activeOnly ? "secondary" : "outline"} onClick={() => { setActiveOnly((value) => !value); setPage(1); }}>
              {activeOnly ? "Active contacts" : "All contacts"}
            </Button>
          </div>
        </Card>
        <div className="grid min-w-0 gap-4 lg:grid-cols-[292px_minmax(0,1fr)] lg:items-start">
          <CrmFilterSidebar
            moduleKey="contacts"
            value={filters}
            onApply={(next) => { setFilters(next); setPage(1); }}
            dynamicOptions={dynamicOptions}
          />
          <div className="min-w-0 space-y-4">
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
          ) : contacts.length === 0 ? (
            <div className="flex flex-col items-center gap-3 p-12 text-center">
              <span className="flex size-12 items-center justify-center rounded-full bg-muted text-muted-foreground"><UserRound className="h-5 w-5" /></span>
              <div><h2 className="font-medium">{totalCount ? "No contacts match this search" : "No contacts yet"}</h2><p className="mt-1 max-w-md text-sm text-muted-foreground">Add people to your customer accounts, or convert a qualified lead to create its account and contact together.</p></div>
              {canManage && <Button size="sm" onClick={openCreate}><Plus data-icon="inline-start" />Add your first contact</Button>}
              {canManage && <Link to="/app/customers" className="text-xs text-primary hover:underline">Open customer accounts</Link>}
            </div>
          ) : (
            <div className="overflow-x-auto">
              <table className="w-full min-w-[850px] text-sm">
                <thead className="border-b border-border bg-muted/30 text-left text-xs uppercase tracking-wide text-muted-foreground">
                  <tr>
                    <th className="w-10 px-3 py-3">
                      <Checkbox
                        checked={allSelected}
                        onCheckedChange={(checked) => setSelectedContactIds(checked ? [...selectableIds] : [])}
                        aria-label="Select up to 50 editable contacts on this page"
                      />
                    </th>
                    <th className="px-5 py-3 font-medium">Contact</th>
                    {visibleColumns.includes("customer_id") && <th className="px-5 py-3 font-medium">Account</th>}
                    {visibleColumns.includes("contact_info") && <th className="px-5 py-3 font-medium">Email / phone</th>}
                    {visibleColumns.includes("assigned_user_id") && <th className="px-5 py-3 font-medium">Owner</th>}
                    {visibleColumns.includes("is_active") && <th className="px-5 py-3 font-medium">Status</th>}
                    {visibleColumns.includes("created_at") && <th className="px-5 py-3 font-medium">Created</th>}
                    <th className="px-5 py-3 text-right font-medium">Actions</th>
                  </tr>
                </thead>
                <tbody>
                  {contacts.map((contact) => (
                    <tr key={contact.id} className="border-b border-border last:border-0 hover:bg-muted/20">
                      <td className="w-10 px-3 py-3">
                        <Checkbox
                          checked={selectedContactIds.includes(contact.id)}
                          disabled={!canManage || (!canAssign && contact.assigned_user_id !== user?.id) || (selectedContactIds.length >= 50 && !selectedContactIds.includes(contact.id))}
                          onCheckedChange={(checked) =>
                            setSelectedContactIds((cur) => checked ? [...cur, contact.id] : cur.filter((id) => id !== contact.id))
                          }
                          aria-label={`Select ${contact.full_name}`}
                        />
                      </td>
                      <td className="px-5 py-3">
                        <Link to={`/app/crm/contacts/${contact.id}`} className="font-medium text-primary hover:underline">{contact.full_name}</Link>
                        {visibleColumns.includes("job_title") && <p className="mt-1 text-xs text-muted-foreground">{[contact.job_title, contact.department].filter(Boolean).join(" · ") || "No title added"}</p>}
                        {contact.is_primary && <Badge className="mt-1" variant="outline">Primary contact</Badge>}
                      </td>
                      {visibleColumns.includes("customer_id") && <td className="px-5 py-3"><span className="inline-flex items-center gap-1.5"><Building2 className="h-3.5 w-3.5 text-muted-foreground" />{contact.account_name ?? "Customer account"}</span></td>}
                      {visibleColumns.includes("contact_info") && <td className="px-5 py-3 text-muted-foreground"><div className="flex flex-col gap-1">{contact.email && <span className="inline-flex items-center gap-1.5"><Mail className="h-3.5 w-3.5" />{contact.email}</span>}{contact.phone && <span className="inline-flex items-center gap-1.5"><Phone className="h-3.5 w-3.5" />{contact.phone}</span>}{!contact.email && !contact.phone && "—"}</div></td>}
                      {visibleColumns.includes("assigned_user_id") && <td className="px-5 py-3 text-muted-foreground">{contact.assigned_user_id === user?.id ? "Me" : contact.assigned_user_id ? memberNames.get(contact.assigned_user_id) ?? "Team member" : "Unassigned"}</td>}
                      {visibleColumns.includes("is_active") && <td className="px-5 py-3"><Badge variant={contact.is_active ? "secondary" : "outline"}>{contact.is_active ? "Active" : "Inactive"}</Badge></td>}
                      {visibleColumns.includes("created_at") && <td className="px-5 py-3 text-muted-foreground">{contact.created_at.slice(0, 10)}</td>}
                      <td className="px-5 py-3"><div className="flex justify-end gap-2"><Button asChild size="sm" variant="ghost"><Link to={`/app/crm/contacts/${contact.id}`}>View</Link></Button>{canManage && (canAssign || contact.assigned_user_id === user?.id) && <Button size="sm" variant="outline" onClick={() => openEdit(contact)}>Edit</Button>}</div></td>
                    </tr>
                  ))}
                </tbody>
              </table>
            </div>
          )}
          <CrmPagination page={page} pageSize={pageSize} totalCount={totalCount} onPageChange={setPage} onPageSizeChange={(size) => { setPageSize(size); setPage(1); }} />
        </Card>
          </div>
        </div>
      </main>
      <CrmContactFormDialog open={formOpen} onOpenChange={setFormOpen} contact={editingContact} members={assignmentTargets.data ?? []} currentUserId={user?.id ?? ""} canAssign={canAssign} isPending={createContact.isPending || updateContact.isPending} onSave={saveContact} />
    </div>
  );
}
