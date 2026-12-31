import { useEffect, useMemo, useState } from "react";
import { BookOpen, Loader2, Lock, MoreHorizontal, Plus, Search } from "lucide-react";
import { Link, Navigate } from "react-router-dom";
import { toast } from "sonner";
import { AccountFormDialog } from "@/components/accounting/AccountFormDialog";
import { CARD, EmptyState, HuePill, PageLoading } from "@/components/accounting/AccountingLook";
import { ListTabs } from "@/components/shared/ListParts";
import { LoadError } from "@/components/shared/LoadError";
import { PageHeader } from "@/components/shared/PageHeader";
import { AlertDialog, AlertDialogAction, AlertDialogCancel, AlertDialogContent, AlertDialogDescription, AlertDialogFooter, AlertDialogHeader, AlertDialogTitle } from "@/components/ui/alert-dialog";
import { Button } from "@/components/ui/button";
import { DropdownMenu, DropdownMenuContent, DropdownMenuItem, DropdownMenuTrigger } from "@/components/ui/dropdown-menu";
import { Input } from "@/components/ui/input";
import { useAuth } from "@/contexts/AuthContext";
import { useChartOfAccounts, useCreateChartAccount, useUpdateChartAccount } from "@/hooks/useAccountingChartOfAccounts";
import { useAccountingSettings } from "@/hooks/useAccountingOperations";
import { useLedger } from "@/hooks/useLedger";
import { isoDay } from "@/lib/accounting/calendar";
import { ACCOUNT_TYPES, accountKeeper, canManageAccounting, type UpdateChartAccountInput } from "@/lib/accounting/chartOfAccounts";
import { balancesOn } from "@/lib/accounting/ledger";
import { accountingProblem, GROUPS, money, placesFor } from "@/lib/accounting/words";
import type { AccountingAccountType, AccountingChartAccount } from "@/integrations/supabase/appSchema";
import { cn } from "@/lib/utils";

const NO_ACCOUNTS: AccountingChartAccount[] = [];
const DOTS: Record<AccountingAccountType, string> = { asset: "bg-blue-600", liability: "bg-orange-600", equity: "bg-violet-600", revenue: "bg-emerald-600", expense: "bg-rose-600" };
const KEEPER = { standard: "Standard account", added: "Added by your company" } as const;

