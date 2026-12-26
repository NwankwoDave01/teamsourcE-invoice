import { useMemo, useState, useEffect } from "react";
import { Link, useSearchParams } from "react-router-dom";
import { Building2, ListFilter, Loader2, Plus } from "lucide-react";
import { toast } from "sonner";
import { PageHeader } from "@/components/shared/PageHeader";
import { CrmNavigation } from "@/components/crm/CrmNavigation";
import { CrmListEmpty, CrmRowMenu } from "@/components/crm/CrmListParts";
import { CrmBoardView } from "@/components/crm/views/CrmBoardView";
import { CrmChartView } from "@/components/crm/views/CrmChartView";
import { CrmSortHeader } from "@/components/crm/views/CrmSortHeader";
import { CrmSplitView } from "@/components/crm/views/CrmSplitView";
import { CrmTableView, type CrmTableColumn } from "@/components/crm/views/CrmTableView";
import { CrmViewSwitcher } from "@/components/crm/views/CrmViewSwitcher";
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
import { useCrmGrouping, useCrmListView } from "@/hooks/useCrmListView";
import type { CrmAccountProfile } from "@/integrations/supabase/appSchema";
import type { CrmSortConfig } from "@/lib/crm/filterEngine";
import { OWNER_UNASSIGNED, ownerGroups, type CrmGroup, type CrmGrouping } from "@/lib/crm/listViews";

const CLASSIFICATION_COLORS: Record<string, string> = {
  Enterprise: "bg-primary/15 text-primary",
  "Mid-Market": "bg-indigo-500/15 text-indigo-700",
  SMB: "bg-sky-500/15 text-sky-700",
  Partner: "bg-amber-500/15 text-amber-700",
  Government: "bg-emerald-500/15 text-emerald-700",
  Standard: "bg-muted text-muted-foreground",
};

