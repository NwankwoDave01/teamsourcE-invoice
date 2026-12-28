import { useMemo, useState, useEffect } from "react";
import { useQueryClient } from "@tanstack/react-query";
import { format } from "date-fns";
import { Link, useSearchParams } from "react-router-dom";
import { Building2, Download, Loader2, Plus } from "lucide-react";
import { toast } from "sonner";
import { PageHeader } from "@/components/shared/PageHeader";
import { CrmEditableCell, type CrmCellEdit } from "@/components/crm/CrmEditableCell";
import { CrmListControls } from "@/components/crm/CrmListControls";
import { CrmListMain } from "@/components/crm/CrmListMain";
import { CrmNavigation } from "@/components/crm/CrmNavigation";
import { CrmListEmpty, CrmRowMenu } from "@/components/crm/CrmListParts";
import { CrmBoardNote } from "@/components/crm/views/CrmBoardNote";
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
import { LoadError, RefreshFailedNotice } from "@/components/shared/LoadError";
import { Badge } from "@/components/ui/badge";
import { Button } from "@/components/ui/button";
import { CrmAvatar, CrmBulkBar } from "@/components/crm/CrmLook";
import { CrmPanel } from "@/components/crm/CrmPanel";
import { Checkbox } from "@/components/ui/checkbox";
import { Dialog, DialogContent, DialogDescription, DialogFooter, DialogHeader, DialogTitle } from "@/components/ui/dialog";
import { DropdownMenuItem, DropdownMenuSeparator } from "@/components/ui/dropdown-menu";
import { Input } from "@/components/ui/input";
import { Label } from "@/components/ui/label";
import { Select, SelectContent, SelectItem, SelectTrigger, SelectValue } from "@/components/ui/select";
import { useAuth } from "@/contexts/AuthContext";
import { useCreateCustomer, useTeam } from "@/hooks/useCompanyData";
import { useCrmAccess } from "@/hooks/useCrmAccess";
import { useCrmAssignmentTargets } from "@/hooks/useCrmAssignmentTargets";
import { useBulkUpdateCrmAccounts, useUpsertCrmAccountProfile } from "@/hooks/useCrmEnterprise";
import { useCrmExport } from "@/hooks/useCrmExport";
import { useCrmGrouping, useCrmListView } from "@/hooks/useCrmListView";
import { useCrmAccountsPage, useCrmAccountViewCounts, useCrmGroupCounts } from "@/hooks/useCrmPagedLists";
import type { CrmAccountProfile, CrmAccountSearchRow } from "@/integrations/supabase/appSchema";
import { ACCOUNT_CLASSIFICATIONS, ACCOUNT_LIST, ACCOUNT_STATUSES, ACCOUNT_VIEWS } from "@/lib/crm/accounts";
import { countFilterConditions, createEmptyFilterConfig, type CrmFilterConfig, type CrmSortConfig } from "@/lib/crm/filterEngine";
import { OWNER_UNASSIGNED, ownerGroups, withGroupFilter, type CrmGroup, type CrmGrouping } from "@/lib/crm/listViews";
import { cn } from "@/lib/utils";

const CLASSIFICATION_COLORS: Record<string, string> = {
  Enterprise: "bg-primary/15 text-primary",
  "Mid-Market": "bg-indigo-500/15 text-indigo-700",
  SMB: "bg-sky-500/15 text-sky-700",
  Partner: "bg-amber-500/15 text-amber-700",
  Government: "bg-emerald-500/15 text-emerald-700",
  Standard: "bg-muted text-muted-foreground",
};

const noun = { one: "account", many: "accounts" };
const emptyAccounts: CrmAccountSearchRow[] = [];
const viewsFor = (userId: string) => ACCOUNT_VIEWS.map((view) => ({ id: view.id, name: view.name, filters: view.build(userId) }));
const dayLabel = (value: string | null) => value ? format(new Date(value), "d MMM yyyy") : "";

