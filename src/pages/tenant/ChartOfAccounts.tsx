import { useEffect, useMemo, useState } from "react";
import { BookOpen, Loader2, MoreHorizontal, Pencil, Plus, Search, TriangleAlert } from "lucide-react";
import { Navigate } from "react-router-dom";
import { toast } from "sonner";
import { PageHeader } from "@/components/shared/PageHeader";
import { AccountFormDialog } from "@/components/accounting/AccountFormDialog";
import { AlertDialog, AlertDialogAction, AlertDialogCancel, AlertDialogContent, AlertDialogDescription, AlertDialogFooter, AlertDialogHeader, AlertDialogTitle } from "@/components/ui/alert-dialog";
import { Badge } from "@/components/ui/badge";
import { Button } from "@/components/ui/button";
import { Card } from "@/components/ui/card";
import { Input } from "@/components/ui/input";
import { DropdownMenu, DropdownMenuContent, DropdownMenuItem, DropdownMenuTrigger } from "@/components/ui/dropdown-menu";
import { Select, SelectContent, SelectItem, SelectTrigger, SelectValue } from "@/components/ui/select";
import { useAuth } from "@/contexts/AuthContext";
import { useChartOfAccounts, useCreateChartAccount, useUpdateChartAccount } from "@/hooks/useAccountingChartOfAccounts";
import { ACCOUNT_TYPES, ACCOUNT_TYPE_LABELS, canManageAccounting, type UpdateChartAccountInput } from "@/lib/accounting/chartOfAccounts";
import type { AccountingChartAccount } from "@/integrations/supabase/appSchema";

const statusFilters = ["all", "active", "inactive"] as const;
type StatusFilter = typeof statusFilters[number];
const EMPTY_ACCOUNTS: AccountingChartAccount[] = [];

function errorMessage(error: unknown): string {
  return error instanceof Error ? error.message : "Please try again.";
}