const CLASSIFICATIONS: Array<CrmAccountProfile["classification"]> = ["Enterprise", "Mid-Market", "SMB", "Partner", "Government", "Standard"];
const noun = { one: "account", many: "accounts" };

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
  const [openId, setPreviewId] = useState<string | null>(null);
  const [view, setView] = useCrmListView("accounts");
  const [sort, setSort] = useState<CrmSortConfig>({ field: "name", direction: "asc" });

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

  const ownerName = (id: string | null | undefined) => id ? memberNames.get(id) ?? "Assigned" : "Unassigned";
  const classificationOf = (id: string) => profileByCustomer.get(id)?.classification ?? "Standard";

  type Account = (typeof customers)[number];
  /** What each column sorts by; an empty text sorts last either way. */
  const sortText = (account: Account): string => {
    switch (sort.field) {
      case "email": return account.email || account.phone || "";
      case "phone": return account.phone ?? "";
      case "tin": return account.tin ?? "";
      case "location": return [account.city, account.state].filter(Boolean).join(", ");
      case "classification": return classificationOf(account.id);
      case "industry": return profileByCustomer.get(account.id)?.industry ?? "";
      case "website": return profileByCustomer.get(account.id)?.website ?? "";
      case "owner": return memberNames.get(profileByCustomer.get(account.id)?.account_owner_id ?? "") ?? "";
      case "status": return account.status;
      default: return account.name;
    }
  };
  const term = search.trim().toLowerCase();
  const filtered = customers.filter((account) => {
    if (statusFilter !== "all" && account.status !== statusFilter) return false;
    if (classificationFilter !== "all" && classificationOf(account.id) !== classificationFilter) return false;
    return !term || [account.name, account.email, account.city, account.tin, profileByCustomer.get(account.id)?.industry]
      .some((value) => value?.toLowerCase().includes(term));
  }).map((account) => ({ account, key: sortText(account) })).sort((a, b) => {
    if (!a.key || !b.key) return Number(!a.key) - Number(!b.key);
    return a.key.localeCompare(b.key, undefined, { numeric: true, sensitivity: "base" }) * (sort.direction === "asc" ? 1 : -1);
  }).map(({ account }) => account);

  const pagedRows = filtered.slice((page - 1) * pageSize, page * pageSize);

  const clearFilters = () => { setSearch(""); setClassificationFilter("all"); setStatusFilter("all"); setPage(1); };
  const previewAccount = customers.find((account) => account.id === openId) ?? (view === "split" ? pagedRows[0] : undefined);
  const previewId = previewAccount?.id ?? null;
  const previewProfile = previewId ? profileByCustomer.get(previewId) : undefined;

  const onSort = (next: CrmSortConfig) => { setSort(next); setPage(1); };

  const groupings: CrmGrouping[] = [
    // New accounts start as Standard, so that column comes first.
    { key: "classification", label: "Classification", groups: ["Standard", ...CLASSIFICATIONS.filter((name) => name !== "Standard")].map((name) => ({ value: name, label: name })) },
    { key: "owner", label: "Owner", groups: [OWNER_UNASSIGNED, ...ownerGroups((teamQuery.data?.members ?? []).filter((member) => member.status === "Active").map((member) => ({ value: member.user_id, label: member.display_name || member.email || "Member" })))] },
    { key: "status", label: "Status", groups: ["Active", "Invited", "Disabled"].map((status) => ({ value: status, label: status })) },
  ];
  const { grouping, setGrouping } = useCrmGrouping("accounts", groupings);
  const groupValue = (account: Account) => grouping.key === "classification" ? classificationOf(account.id)
    : grouping.key === "status" ? account.status
      : profileByCustomer.get(account.id)?.account_owner_id ?? null;
  const counts: Record<string, number> = {};
  for (const account of filtered) counts[groupValue(account) ?? ""] = (counts[groupValue(account) ?? ""] ?? 0) + 1;
  // Every account is already here, so a column only picks out its own.
  const useAccountGroup = (group: CrmGroup, limit: number) => {
    const rows = filtered.filter((account) => groupValue(account) === group.value);
    return { data: { rows: rows.slice(0, limit), totalCount: rows.length }, isLoading: false, isFetching: false, isError: false };
  };
  // Status belongs to the Customers list, so it is changed there.
  const canMove = grouping.key !== "status" && Boolean(profilesQuery.data) && !profilesQuery.data?.migrationPending;
  const moveAccount = async (account: Account, group: CrmGroup) => {
    try {
      await upsertProfile.mutateAsync(grouping.key === "owner"
        ? { customer_id: account.id, account_owner_id: group.value }
        : { customer_id: account.id, classification: group.value as CrmAccountProfile["classification"] });
      toast.success(`${account.name} moved to ${group.label}`);
    } catch (error) {
      toast.error("The account could not be moved", { description: error instanceof Error ? error.message : "Check your access and try again." });
    }
  };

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

  const empty = (
    <CrmListEmpty
      icon={Building2}
      noun="accounts"
      filtered={customers.length > 0}
      description="Add a company, or convert a qualified lead to create its account."
      onClear={clearFilters}
      action={<Button size="sm" onClick={() => setCreateOpen(true)}><Plus className="mr-1.5 h-4 w-4" />Add your first account</Button>}
    />
  );
  const classificationBadge = (account: Account) => <Badge variant="secondary" className={CLASSIFICATION_COLORS[classificationOf(account.id)]}>{classificationOf(account.id)}</Badge>;
  const tableColumns: Array<CrmTableColumn<Account>> = [
    { key: "email", label: "Email", sortField: "email", cell: (account) => account.email },
    { key: "phone", label: "Phone", sortField: "phone", cell: (account) => account.phone },
    { key: "location", label: "Location", sortField: "location", cell: (account) => [account.city, account.state].filter(Boolean).join(", ") },
    { key: "classification", label: "Classification", sortField: "classification", cell: classificationBadge },
    { key: "industry", label: "Industry", sortField: "industry", cell: (account) => profileByCustomer.get(account.id)?.industry },
    { key: "website", label: "Website", sortField: "website", cell: (account) => profileByCustomer.get(account.id)?.website },
    { key: "owner", label: "Owner", sortField: "owner", cell: (account) => ownerName(profileByCustomer.get(account.id)?.account_owner_id) },
    { key: "tin", label: "TIN", sortField: "tin", cell: (account) => account.tin },
    { key: "status", label: "Status", sortField: "status", cell: (account) => <Badge variant={account.status === "Active" ? "secondary" : "outline"}>{account.status}</Badge> },
  ];
  const preview = previewAccount && (
    <AccountPreview
      key={previewAccount.id}
      account={previewAccount}
      classification={previewProfile?.classification ?? "Standard"}
      industry={previewProfile?.industry}
      ownerName={ownerName(previewProfile?.account_owner_id)}
      onClose={() => setPreviewId(null)}
    />
  );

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
              {CLASSIFICATIONS.map((name) => <SelectItem key={name} value={name}>{name}</SelectItem>)}
            </SelectContent>
          </Select>
          <CrmViewSwitcher value={view} onChange={(next) => { setView(next); setPreviewId(null); }} />
          {(search.trim() || classificationFilter !== "all") && <Button type="button" variant="ghost" size="sm" className="h-9 px-2" onClick={clearFilters}>Clear</Button>}
        </div>

        {customersQuery.data && view === "kanban" ? (
          <CrmBoardView<Account>
            noun={noun}
            grouping={grouping}
            groupings={groupings}
            onGroupingChange={setGrouping}
            useRows={useAccountGroup}
            resetKey={JSON.stringify([search, statusFilter, classificationFilter, sort])}
            card={(account) => ({
              title: account.name,
              href: `/app/crm/accounts/${account.id}`,
              lines: [account.email || account.phone, [account.city, account.state].filter(Boolean).join(", "), grouping.key === "owner" ? classificationOf(account.id) : ownerName(profileByCustomer.get(account.id)?.account_owner_id)],
            })}
            canMove={() => canMove}
            onMove={moveAccount}
            selected={previewAccount ?? null}
            onOpen={(account) => setPreviewId(account.id)}
            onSelectedRefresh={() => undefined}
            note={grouping.key === "status" && <p className="text-sm text-muted-foreground">Status is changed in your Customers list.</p>}
          />
        ) : customersQuery.data && view === "chart" ? (
          <CrmChartView
            noun={noun}
            grouping={grouping}
            groupings={groupings}
            onGroupingChange={setGrouping}
            query={{ ...customersQuery, data: { counts, total: filtered.length } }}
            sortBars={grouping.key === "owner"}
            canOpen={() => grouping.key !== "owner"}
            onOpen={(group) => {
              if (grouping.key === "status") setStatusFilter(group.value ?? "all");
              else setClassificationFilter(group.value ?? "all");
              setPage(1);
              setView("list");
            }}
            empty={empty}
          />
        ) : <Card className="overflow-hidden">
          {customersQuery.isLoading ? (
            <div className="flex items-center justify-center gap-2 p-16 text-sm text-muted-foreground">
              <Loader2 className="h-4 w-4 animate-spin" /> Loading accounts…
            </div>
          ) : customersQuery.isError && !customersQuery.data ? (
            <LoadError subject="accounts" onRetry={() => void customersQuery.refetch()} retrying={customersQuery.isFetching} />
          ) : filtered.length === 0 ? (
            empty
          ) : (
            <>
              {view === "table" ? (
                <CrmTableView<Account> label="Accounts table" nameLabel="Account" nameSortField="name" name={(account) => account.name} href={(account) => `/app/crm/accounts/${account.id}`} rows={pagedRows} columns={tableColumns} sort={sort} onSort={onSort} selectedId={previewId} onOpen={(account) => setPreviewId(account.id)} />
              ) : view === "split" ? (
                <CrmSplitView
                  label="Accounts"
                  items={pagedRows.map((account) => ({ id: account.id, title: account.name, subtitle: account.email || account.phone, badge: classificationBadge(account) }))}
                  selectedId={previewId}
                  onSelect={setPreviewId}
                >
                  {preview}
                </CrmSplitView>
              ) : <div className="relative overflow-x-auto">
                <table className="w-full min-w-[820px] text-sm">
                  <thead className="border-b border-border bg-muted/30 text-left text-xs uppercase tracking-wide text-muted-foreground">
                    <tr>
                      <CrmSortHeader field="name" sort={sort} onSort={onSort} className="px-4 py-2">Account</CrmSortHeader>
                      <CrmSortHeader field="email" sort={sort} onSort={onSort} className="px-4 py-2">Contact</CrmSortHeader>
                      <CrmSortHeader field="location" sort={sort} onSort={onSort} className="px-4 py-2">Location</CrmSortHeader>
                      <CrmSortHeader field="classification" sort={sort} onSort={onSort} className="px-4 py-2">Classification</CrmSortHeader>
                      <CrmSortHeader field="owner" sort={sort} onSort={onSort} className="px-4 py-2">Owner</CrmSortHeader>
                      <CrmSortHeader field="status" sort={sort} onSort={onSort} className="px-4 py-2">Status</CrmSortHeader>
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
              </div>}
              <CrmPagination
                page={page}
                pageSize={pageSize}
                totalCount={filtered.length}
                onPageChange={setPage}
                onPageSizeChange={(s) => { setPageSize(s); setPage(1); }}
              />
            </>
          )}
        </Card>}
      </main>

      {view !== "split" && preview}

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
