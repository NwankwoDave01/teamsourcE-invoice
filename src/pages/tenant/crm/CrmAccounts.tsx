import { useMemo, useState, useEffect } from "react";
import { Link, useSearchParams } from "react-router-dom";
import { Building2, ListFilter, Loader2, Plus } from "lucide-react";
import { toast } from "sonner";
import { PageHeader } from "@/components/shared/PageHeader";
import { CrmNavigation } from "@/components/crm/CrmNavigation";
import { CrmListEmpty, CrmRowMenu } from "@/components/crm/CrmListParts";
import { isRowClick } from "@/lib/crm/rowClick";
import { CrmPagination } from "@/components/crm/CrmPagination";
import { AccountPreview } from "@/components/crm/CrmRecordPreviews";
import { CrmViewTabs } from "@/components/crm/CrmViewTabs";
import { LoadError } from "@/components/shared/LoadError";
import { Badge } from "@/components/ui/badge";
import { Button } from "@/components/ui/button";
import { Card } from "@/components/ui/card";
import { Dialog, DialogContent, DialogDescription, DialogFooter, DialogHeader, DialogTitle } from "@/components/ui/dialog";
import { DropdownMenuItem } from "@/components/ui/dropdown-menu";
import { Input } from "@/components/ui/input";
import { Label } from "@/components/ui/label";
import { Select, SelectContent, SelectItem, SelectTrigger, SelectValue } from "@/components/ui/select";
import { useCustomers, useCreateCustomer, useTeam } from "@/hooks/useCompanyData";
import { useCrmAccountProfiles, useUpsertCrmAccountProfile } from "@/hooks/useCrmEnterprise";
import type { CrmAccountProfile } from "@/integrations/supabase/appSchema";

const CLASSIFICATION_COLORS: Record<string, string> = {
  Enterprise: "bg-primary/15 text-primary",
  "Mid-Market": "bg-indigo-500/15 text-indigo-700",
  SMB: "bg-sky-500/15 text-sky-700",
  Partner: "bg-amber-500/15 text-amber-700",
  Government: "bg-emerald-500/15 text-emerald-700",
  Standard: "bg-muted text-muted-foreground",
};