export default function CrmAccounts() {
  const { user, roles, companyId } = useAuth();
  const crmAccess = useCrmAccess();
  const queryClient = useQueryClient();
  const [searchParams, setSearchParams] = useSearchParams();
  const teamQuery = useTeam();
  const targetsQuery = useCrmAssignmentTargets("crm.contacts.assign");
  const createCustomer = useCreateCustomer();
  const upsertProfile = useUpsertCrmAccountProfile();
  const bulkUpdate = useBulkUpdateCrmAccounts();
  const exporter = useCrmExport();

  const [search, setSearch] = useState("");
  const [filters, setFilters] = useState<CrmFilterConfig>(createEmptyFilterConfig);
  const [sort, setSort] = useState<CrmSortConfig>(ACCOUNT_LIST.defaultSort);
  const [visibleColumns, setVisibleColumns] = useState<string[]>(() => ACCOUNT_LIST.columns.filter((column) => column.defaultVisible).map((column) => column.key));
  const [page, setPage] = useState(1);
  const [pageSize, setPageSize] = useState(25);
  const [createOpen, setCreateOpen] = useState(false);
  const [previewRow, setPreviewRow] = useState<CrmAccountSearchRow | null>(null);
  const [view, setView] = useCrmListView("accounts");
  const [selectedIds, setSelectedIds] = useState<string[]>([]);
  const [bulkOwner, setBulkOwner] = useState("");
  const [bulkClassification, setBulkClassification] = useState("");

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

  const showsPage = view === "list" || view === "table" || view === "split";
  const accountsQuery = useCrmAccountsPage({ search, filters, sort, page, pageSize, enabled: showsPage });
  const accounts = accountsQuery.data?.rows ?? emptyAccounts;
  const totalCount = accountsQuery.data?.totalCount ?? 0;
  const pageCount = accountsQuery.data?.pageCount ?? 1;
  useEffect(() => {
    if (!accountsQuery.isLoading && page > pageCount) setPage(pageCount);
  }, [accountsQuery.isLoading, page, pageCount]);
  useEffect(() => { setSelectedIds([]); }, [page, pageSize, search, filters, sort, view]);

  const views = useMemo(() => viewsFor(user?.id ?? ""), [user?.id]);
  const viewCounts = useCrmAccountViewCounts(views).data;
  const activeView = views.find((item) => JSON.stringify(item.filters) === JSON.stringify(filters))?.id ?? null;

  const people = useMemo(() => ownerGroups(
    (teamQuery.data?.members ?? []).filter((member) => member.status === "Active").map((member) => ({ value: member.user_id, label: member.user_id === user?.id ? "Me" : member.display_name || member.email || "Team member" })),
    (targetsQuery.data ?? []).map((target) => ({ value: target.user_id, label: target.user_id === user?.id ? "Me" : target.display_name || "Team member" })),
    user ? [{ value: user.id, label: "Me" }] : [],
  ).flatMap((person) => person.value === null ? [] : [{ value: person.value, label: person.label }]), [teamQuery.data, targetsQuery.data, user]);
  const dynamicOptions = useMemo(() => ({ users: people }), [people]);
  const memberNames = useMemo(() => new Map([
    ...(teamQuery.data?.members ?? []).map((member): [string, string] => [member.user_id, member.display_name || member.email || "Team member"]),
    ...people.map((person): [string, string] => [person.value, person.label]),
  ]), [teamQuery.data, people]);
  const ownerName = (id: string | null) => id ? memberNames.get(id) ?? "Team member" : "Nobody";

  // The database has the final say; this only hides controls from people who can never use them.
  const canEdit = roles.some((role) => ["company_admin", "finance_officer", "staff_user"].includes(role))
    || (crmAccess.data?.profiles ?? []).some((profile) => ["crm_admin", "sales_manager", "sales_rep", "sales_support"].includes(profile));
  const selectableIds = accounts.slice(0, 50).map((account) => account.id);
  const allSelected = selectableIds.length > 0 && selectableIds.every((id) => selectedIds.includes(id));

  const selectView = (id: string) => { setFilters(views.find((item) => item.id === id)?.filters ?? createEmptyFilterConfig()); setPage(1); };
  const clearFilters = () => { setSearch(""); setFilters(createEmptyFilterConfig()); setPage(1); };
  const openAccount = accounts.find((account) => account.id === previewRow?.id);
  const previewAccount = view === "split" ? openAccount ?? accounts[0] : view === "kanban" ? previewRow : openAccount;
  const previewId = previewAccount?.id ?? null;
  const openById = (id: string) => setPreviewRow(accounts.find((account) => account.id === id) ?? null);
  const onSort = (next: CrmSortConfig) => { setSort(next); setPage(1); };

  const groupings: CrmGrouping[] = [
    // New accounts start as Standard, so that column comes first.
    { key: "classification", label: "Classification", groups: ["Standard", ...ACCOUNT_CLASSIFICATIONS.filter((name) => name !== "Standard")].map((name) => ({ value: name, label: name })) },
    { key: "account_owner_id", label: "Looked after by", groups: [OWNER_UNASSIGNED, ...people] },
    { key: "status", label: "Status", groups: ACCOUNT_STATUSES.map((status) => ({ value: status, label: status })) },
  ];
  const { grouping, setGrouping } = useCrmGrouping("accounts", groupings);
  const groupsByOwner = grouping.key === "account_owner_id";
  const groupCounts = useCrmGroupCounts("accounts", {
    search, filters, column: grouping.key, values: grouping.groups.map((group) => group.value),
    enabled: view === "chart" || (view === "kanban" && groupsByOwner),
  });
  const useAccountGroup = (group: CrmGroup, limit: number) =>
    useCrmAccountsPage({ search, filters, sort, page: 1, pageSize: limit, group: { column: grouping.key, value: group.value } });
  const changeFor = (key: string, value: string | null) => key === "account_owner_id"
    ? { account_owner_id: value }
    : { classification: value as CrmAccountProfile["classification"] };
  const moveAccount = async (account: CrmAccountSearchRow, group: CrmGroup) => {
    try {
      await bulkUpdate.mutateAsync({ ids: [account.id], change: changeFor(grouping.key, group.value) });
      toast.success(`${account.name} moved to ${group.label}`);
      await queryClient.invalidateQueries({ queryKey: ["crm-accounts", companyId] }, { cancelRefetch: false });
      return true;
    } catch (error) {
      toast.error("The account could not be moved", { description: error instanceof Error ? error.message : "Check your access and try again." });
      return false;
    }
  };
  const runBulk = async (key: "account_owner_id" | "classification", value: string) => {
    if (!value || selectedIds.length === 0) return;
    try {
      const count = await bulkUpdate.mutateAsync({ ids: selectedIds, change: changeFor(key, value === "__none__" ? null : value) });
      toast.success(`${count} account${count === 1 ? "" : "s"} updated`);
      setSelectedIds([]);
      setBulkOwner("");
      setBulkClassification("");
    } catch (error) {
      toast.error("No accounts were changed", { description: error instanceof Error ? error.message : "Check your access and try again." });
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
      if (created?.id && (draft.industry || draft.website || draft.classification !== "Standard")) {
        await upsertProfile.mutateAsync({
          customer_id: created.id,
          industry: draft.industry.trim() || null,
          website: draft.website.trim() || null,
          classification: draft.classification,
        }).catch(() => undefined);
      }
      void queryClient.invalidateQueries({ queryKey: ["crm-accounts"] });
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
      filtered={search.trim().length > 0 || countFilterConditions(filters) > 0}
      description="Add a company, or convert a qualified lead to create its account."
      onClear={clearFilters}
      action={<Button size="sm" onClick={() => setCreateOpen(true)}><Plus className="mr-1.5 h-4 w-4" />Add your first account</Button>}
    />
  );
  const locationOf = (account: CrmAccountSearchRow) => [account.city, account.state].filter(Boolean).join(", ");
  // Sales details only. Names, emails, phones and TINs are billing details and are changed in Customers.
  const saveProfile = async (account: CrmAccountSearchRow, patch: Partial<Pick<CrmAccountProfile, "classification" | "industry" | "website" | "account_owner_id">>) => {
    try {
      await upsertProfile.mutateAsync({ customer_id: account.id, ...patch });
    } catch (error) {
      throw new Error((error as { code?: string } | null)?.code === "42501" ? "You can only change accounts that belong to you." : "This could not be saved. Try again.");
    }
  };
  const textEdit = (field: "industry" | "website") => (account: CrmAccountSearchRow): CrmCellEdit | false => canEdit
    && { type: "text", label: field, maxLength: 200, value: account[field] ?? "", save: (value) => saveProfile(account, { [field]: value || null }) };
  const columnsByKey: Record<string, CrmTableColumn<CrmAccountSearchRow>> = {
    location: { key: "location", label: "Location", sortField: "city", cell: locationOf },
    classification: { key: "classification", label: "Classification", sortField: "classification", edit: (account) => canEdit && { type: "select", label: "classification", value: account.classification, options: ACCOUNT_CLASSIFICATIONS.map((name) => ({ value: name, label: name })), save: (value) => saveProfile(account, { classification: value as CrmAccountProfile["classification"] }) }, cell: (account) => <Badge variant="secondary" className={CLASSIFICATION_COLORS[account.classification]}>{account.classification}</Badge> },
    industry: { key: "industry", label: "Industry", sortField: "industry", edit: textEdit("industry"), cell: (account) => account.industry },
    website: { key: "website", label: "Website", sortField: "website", edit: textEdit("website"), cell: (account) => account.website },
    account_owner_id: { key: "account_owner_id", label: "Looked after by", edit: (account) => canEdit && { type: "select", label: "owner", value: account.account_owner_id ?? "", options: [{ value: "", label: "Nobody" }, ...people], save: (value) => saveProfile(account, { account_owner_id: value || null }) }, cell: (account) => ownerName(account.account_owner_id) },
    contact_count: { key: "contact_count", label: "Contacts", sortField: "contact_count", align: "right", cell: (account) => String(account.contact_count) },
    open_deal_count: { key: "open_deal_count", label: "Open deals", sortField: "open_deal_count", align: "right", cell: (account) => String(account.open_deal_count) },
    won_deal_count: { key: "won_deal_count", label: "Won deals", sortField: "won_deal_count", align: "right", cell: (account) => String(account.won_deal_count) },
    last_activity_at: { key: "last_activity_at", label: "Last activity", sortField: "last_activity_at", cell: (account) => dayLabel(account.last_activity_at) },
    status: { key: "status", label: "Status", sortField: "status", cell: (account) => <Badge variant={account.status === "Active" ? "secondary" : "outline"}>{account.status}</Badge> },
    created_at: { key: "created_at", label: "Created", sortField: "created_at", cell: (account) => dayLabel(account.created_at) },
  };
  const listColumns = ACCOUNT_LIST.columns.filter((column) => columnsByKey[column.key] && visibleColumns.includes(column.key)).map((column) => columnsByKey[column.key]);
  const tableColumns: Array<CrmTableColumn<CrmAccountSearchRow>> = [
    { key: "email", label: "Email", sortField: "email", cell: (account) => account.email },
    { key: "phone", label: "Phone", sortField: "phone", cell: (account) => account.phone },
    ...Object.values(columnsByKey),
    { key: "tin", label: "TIN", sortField: "tin", cell: (account) => account.tin },
  ];
  const preview = previewAccount && (
    <AccountPreview
      key={previewAccount.id}
      account={previewAccount}
      classification={previewAccount.classification}
      industry={previewAccount.industry}
      ownerName={ownerName(previewAccount.account_owner_id)}
      onClose={() => setPreviewRow(null)}
    />
  );

  const createAction = (
    <Button size="sm" onClick={() => setCreateOpen(true)}>
      <Plus className="mr-1.5 h-4 w-4" /> Add account
    </Button>
  );

  return (
    <div>
      <PageHeader
        title="Accounts"
        description="The companies you sell to, shared with your Customers list."
        actions={createAction}
      />
      <CrmNavigation />
      <CrmListMain listKey={view === "list" ? "accounts" : `accounts-${view}`} joined={showsPage} openFrom={view === "list" ? 1680 : Infinity}
        before={<>
          {accountsQuery.isError && accountsQuery.data && <RefreshFailedNotice subject="accounts" onRetry={() => void accountsQuery.refetch()} retrying={accountsQuery.isFetching} />}
          {view === "list" && viewCounts && viewCounts.all > 0 && (
            <CrmPanel
              title={`Your ${viewCounts.all} ${viewCounts.all === 1 ? "company" : "companies"}`}
              tiles={([
                { key: "open-deals", label: "With open deals", hint: "You may win more here", dot: "bg-emerald-400" },
                { key: "recent", label: "Added this month", hint: "New to your list", dot: "bg-sky-300" },
                { key: "unowned", label: "Nobody looking after", hint: "Give them to someone", dot: "bg-amber-300" },
              ]).map((tile) => ({ ...tile, count: viewCounts[tile.key] ?? 0, active: activeView === tile.key, onClick: () => selectView(activeView === tile.key ? "all" : tile.key) }))}
            >
              <p className="text-base font-semibold">{viewCounts.mine > 0 ? `You look after ${viewCounts.mine}` : "None are yours yet"}</p>
              <p className="mt-1 text-white/90">{viewCounts.mine > 0 ? "See just the companies that belong to you." : "Open a company and choose who looks after it."}</p>
              {viewCounts.mine > 0 && <Button size="sm" className="mt-3 bg-white text-primary hover:bg-white/90" onClick={() => selectView(activeView === "mine" ? "all" : "mine")}>{activeView === "mine" ? "Show all" : "Show mine"}</Button>}
            </CrmPanel>
          )}
        </>}
        toolbar={
            <CrmListControls
              tabs={<CrmViewTabs label="Account views" activeId={activeView} onSelect={selectView} views={views.filter((item, index) => index < 2 || item.id === activeView).map(({ id, name }) => ({ id, name, count: viewCounts?.[id] }))} />}
              definition={ACCOUNT_LIST}
              search={search}
              onSearchChange={(value) => { setSearch(value); setPage(1); }}
              searchPlaceholder="Search accounts…"
              filters={filters}
              onFiltersChange={(next) => { setFilters(next); setPage(1); }}
              onClear={clearFilters}
              sort={sort}
              onSortChange={onSort}
              showSort={view !== "chart"}
              columns={view === "list" ? ACCOUNT_LIST.columns : undefined}
              visibleColumns={visibleColumns}
              onVisibleColumnsChange={setVisibleColumns}
              dynamicOptions={dynamicOptions}
              menu={<>
                {views.slice(2).map((item) => <DropdownMenuItem key={item.id} onClick={() => selectView(item.id)}><Building2 className="mr-2 h-4 w-4" /> {item.name}</DropdownMenuItem>)}
                {crmAccess.data?.canManageSettings && <>
                  <DropdownMenuSeparator />
                  <DropdownMenuItem disabled={exporter.isPending} onClick={() => exporter.mutate({ moduleKey: "accounts", search, filters, sort })}><Download className="mr-2 h-4 w-4" /> Export this list</DropdownMenuItem>
                </>}
              </>}
            >
              <CrmViewSwitcher value={view} onChange={(next) => { setView(next); setPreviewRow(null); }} />
            </CrmListControls>
        }
      >
        {selectedIds.length > 0 && (
          <CrmBulkBar>
            <span className="mr-2 text-sm font-medium">{selectedIds.length} selected (maximum 50)</span>
            <Select value={bulkOwner} onValueChange={setBulkOwner}>
              <SelectTrigger className="h-9 w-40" aria-label="Bulk account owner"><SelectValue placeholder="Choose a person…" /></SelectTrigger>
              <SelectContent>
                <SelectItem value="__none__">Nobody</SelectItem>
                {people.map((person) => <SelectItem key={person.value} value={person.value}>{person.label}</SelectItem>)}
              </SelectContent>
            </Select>
            <Button size="sm" disabled={!bulkOwner || bulkUpdate.isPending} onClick={() => void runBulk("account_owner_id", bulkOwner)}>Hand over</Button>
            <Select value={bulkClassification} onValueChange={setBulkClassification}>
              <SelectTrigger className="h-9 w-40" aria-label="Bulk account classification"><SelectValue placeholder="Classification…" /></SelectTrigger>
              <SelectContent>{ACCOUNT_CLASSIFICATIONS.map((name) => <SelectItem key={name} value={name}>{name}</SelectItem>)}</SelectContent>
            </Select>
            <Button size="sm" variant="outline" disabled={!bulkClassification || bulkUpdate.isPending} onClick={() => void runBulk("classification", bulkClassification)}>Update classification</Button>
            <Button size="sm" variant="ghost" onClick={() => setSelectedIds([])}>Clear</Button>
          </CrmBulkBar>
        )}
        {view === "kanban" ? (
          <CrmBoardView<CrmAccountSearchRow>
            noun={noun}
            grouping={grouping}
            groupings={groupings}
            onGroupingChange={setGrouping}
            useRows={useAccountGroup}
            resetKey={JSON.stringify([search, filters, sort])}
            card={(account) => ({
              title: account.name,
              href: `/app/crm/accounts/${account.id}`,
              lines: [account.email || account.phone, locationOf(account)],
              footer: <><span className="truncate">{groupsByOwner ? account.classification : ownerName(account.account_owner_id)}</span>{account.open_deal_count > 0 && <span className="font-medium text-foreground">{account.open_deal_count} open {account.open_deal_count === 1 ? "deal" : "deals"}</span>}</>,
            })}
            // Status belongs to the Customers list, so it is changed there.
            canMove={() => canEdit && grouping.key !== "status"}
            onMove={moveAccount}
            selected={previewRow}
            onOpen={setPreviewRow}
            onSelectedRefresh={setPreviewRow}
            note={grouping.key === "status"
              ? <p className="text-sm text-muted-foreground">Status is changed in your Customers list.</p>
              : <CrmBoardNote counts={groupsByOwner ? groupCounts.data : undefined} grouping={grouping} noun={noun} />}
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
              const field = ACCOUNT_LIST.fields.find((item) => item.key === grouping.key);
              if (!field || group.value === null) return;
              setFilters(withGroupFilter(filters, field, group.value));
              setPage(1);
              setView("list");
            }}
            empty={empty}
          />
        ) : <>
          {accountsQuery.isLoading ? (
            <div className="flex items-center justify-center gap-2 p-16 text-sm text-muted-foreground">
              <Loader2 className="h-4 w-4 animate-spin" /> Loading accounts…
            </div>
          ) : accountsQuery.isError && !accountsQuery.data ? (
            <LoadError subject="accounts" onRetry={() => void accountsQuery.refetch()} retrying={accountsQuery.isFetching} />
          ) : accounts.length === 0 ? (
            empty
          ) : (
            <>
              {view === "table" ? (
                <CrmTableView<CrmAccountSearchRow> label="Accounts table" nameLabel="Account" nameSortField="name" name={(account) => account.name} href={(account) => `/app/crm/accounts/${account.id}`} rows={accounts} columns={tableColumns} sort={sort} onSort={onSort} selectedId={previewId} onOpen={setPreviewRow} />
              ) : view === "split" ? (
                <CrmSplitView
                  label="Accounts"
                  items={accounts.map((account) => ({ id: account.id, title: account.name, subtitle: account.email || account.phone, badge: columnsByKey.classification.cell(account) }))}
                  selectedId={previewId}
                  onSelect={openById}
                >
                  {preview}
                </CrmSplitView>
              ) : <div className="relative overflow-x-auto">
                <table className="w-full min-w-[820px] text-sm">
                  <thead className="border-b border-border text-left text-xs text-muted-foreground">
                    <tr>
                      {canEdit && <th scope="col" className="w-10 px-3 py-2.5 [&>button]:block"><Checkbox checked={allSelected} onCheckedChange={(checked) => setSelectedIds(checked ? selectableIds : [])} aria-label="Select up to 50 accounts on this page" /></th>}
                      <CrmSortHeader field="name" sort={sort} onSort={onSort} className="px-3 py-2.5">Account</CrmSortHeader>
                      {visibleColumns.includes("contact") && <CrmSortHeader field="email" sort={sort} onSort={onSort} className="px-3 py-2.5">Email and phone</CrmSortHeader>}
                      {listColumns.map((column) => <CrmSortHeader key={column.key} field={column.sortField} sort={sort} onSort={onSort} className={cn("whitespace-nowrap px-3 py-2.5", column.align === "right" && "text-right")}>{column.label}</CrmSortHeader>)}
                      <th scope="col" className="px-3 py-2.5 font-medium"><span className="sr-only">Actions</span></th>
                    </tr>
                  </thead>
                  <tbody>
                    {accounts.map((account) => (
                      <tr key={account.id} onClick={(event) => { if (isRowClick(event)) setPreviewRow(account); }} data-state={previewId === account.id ? "selected" : undefined} className="cursor-pointer border-b border-border last:border-0 hover:bg-muted/40 data-[state=selected]:bg-primary/5">
                        {canEdit && <td className="w-10 px-3 py-2.5 [&>button]:block"><Checkbox checked={selectedIds.includes(account.id)} disabled={selectedIds.length >= 50 && !selectedIds.includes(account.id)} onCheckedChange={(checked) => setSelectedIds((current) => checked ? [...current, account.id] : current.filter((id) => id !== account.id))} aria-label={`Select ${account.name}`} /></td>}
                        <td className="max-w-56 px-3 py-2.5">
                          <div className="flex items-center gap-3">
                            <CrmAvatar name={account.name} />
                            <div className="min-w-0">
                              <Link to={`/app/crm/accounts/${account.id}`} className="block truncate font-semibold hover:text-primary hover:underline">{account.name}</Link>
                              {account.tin && <p className="mt-0.5 truncate text-xs text-muted-foreground">TIN {account.tin}</p>}
                            </div>
                          </div>
                        </td>
                        {visibleColumns.includes("contact") && (
                          <td className="max-w-44 px-3 py-2.5 text-xs text-muted-foreground">
                            <p className="truncate" title={account.email ?? undefined}>{account.email || account.phone || "—"}</p>
                            {account.email && account.phone && <p className="mt-0.5 truncate">{account.phone}</p>}
                          </td>
                        )}
                        {listColumns.map((column) => <td key={column.key} className={cn("max-w-44 truncate px-3 py-2.5 text-muted-foreground", column.align === "right" && "text-right tabular-nums")}><CrmEditableCell edit={column.edit?.(account)} alignRight={column.align === "right"}>{column.cell(account) || "—"}</CrmEditableCell></td>)}
                        <td className="px-3 py-2.5">
                          <div className="flex justify-end">
                            <CrmRowMenu label={account.name}>
                              <DropdownMenuItem onClick={() => setPreviewRow(account)}>Preview</DropdownMenuItem>
                              <DropdownMenuItem asChild><Link to={`/app/crm/accounts/${account.id}`}>Open full record</Link></DropdownMenuItem>
                            </CrmRowMenu>
                          </div>
                        </td>
                      </tr>
                    ))}
                  </tbody>
                </table>
              </div>}
              <CrmPagination page={page} pageSize={pageSize} totalCount={totalCount} onPageChange={setPage} onPageSizeChange={(size) => { setPageSize(size); setPage(1); }} />
            </>
          )}
        </>}
      </CrmListMain>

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
