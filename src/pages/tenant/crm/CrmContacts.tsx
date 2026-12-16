import { useMemo, useState } from "react";
import { Building2, Loader2, Mail, Phone, Plus, UserRound } from "lucide-react";
import { Link } from "react-router-dom";
import { toast } from "sonner";
import { PageHeader } from "@/components/shared/PageHeader";
import { CrmNavigation } from "@/components/crm/CrmNavigation";
import { CrmContactFormDialog } from "@/components/crm/CrmContactFormDialog";
import { CrmSavedViewsToolbar } from "@/components/crm/CrmSavedViewsToolbar";
import { Badge } from "@/components/ui/badge";
import { Button } from "@/components/ui/button";
import { Card } from "@/components/ui/card";
import { useAuth } from "@/contexts/AuthContext";
import { useCustomers } from "@/hooks/useCompanyData";
import { useCreateCrmContact, useCrmContacts, useUpdateCrmContact, type CrmContactInput } from "@/hooks/useCrm";
import type { CrmContact } from "@/integrations/supabase/appSchema";
import type { TeamMember } from "@/lib/tenantAdmin";
import { useTeam } from "@/hooks/useCompanyData";
import { createEmptyFilterConfig, type CrmFilterConfig, type CrmSortConfig } from "@/lib/crm/filterEngine";
import { CRM_MODULE_REGISTRY, getDefaultVisibleColumns } from "@/lib/crm/filterRegistry";

const emptyContacts: CrmContact[] = [];
const emptyMembers: TeamMember[] = [];

export default function CrmContacts() {
  const { user, roles } = useAuth();
  const [search, setSearch] = useState("");
  const [activeOnly, setActiveOnly] = useState(true);
  const [filters, setFilters] = useState<CrmFilterConfig>(createEmptyFilterConfig);
  const [sort, setSort] = useState<CrmSortConfig>(CRM_MODULE_REGISTRY.contacts.defaultSort);
  const [visibleColumns, setVisibleColumns] = useState<string[]>(() => getDefaultVisibleColumns("contacts"));
  const [formOpen, setFormOpen] = useState(false);
  const [editingContact, setEditingContact] = useState<CrmContact | null>(null);

  const contactsQuery = useCrmContacts({ search, filters, sort });
  const customersQuery = useCustomers();
  const teamQuery = useTeam();
  const createContact = useCreateCrmContact();
  const updateContact = useUpdateCrmContact();

  const contacts = contactsQuery.data ?? emptyContacts;
  const customers = customersQuery.data ?? [];
  const members = teamQuery.data?.members ?? emptyMembers;
  const canManage = roles.includes("company_admin") || roles.includes("staff_user");
  const canAssign = roles.includes("company_admin");
  const accountNames = useMemo(() => new Map(customers.map((customer) => [customer.id, customer.name])), [customers]);
  const memberNames = useMemo(() => new Map(members.map((member) => [member.user_id, member.display_name || member.email || "Team member"])), [members]);
  const dynamicOptions = useMemo(() => ({
    customers: customers.map((c) => ({ value: c.id, label: c.name })),
    users: members.map((m) => ({ value: m.user_id, label: m.display_name || m.email || "Team member" })),
  }), [customers, members]);
  const filtered = useMemo(() => {
    if (!activeOnly) return contacts;
    return contacts.filter((contact) => contact.is_active);
  }, [contacts, activeOnly]);

  const openCreate = () => { setEditingContact(null); setFormOpen(true); };
  const openEdit = (contact: CrmContact) => { setEditingContact(contact); setFormOpen(true); };
  const saveContact = async (input: CrmContactInput, contactId?: string) => {
    try {
      if (contactId) {
        const { customer_id, ...updates } = input;
        void customer_id;
        await updateContact.mutateAsync({ ...updates, id: contactId });
      }
      else await createContact.mutateAsync(input);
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
        {(contactsQuery.isError || customersQuery.isError) && <p role="alert" className="rounded-md border border-destructive/30 bg-destructive/5 p-3 text-sm text-destructive">Contacts could not be loaded. Check your company access and CRM database connection.</p>}
        <Card className="space-y-3 p-3">
          <CrmSavedViewsToolbar
            moduleKey="contacts"
            search={search}
            onSearchChange={setSearch}
            searchPlaceholder="Search name, title, department, email or phone"
            filters={filters}
            onFiltersChange={setFilters}
            sort={sort}
            onSortChange={setSort}
            visibleColumns={visibleColumns}
            onVisibleColumnsChange={setVisibleColumns}
            dynamicOptions={dynamicOptions}
          />
          <div className="flex justify-end">
            <Button type="button" size="sm" variant={activeOnly ? "secondary" : "outline"} onClick={() => setActiveOnly((value) => !value)}>
              {activeOnly ? "Active contacts" : "All contacts"}
            </Button>
          </div>
        </Card>
        <Card className="overflow-hidden">
          {contactsQuery.isLoading || customersQuery.isLoading ? (
            <div className="flex items-center justify-center gap-2 p-16 text-sm text-muted-foreground"><Loader2 className="h-4 w-4 animate-spin" />Loading contacts</div>
          ) : filtered.length === 0 ? (
            <div className="flex flex-col items-center gap-3 p-12 text-center">
              <span className="flex size-12 items-center justify-center rounded-full bg-muted text-muted-foreground"><UserRound className="h-5 w-5" /></span>
              <div><h2 className="font-medium">{contacts.length ? "No contacts match this search" : "No contacts yet"}</h2><p className="mt-1 max-w-md text-sm text-muted-foreground">Add people to your customer accounts, or convert a qualified lead to create its account and contact together.</p></div>
              {canManage && customers.length > 0 && <Button size="sm" onClick={openCreate}><Plus data-icon="inline-start" />Add your first contact</Button>}
              {customers.length === 0 && <p className="text-xs text-muted-foreground">Create a customer account before adding a contact.</p>}
            </div>
          ) : (
            <div className="overflow-x-auto">
              <table className="w-full min-w-[850px] text-sm">
                <thead className="border-b border-border bg-muted/30 text-left text-xs uppercase tracking-wide text-muted-foreground">
                  <tr>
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
                  {filtered.map((contact) => (
                    <tr key={contact.id} className="border-b border-border last:border-0 hover:bg-muted/20">
                      <td className="px-5 py-3">
                        <Link to={`/app/crm/contacts/${contact.id}`} className="font-medium text-primary hover:underline">{contact.full_name}</Link>
                        {visibleColumns.includes("job_title") && (
                          <p className="mt-1 text-xs text-muted-foreground">{[contact.job_title, contact.department].filter(Boolean).join(" · ") || "No title added"}</p>
                        )}
                        {contact.is_primary && <Badge className="mt-1" variant="outline">Primary contact</Badge>}
                      </td>
                      {visibleColumns.includes("customer_id") && <td className="px-5 py-3"><span className="inline-flex items-center gap-1.5"><Building2 className="h-3.5 w-3.5 text-muted-foreground" />{accountNames.get(contact.customer_id) ?? "Customer account"}</span></td>}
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
        </Card>
      </main>
      <CrmContactFormDialog open={formOpen} onOpenChange={setFormOpen} contact={editingContact} customers={customers} members={members} currentUserId={user?.id ?? ""} canAssign={canAssign} isPending={createContact.isPending || updateContact.isPending} onSave={saveContact} />
    </div>
  );
}