export default function CrmAccounts() {
  const [searchParams, setSearchParams] = useSearchParams();
  const customersQuery = useCustomers();
  const profilesQuery = useCrmAccountProfiles();
  const teamQuery = useTeam();
  const createCustomer = useCreateCustomer();
  const upsertProfile = useUpsertCrmAccountProfile();

  const [search, setSearch] = useState("");
  const [classificationFilter, setClassificationFilter] = useState("all");
  const [statusFilter, setStatusFilter] = useState("all");
  const [page, setPage] = useState(1);
  const [pageSize, setPageSize] = useState(25);
  const [createOpen, setCreateOpen] = useState(false);
  const [previewId, setPreviewId] = useState<string | null>(null);

  const [draft, setDraft] = useState({
    name: "",
    email: "",
    phone: "",
    city: "",
    state: "",
    tin: "",
    industry: "",
    website: "",
    classification: "Standard" as CrmAccountProfile["classification"],
  });

  useEffect(() => {
    if (searchParams.get("create") === "1") {
      setCreateOpen(true);
      const next = new URLSearchParams(searchParams);
      next.delete("create");
      setSearchParams(next, { replace: true });
    }
  }, [searchParams, setSearchParams]);

  const customers = customersQuery.data ?? [];
  const profileByCustomer = useMemo(() => {
    const map = new Map<string, CrmAccountProfile>();
    for (const p of profilesQuery.data?.rows ?? []) map.set(p.customer_id, p);
    return map;
  }, [profilesQuery.data]);
  const memberNames = useMemo(
    () => new Map((teamQuery.data?.members ?? []).map((m) => [m.user_id, m.display_name || m.email || "Member"])),
    [teamQuery.data],
  );

  const filtered = useMemo(() => {
    const q = search.trim().toLowerCase();
    return customers.filter((c) => {
      const p = profileByCustomer.get(c.id);
      if (statusFilter !== "all" && c.status !== statusFilter) return false;
      if (classificationFilter !== "all" && (p?.classification ?? "Standard") !== classificationFilter) return false;
      if (!q) return true;
      return (
        c.name.toLowerCase().includes(q)
        || (c.email?.toLowerCase().includes(q) ?? false)
        || (c.city?.toLowerCase().includes(q) ?? false)
        || (c.tin?.toLowerCase().includes(q) ?? false)
        || (p?.industry?.toLowerCase().includes(q) ?? false)
      );
    });
  }, [customers, profileByCustomer, search, classificationFilter, statusFilter]);

  const pagedRows = filtered.slice((page - 1) * pageSize, page * pageSize);

  const clearFilters = () => { setSearch(""); setClassificationFilter("all"); setStatusFilter("all"); setPage(1); };
  const ownerName = (id: string | null | undefined) => id ? memberNames.get(id) ?? "Assigned" : "Unassigned";
  const previewAccount = customers.find((account) => account.id === previewId);
  const previewProfile = previewId ? profileByCustomer.get(previewId) : undefined;

  const handleCreate = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!draft.name.trim()) return;
    try {
      const created = await createCustomer.mutateAsync({
        name: draft.name.trim(),
        email: draft.email.trim() || null,
        phone: draft.phone.trim() || null,
        city: draft.city.trim() || null,
        state: draft.state.trim() || null,
        tin: draft.tin.trim() || null,
        status: "Active",
        country_code: "NG",
      } as Parameters<typeof createCustomer.mutateAsync>[0]);
      if (created?.id && !profilesQuery.data?.migrationPending && (draft.industry || draft.website || draft.classification !== "Standard")) {
        await upsertProfile.mutateAsync({
          customer_id: created.id,
          industry: draft.industry.trim() || null,
          website: draft.website.trim() || null,
          classification: draft.classification,
        }).catch(() => undefined);
      }
      toast.success(`Account "${draft.name.trim()}" created`);
      setCreateOpen(false);
      setDraft({ name: "", email: "", phone: "", city: "", state: "", tin: "", industry: "", website: "", classification: "Standard" });
    } catch (err) {
      toast.error("Could not create account", { description: err instanceof Error ? err.message : "Check permissions and try again." });
    }
  };

  const createAction = (
    <Button size="sm" onClick={() => setCreateOpen(true)}>
      <Plus className="mr-1.5 h-4 w-4" /> Create account
    </Button>
  );

  return (
    <div>
      <PageHeader
        title="Accounts"
        description="The companies you sell to, shared with your Customers list."
        actionsInToolbar
        actions={createAction}
      />
      <CrmNavigation />
      <main className="flex flex-col gap-3 p-6">
        {profilesQuery.data?.migrationPending && (
          <div className="rounded-md border border-amber-500/30 bg-amber-500/5 px-4 py-2.5 text-xs text-muted-foreground">
            Industry, classification and owner aren’t available yet. Ask your administrator.
          </div>
        )}

        <CrmViewTabs
          label="Account views"
          action={createAction}
          activeId={statusFilter}
          onSelect={(status) => { setStatusFilter(status); setPage(1); }}
          views={["all", "Active", "Invited", "Disabled"].map((status) => ({
            id: status,
            name: status === "all" ? "All Records" : status,
            count: customersQuery.data ? customers.filter((account) => status === "all" || account.status === status).length : undefined,
          }))}
        />
        <div className="flex flex-wrap items-center gap-2">
          <div className="relative min-w-[200px] flex-1 md:max-w-xs">
            <ListFilter aria-hidden="true" className="pointer-events-none absolute left-3 top-1/2 h-4 w-4 -translate-y-1/2 text-muted-foreground" />
            <Input
              placeholder="Filter accounts…"
              aria-label="Filter accounts"
              value={search}
              onChange={(e) => { setSearch(e.target.value); setPage(1); }}
              className="h-9 pl-9"
            />
          </div>
          <Select value={classificationFilter} onValueChange={(v) => { setClassificationFilter(v); setPage(1); }}>
            <SelectTrigger className="h-9 w-[170px]" aria-label="Account classification"><SelectValue /></SelectTrigger>
            <SelectContent>
              <SelectItem value="all">All classifications</SelectItem>
              {["Enterprise", "Mid-Market", "SMB", "Partner", "Government", "Standard"].map((name) => <SelectItem key={name} value={name}>{name}</SelectItem>)}
            </SelectContent>
          </Select>
          {(search.trim() || classificationFilter !== "all") && <Button type="button" variant="ghost" size="sm" className="h-9 px-2" onClick={clearFilters}>Clear</Button>}
        </div>

        <Card className="overflow-hidden">
          {customersQuery.isLoading ? (
            <div className="flex items-center justify-center gap-2 p-16 text-sm text-muted-foreground">
              <Loader2 className="h-4 w-4 animate-spin" /> Loading accounts…
            </div>
          ) : customersQuery.isError && !customersQuery.data ? (
            <LoadError subject="accounts" onRetry={() => void customersQuery.refetch()} retrying={customersQuery.isFetching} />
          ) : filtered.length === 0 ? (
            <CrmListEmpty
              icon={Building2}
              noun="accounts"
              filtered={customers.length > 0}
              description="Add a company, or convert a qualified lead to create its account."
              onClear={clearFilters}
              action={<Button size="sm" onClick={() => setCreateOpen(true)}><Plus className="mr-1.5 h-4 w-4" />Add your first account</Button>}
            />
          ) : (
            <>
              <div className="relative overflow-x-auto">
                <table className="w-full min-w-[820px] text-sm">
                  <thead className="border-b border-border bg-muted/30 text-left text-xs uppercase tracking-wide text-muted-foreground">
                    <tr>
                      <th className="px-4 py-2 font-medium">Account</th>
                      <th className="px-4 py-2 font-medium">Contact</th>
                      <th className="px-4 py-2 font-medium">Location</th>
                      <th className="px-4 py-2 font-medium">Classification</th>
                      <th className="px-4 py-2 font-medium">Owner</th>
                      <th className="px-4 py-2 font-medium">Status</th>
                      <th className="px-4 py-2 font-medium"><span className="sr-only">Actions</span></th>
                    </tr>
                  </thead>
                  <tbody>
                    {pagedRows.map((acc) => {
                      const prof = profileByCustomer.get(acc.id);
                      const classification = prof?.classification ?? "Standard";
                      return (
                        <tr key={acc.id} onClick={(event) => { if (isRowClick(event)) setPreviewId(acc.id); }} data-state={previewId === acc.id ? "selected" : undefined} className="cursor-pointer border-b border-border last:border-0 hover:bg-muted/30 data-[state=selected]:bg-primary/5">
                          <td className="max-w-72 px-4 py-2">
                            <Link to={`/app/crm/accounts/${acc.id}`} className="block truncate font-medium text-primary hover:underline">
                              {acc.name}
                            </Link>
                            {acc.tin && <p className="mt-0.5 font-mono text-[11px] text-muted-foreground">TIN: {acc.tin}</p>}
                          </td>
                          <td className="max-w-60 px-4 py-2 text-xs text-muted-foreground">
                            <p className="truncate" title={acc.email ?? undefined}>{acc.email || acc.phone || "—"}</p>
                            {acc.email && acc.phone && <p className="mt-0.5 truncate">{acc.phone}</p>}
                          </td>
                          <td className="px-4 py-2 text-xs text-muted-foreground">
                            {[acc.city, acc.state].filter(Boolean).join(", ") || "—"}
                          </td>
                          <td className="px-4 py-2">
                            <div className="flex flex-wrap items-center gap-1.5">
                              <Badge variant="secondary" className={CLASSIFICATION_COLORS[classification]}>{classification}</Badge>
                              {prof?.industry && <span className="text-xs text-muted-foreground">{prof.industry}</span>}
                            </div>
                          </td>
                          <td className="px-4 py-2 text-xs text-muted-foreground">
                            {ownerName(prof?.account_owner_id)}
                          </td>
                          <td className="px-4 py-2">
                            <Badge variant={acc.status === "Active" ? "secondary" : "outline"}>{acc.status}</Badge>
                          </td>
                          <td className="px-4 py-2">
                            <div className="flex justify-end">
                              <CrmRowMenu label={acc.name}>
                                <DropdownMenuItem onClick={() => setPreviewId(acc.id)}>Preview</DropdownMenuItem>
                                <DropdownMenuItem asChild><Link to={`/app/crm/accounts/${acc.id}`}>Open full record</Link></DropdownMenuItem>
                              </CrmRowMenu>
                            </div>
                          </td>
                        </tr>
                      );
                    })}
                  </tbody>
                </table>
              </div>
              <CrmPagination
                page={page}
                pageSize={pageSize}
                totalCount={filtered.length}
                onPageChange={setPage}
                onPageSizeChange={(s) => { setPageSize(s); setPage(1); }}
              />
            </>
          )}
        </Card>
      </main>

      {previewAccount && (
        <AccountPreview
          key={previewAccount.id}
          account={previewAccount}
          classification={previewProfile?.classification ?? "Standard"}
          industry={previewProfile?.industry}
          ownerName={ownerName(previewProfile?.account_owner_id)}
          onClose={() => setPreviewId(null)}
        />
      )}

      <Dialog open={createOpen} onOpenChange={setCreateOpen}>
        <DialogContent className="sm:max-w-lg">
          <DialogHeader>
            <DialogTitle>New Account</DialogTitle>
            <DialogDescription>Adds a company to your Customers list. CRM details are optional.</DialogDescription>
          </DialogHeader>
          <form onSubmit={(e) => void handleCreate(e)} className="grid gap-3 sm:grid-cols-2">
            <div className="space-y-1.5 sm:col-span-2">
              <Label htmlFor="acc-name">Company name *</Label>
              <Input id="acc-name" required value={draft.name} onChange={(e) => setDraft((d) => ({ ...d, name: e.target.value }))} />
            </div>
            <div className="space-y-1.5">
              <Label htmlFor="acc-email">Email</Label>
              <Input id="acc-email" type="email" value={draft.email} onChange={(e) => setDraft((d) => ({ ...d, email: e.target.value }))} />
            </div>
            <div className="space-y-1.5">
              <Label htmlFor="acc-phone">Phone</Label>
              <Input id="acc-phone" value={draft.phone} onChange={(e) => setDraft((d) => ({ ...d, phone: e.target.value }))} />
            </div>
            <div className="space-y-1.5">
              <Label htmlFor="acc-city">City</Label>
              <Input id="acc-city" value={draft.city} onChange={(e) => setDraft((d) => ({ ...d, city: e.target.value }))} />
            </div>
            <div className="space-y-1.5">
              <Label htmlFor="acc-tin">TIN</Label>
              <Input id="acc-tin" value={draft.tin} onChange={(e) => setDraft((d) => ({ ...d, tin: e.target.value }))} />
            </div>
            <div className="space-y-1.5">
              <Label htmlFor="acc-industry">Industry</Label>
              <Input id="acc-industry" placeholder="e.g. Logistics, Energy" value={draft.industry} onChange={(e) => setDraft((d) => ({ ...d, industry: e.target.value }))} />
            </div>
            <div className="space-y-1.5">
              <Label>Classification</Label>
              <Select value={draft.classification} onValueChange={(v) => setDraft((d) => ({ ...d, classification: v as CrmAccountProfile["classification"] }))}>
                <SelectTrigger><SelectValue /></SelectTrigger>
                <SelectContent>
                  <SelectItem value="Standard">Standard</SelectItem>
                  <SelectItem value="SMB">SMB</SelectItem>
                  <SelectItem value="Mid-Market">Mid-Market</SelectItem>
                  <SelectItem value="Enterprise">Enterprise</SelectItem>
                  <SelectItem value="Partner">Partner</SelectItem>
                  <SelectItem value="Government">Government</SelectItem>
                </SelectContent>
              </Select>
            </div>
            <DialogFooter className="pt-2 sm:col-span-2">
              <Button type="button" variant="outline" onClick={() => setCreateOpen(false)}>Cancel</Button>
              <Button type="submit" disabled={createCustomer.isPending}>
                {createCustomer.isPending && <Loader2 className="mr-2 h-4 w-4 animate-spin" />} Create Account
              </Button>
            </DialogFooter>
          </form>
        </DialogContent>
      </Dialog>
    </div>
  );
}