export default function ChartOfAccounts() {
  const { companyId, roles } = useAuth();
  const canAccess = Boolean(companyId) && canManageAccounting(roles);
  const accountsQuery = useChartOfAccounts(canAccess);
  const ledger = useLedger();
  const settings = useAccountingSettings();
  const createMutation = useCreateChartAccount();
  const updateMutation = useUpdateChartAccount();
  const [search, setSearch] = useState("");
  const [group, setGroup] = useState<"all" | AccountingAccountType>("all");
  const [createOpen, setCreateOpen] = useState(false);
  const [editing, setEditing] = useState<AccountingChartAccount | null>(null);
  const [switchingOff, setSwitchingOff] = useState<AccountingChartAccount | null>(null);
  const accounts = accountsQuery.data ?? NO_ACCOUNTS;

  useEffect(() => {
    setSearch("");
    setGroup("all");
    setCreateOpen(false);
    setEditing(null);
    setSwitchingOff(null);
  }, [companyId]);

  const balances = useMemo(() => ledger.data ? balancesOn(ledger.data, accounts, isoDay(new Date())) : null, [ledger.data, accounts]);

  if (!canAccess) return <Navigate to="/app/dashboard" replace />;

  const words = search.trim().toLocaleLowerCase();
  const found = accounts.filter((account) => !words || account.account_code.toLocaleLowerCase().includes(words) || account.account_name.toLocaleLowerCase().includes(words));
  const groups = ACCOUNT_TYPES.filter((type) => group === "all" || group === type).map((type) => ({ type, rows: found.filter((account) => account.account_type === type) })).filter((item) => item.rows.length > 0);
  const currency = settings.data?.base_currency ?? "NGN";
  const places = placesFor([...(balances?.values() ?? [])], settings.data?.decimal_places ?? 2);
  const cash = (value: number) => money(value, currency, places);

  const setActive = async (account: AccountingChartAccount, active: boolean) => {
    const input: UpdateChartAccountInput = {
      account_name: account.account_name, account_subtype: account.account_subtype ?? "", parent_account_id: account.parent_account_id ?? "",
      is_control_account: account.is_control_account, allow_manual_posting: account.allow_manual_posting, description: account.description ?? "", is_active: active,
    };
    try {
      await updateMutation.mutateAsync({ accountId: account.id, input });
      toast.success(`${account.account_name} is switched ${active ? "on" : "off"}`);
    } catch (error) {
      toast.error(accountingProblem(error));
    } finally {
      setSwitchingOff(null);
    }
  };

  const add = <Button size="sm" onClick={() => setCreateOpen(true)} className="gap-1.5"><Plus className="h-4 w-4" />Add account</Button>;
  return (
    <div>
      <PageHeader title="Chart of accounts" description="The headings your money is sorted under. Most companies never need to change them." actions={add} />
      <div className="space-y-4 p-4 md:p-6">
        <div className={cn(CARD, "flex flex-wrap items-center justify-between gap-3 px-4 py-3")}>
          <ListTabs<"all" | AccountingAccountType> label="Show" value={group} onChange={setGroup} tabs={[{ key: "all" as const, label: "All", count: accounts.length }, ...ACCOUNT_TYPES.map((type) => ({ key: type, label: GROUPS[type].title, count: accounts.filter((account) => account.account_type === type).length }))]} />
          <div className="relative w-full sm:w-52"><Search aria-hidden className="pointer-events-none absolute left-3 top-1/2 h-4 w-4 -translate-y-1/2 text-muted-foreground" /><Input aria-label="Search accounts" placeholder="Search accounts" value={search} onChange={(event) => setSearch(event.target.value)} className="h-9 pl-9" /></div>
        </div>
        {ledger.isError && !ledger.data && <p role="alert" className="text-sm text-destructive">The balances could not be loaded. <button type="button" className="font-semibold underline underline-offset-2" onClick={() => void ledger.refetch()}>Try again</button></p>}

        {accountsQuery.isLoading ? <div className={CARD}><PageLoading words="Loading accounts…" /></div>
          : accountsQuery.isError && !accountsQuery.data ? <div className={CARD}><LoadError subject="your accounts" onRetry={() => void accountsQuery.refetch()} retrying={accountsQuery.isFetching} /></div>
          : accounts.length === 0 ? <div className={CARD}><EmptyState icon={BookOpen} title="No accounts yet"><p>Add the first heading to sort your money under.</p></EmptyState></div>
          : groups.length === 0 ? <div className={CARD}><EmptyState icon={Search} title="No matching accounts"><Button size="sm" variant="outline" onClick={() => { setSearch(""); setGroup("all"); }}>Clear search</Button></EmptyState></div>
          : groups.map(({ type, rows }, index) => (
            <section key={type} aria-labelledby={`group-${type}`} className={cn(CARD, "panel-in overflow-hidden")} style={{ animationDelay: `${index * 50}ms` }}>
              <h2 id={`group-${type}`} className="flex flex-wrap items-center gap-2 border-b border-border bg-muted/40 px-5 py-3 font-semibold">
                <i aria-hidden className={cn("h-2.5 w-2.5 rounded-full", DOTS[type])} />{GROUPS[type].title}<span className="text-sm font-normal text-muted-foreground">{GROUPS[type].note}</span>
                {balances && !words && <span className="ml-auto tabular-nums">{cash(rows.reduce((sum, account) => sum + Math.round((balances.get(account.id) ?? 0) * 10000), 0) / 10000)}</span>}
              </h2>
              <ul>{rows.map((account) => {
                const keeper = accountKeeper(account);
                const parent = account.parent_account_id ? accounts.find((item) => item.id === account.parent_account_id)?.account_name : null;
                return (
                  <li key={account.id} className="grid grid-cols-[3.25rem_minmax(0,1fr)_auto_2rem] items-center gap-x-3 border-b border-border/70 px-5 py-2.5 text-sm last:border-0 hover:bg-muted/40 md:grid-cols-[4.5rem_minmax(0,1fr)_13rem_10rem_2rem]">
                    <span className="text-muted-foreground">{account.account_code}</span>
                    <span className="min-w-0"><Link to={`/app/accounting/reports?report=general-ledger&account=${account.id}`} className={cn("font-semibold hover:text-primary hover:underline", !account.is_active && "text-muted-foreground")}>{account.account_name}</Link>{!account.is_active && <span className="ml-2 inline-block"><HuePill label="Switched off" hue="grey" /></span>}{parent && <span className="block text-muted-foreground">Under {parent}</span>}</span>
                    <span className="hidden items-center gap-1.5 text-muted-foreground md:flex">{keeper === "ts360" ? <><Lock aria-hidden className="h-3.5 w-3.5" />Kept by TS360</> : KEEPER[keeper]}</span>
                    <span className="text-right font-semibold tabular-nums">{balances ? cash(balances.get(account.id) ?? 0) : ledger.isError ? "" : "…"}</span>
                    <DropdownMenu>
                      <DropdownMenuTrigger asChild><Button variant="ghost" size="icon" className="h-8 w-8" aria-label={`Actions for ${account.account_name}`}><MoreHorizontal className="h-4 w-4" /></Button></DropdownMenuTrigger>
                      <DropdownMenuContent align="end">
                        <DropdownMenuItem onClick={() => setEditing(account)}>Edit</DropdownMenuItem>
                        {!account.is_active ? <DropdownMenuItem disabled={updateMutation.isPending} onClick={() => void setActive(account, true)}>Switch on</DropdownMenuItem>
                          : keeper !== "ts360" && <DropdownMenuItem onClick={() => setSwitchingOff(account)}>Switch off</DropdownMenuItem>}
                      </DropdownMenuContent>
                    </DropdownMenu>
                  </li>
                );
              })}</ul>
            </section>
          ))}
      </div>

      <AccountFormDialog
        key={editing?.id ?? "create"}
        open={createOpen || Boolean(editing)}
        mode={editing ? "edit" : "create"}
        account={editing ?? undefined}
        accounts={accounts}
        companyId={companyId!}
        isPending={createMutation.isPending || updateMutation.isPending}
        onOpenChange={(open) => { if (!open) { setCreateOpen(false); setEditing(null); } }}
        onCreate={async (input) => { await createMutation.mutateAsync(input); toast.success("Account added"); }}
        onUpdate={async (accountId, input) => { await updateMutation.mutateAsync({ accountId, input }); toast.success("Account saved"); }}
      />

      <AlertDialog open={Boolean(switchingOff)} onOpenChange={(open) => !open && setSwitchingOff(null)}>
        <AlertDialogContent>
          <AlertDialogHeader><AlertDialogTitle>Switch off {switchingOff?.account_name}?</AlertDialogTitle><AlertDialogDescription>Nobody can choose it for new entries. What is already in it stays in your reports, and you can switch it on again.</AlertDialogDescription></AlertDialogHeader>
          <AlertDialogFooter>
            <AlertDialogCancel disabled={updateMutation.isPending}>Cancel</AlertDialogCancel>
            <AlertDialogAction disabled={updateMutation.isPending} onClick={(event) => { event.preventDefault(); if (switchingOff) void setActive(switchingOff, false); }}>{updateMutation.isPending && <Loader2 className="mr-2 h-4 w-4 animate-spin" />}Switch off</AlertDialogAction>
          </AlertDialogFooter>
        </AlertDialogContent>
      </AlertDialog>
    </div>
  );
}