export default function ChartOfAccounts() {
  const { companyId, roles } = useAuth();
  const canAccess = Boolean(companyId) && canManageAccounting(roles);
  const accountsQuery = useChartOfAccounts(canAccess);
  const createMutation = useCreateChartAccount();
  const updateMutation = useUpdateChartAccount();
  const [search, setSearch] = useState("");
  const [typeFilter, setTypeFilter] = useState("all");
  const [statusFilter, setStatusFilter] = useState<StatusFilter>("all");
  const [createOpen, setCreateOpen] = useState(false);
  const [editingAccount, setEditingAccount] = useState<AccountingChartAccount | null>(null);
  const [deactivatingAccount, setDeactivatingAccount] = useState<AccountingChartAccount | null>(null);
  const accounts = accountsQuery.data ?? EMPTY_ACCOUNTS;

  useEffect(() => {
    setSearch("");
    setTypeFilter("all");
    setStatusFilter("all");
    setCreateOpen(false);
    setEditingAccount(null);
    setDeactivatingAccount(null);
  }, [companyId]);

  const accountById = useMemo(() => new Map(accounts.map((account) => [account.id, account])), [accounts]);
  const summary = useMemo(() => ({
    total: accounts.length,
    active: accounts.filter((account) => account.is_active).length,
    inactive: accounts.filter((account) => !account.is_active).length,
    byType: Object.fromEntries(ACCOUNT_TYPES.map((type) => [
      type,
      accounts.filter((account) => account.account_type === type).length,
    ])) as Record<(typeof ACCOUNT_TYPES)[number], number>,
  }), [accounts]);

  const filteredAccounts = useMemo(() => {
    const query = search.trim().toLocaleLowerCase();
    return accounts.filter((account) => {
      const matchesSearch = !query
        || account.account_code.toLocaleLowerCase().includes(query)
        || account.account_name.toLocaleLowerCase().includes(query);
      const matchesType = typeFilter === "all" || account.account_type === typeFilter;
      const matchesStatus = statusFilter === "all"
        || (statusFilter === "active" ? account.is_active : !account.is_active);
      return matchesSearch && matchesType && matchesStatus;
    });
  }, [accounts, search, statusFilter, typeFilter]);

  if (!canAccess) return <Navigate to="/app/dashboard" replace />;

  const handleCreate = async (input: Parameters<typeof createMutation.mutateAsync>[0]) => {
    const id = await createMutation.mutateAsync(input);
    toast.success("Account created");
    return id;
  };

  const handleUpdate = async (accountId: string, input: UpdateChartAccountInput) => {
    await updateMutation.mutateAsync({ accountId, input });
    toast.success("Account updated");
  };

  const deactivate = async () => {
    if (!deactivatingAccount) return;
    const account = deactivatingAccount;
    try {
      await updateMutation.mutateAsync({
        accountId: account.id,
        input: {
          account_name: account.account_name,
          account_subtype: account.account_subtype ?? "",
          parent_account_id: account.parent_account_id ?? "",
          is_control_account: account.is_control_account,
          allow_manual_posting: account.allow_manual_posting,
          description: account.description ?? "",
          is_active: false,
        },
      });
      toast.success(`“${account.account_name}” deactivated`);
    } catch (error) {
      toast.error("Account could not be deactivated", { description: errorMessage(error) });
    } finally {
      setDeactivatingAccount(null);
    }
  };

  return (
    <div>
      <PageHeader
        title="Chart of Accounts"
        description="Manage the financial accounts used by your company."
        actions={<Button size="sm" onClick={() => setCreateOpen(true)} className="gap-1.5"><Plus className="h-4 w-4" />Add account</Button>}
      />

      <div className="space-y-5 p-4 md:p-6">
        <section aria-label="Account summary" className="space-y-3">
          <div className="grid gap-3 sm:grid-cols-3">
            {[
              { label: "Total accounts", value: summary.total },
              { label: "Active", value: summary.active },
              { label: "Inactive", value: summary.inactive },
            ].map((item) => (
              <Card key={item.label} className="p-4 shadow-elegant-sm">
                <p className="text-xs font-medium text-muted-foreground">{item.label}</p>
                <p className="mt-1 text-2xl font-semibold tabular-nums">{item.value}</p>
              </Card>
            ))}
          </div>
          <div className="grid grid-cols-2 gap-2 rounded-md border border-border bg-card px-4 py-3 sm:grid-cols-3 lg:grid-cols-5">
            {ACCOUNT_TYPES.map((type) => (
              <div key={type} className="flex items-center justify-between gap-2 text-sm">
                <span className="text-muted-foreground">{ACCOUNT_TYPE_LABELS[type]}</span>
                <span className="font-medium tabular-nums">{summary.byType[type]}</span>
              </div>
            ))}
          </div>
        </section>

        <Card className="flex flex-col gap-3 p-3 shadow-elegant-sm sm:flex-row sm:items-center">
          <div className="relative min-w-0 flex-1">
            <Search className="pointer-events-none absolute left-3 top-1/2 h-4 w-4 -translate-y-1/2 text-muted-foreground" />
            <Input
              aria-label="Search accounts"
              placeholder="Search account code or name"
              value={search}
              onChange={(event) => setSearch(event.target.value)}
              className="h-9 pl-9"
            />
          </div>
          <Select value={typeFilter} onValueChange={setTypeFilter}>
            <SelectTrigger aria-label="Filter by account type" className="h-9 w-full sm:w-44"><SelectValue /></SelectTrigger>
            <SelectContent>
              <SelectItem value="all">All account types</SelectItem>
              {ACCOUNT_TYPES.map((type) => <SelectItem key={type} value={type}>{ACCOUNT_TYPE_LABELS[type]}</SelectItem>)}
            </SelectContent>
          </Select>
          <Select value={statusFilter} onValueChange={(value) => setStatusFilter(value as StatusFilter)}>
            <SelectTrigger aria-label="Filter by status" className="h-9 w-full sm:w-36"><SelectValue /></SelectTrigger>
            <SelectContent>
              <SelectItem value="all">All statuses</SelectItem>
              <SelectItem value="active">Active</SelectItem>
              <SelectItem value="inactive">Inactive</SelectItem>
            </SelectContent>
          </Select>
        </Card>

        <Card className="overflow-hidden shadow-elegant-sm">
          {accountsQuery.isLoading ? (
            <div className="flex min-h-56 items-center justify-center text-sm text-muted-foreground" role="status">
              <Loader2 className="mr-2 h-4 w-4 animate-spin" />Loading accounts…
            </div>
          ) : accountsQuery.isError ? (
            <div className="flex min-h-56 flex-col items-center justify-center gap-3 px-5 text-center">
              <TriangleAlert className="h-6 w-6 text-destructive" aria-hidden="true" />
              <div>
                <p className="text-sm font-semibold">Accounts could not be loaded</p>
                <p className="mt-1 max-w-lg text-sm text-muted-foreground">{errorMessage(accountsQuery.error)}</p>
              </div>
              <Button variant="outline" size="sm" onClick={() => void accountsQuery.refetch()}>Try again</Button>
            </div>
          ) : accounts.length === 0 ? (
            <div className="flex min-h-64 flex-col items-center justify-center gap-3 px-5 text-center">
              <BookOpen className="h-8 w-8 text-muted-foreground" aria-hidden="true" />
              <div>
                <p className="text-sm font-semibold">No accounts yet</p>
                <p className="mt-1 text-sm text-muted-foreground">Add the first account to start building this company’s chart.</p>
              </div>
              <Button size="sm" onClick={() => setCreateOpen(true)} className="gap-1.5"><Plus className="h-4 w-4" />Add account</Button>
            </div>
          ) : filteredAccounts.length === 0 ? (
            <div className="flex min-h-48 flex-col items-center justify-center gap-2 px-5 text-center">
              <p className="text-sm font-semibold">No matching accounts</p>
              <p className="text-sm text-muted-foreground">Adjust the search or filters to see accounts.</p>
              <Button variant="ghost" size="sm" onClick={() => { setSearch(""); setTypeFilter("all"); setStatusFilter("all"); }}>Clear filters</Button>
            </div>
          ) : (
            <div className="overflow-x-auto">
              <table className="w-full min-w-[920px] text-sm">
                <thead className="border-b border-border bg-muted/30 text-left text-xs uppercase text-muted-foreground">
                  <tr>
                    <th scope="col" className="px-4 py-3 font-medium">Account code</th>
                    <th scope="col" className="px-4 py-3 font-medium">Account name</th>
                    <th scope="col" className="px-4 py-3 font-medium">Account type</th>
                    <th scope="col" className="px-4 py-3 font-medium">Subtype</th>
                    <th scope="col" className="px-4 py-3 font-medium">Normal balance</th>
                    <th scope="col" className="px-4 py-3 font-medium">Parent account</th>
                    <th scope="col" className="px-4 py-3 font-medium">Status</th>
                    <th scope="col" className="w-12 px-3 py-3"><span className="sr-only">Actions</span></th>
                  </tr>
                </thead>
                <tbody>
                  {filteredAccounts.map((account) => (
                    <tr key={account.id} className="group border-b border-border last:border-0 hover:bg-muted/30">
                      <td className="px-4 py-3 font-mono text-xs">{account.account_code}</td>
                      <td className="px-4 py-3 font-medium">{account.account_name}</td>
                      <td className="px-4 py-3"><Badge variant="outline">{ACCOUNT_TYPE_LABELS[account.account_type]}</Badge></td>
                      <td className="px-4 py-3 text-muted-foreground">{account.account_subtype || "—"}</td>
                      <td className="px-4 py-3 capitalize">{account.normal_balance}</td>
                      <td className="px-4 py-3 text-muted-foreground">
                        {account.parent_account_id ? accountById.get(account.parent_account_id)?.account_name ?? "Unavailable" : "—"}
                      </td>
                      <td className="px-4 py-3">
                        <Badge variant="secondary" className={account.is_active ? "bg-success/15 text-success hover:bg-success/15" : ""}>
                          {account.is_active ? "Active" : "Inactive"}
                        </Badge>
                      </td>
                      <td className="px-3 py-3 text-right">
                        <DropdownMenu>
                          <DropdownMenuTrigger asChild>
                            <Button variant="ghost" size="icon" className="h-8 w-8" aria-label={`Actions for ${account.account_name}`}>
                              <MoreHorizontal className="h-4 w-4" />
                            </Button>
                          </DropdownMenuTrigger>
                          <DropdownMenuContent align="end">
                            <DropdownMenuItem onClick={() => setEditingAccount(account)}>
                              <Pencil className="mr-2 h-4 w-4" />Edit
                            </DropdownMenuItem>
                            {account.is_active && (
                              <DropdownMenuItem className="text-destructive focus:text-destructive" onClick={() => setDeactivatingAccount(account)}>
                                Deactivate
                              </DropdownMenuItem>
                            )}
                          </DropdownMenuContent>
                        </DropdownMenu>
                      </td>
                    </tr>
                  ))}
                </tbody>
              </table>
            </div>
          )}
          {!accountsQuery.isLoading && !accountsQuery.isError && accounts.length > 0 && (
            <div className="border-t border-border px-4 py-3 text-xs text-muted-foreground">
              Showing {filteredAccounts.length} of {accounts.length} accounts
            </div>
          )}
        </Card>
      </div>

      <AccountFormDialog
        key={editingAccount?.id ?? "create"}
        open={createOpen || Boolean(editingAccount)}
        mode={editingAccount ? "edit" : "create"}
        account={editingAccount ?? undefined}
        accounts={accounts}
        companyId={companyId!}
        isPending={createMutation.isPending || updateMutation.isPending}
        onOpenChange={(open) => {
          if (open) return;
          setCreateOpen(false);
          setEditingAccount(null);
        }}
        onCreate={handleCreate}
        onUpdate={handleUpdate}
      />

      <AlertDialog open={Boolean(deactivatingAccount)} onOpenChange={(open) => !open && setDeactivatingAccount(null)}>
        <AlertDialogContent>
          <AlertDialogHeader>
            <AlertDialogTitle>Deactivate account?</AlertDialogTitle>
            <AlertDialogDescription>
              {deactivatingAccount?.account_name} will remain available for historical reporting but will not be available for new activity.
            </AlertDialogDescription>
          </AlertDialogHeader>
          <AlertDialogFooter>
            <AlertDialogCancel disabled={updateMutation.isPending}>Cancel</AlertDialogCancel>
            <AlertDialogAction disabled={updateMutation.isPending} onClick={(event) => { event.preventDefault(); void deactivate(); }} className="bg-destructive text-destructive-foreground hover:bg-destructive/90">
              {updateMutation.isPending && <Loader2 className="mr-2 h-4 w-4 animate-spin" />}
              Deactivate account
            </AlertDialogAction>
          </AlertDialogFooter>
        </AlertDialogContent>
      </AlertDialog>
    </div>
  );
}
