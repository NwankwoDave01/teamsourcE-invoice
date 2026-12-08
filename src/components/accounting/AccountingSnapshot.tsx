import { Link } from "react-router-dom";
import { AlertTriangle, ArrowUpRight, BookOpen } from "lucide-react";
import { Button } from "@/components/ui/button";
import { Card } from "@/components/ui/card";
import { Skeleton } from "@/components/ui/skeleton";
import { useAccountingReport, useAccountingReportSettings } from "@/hooks/useAccountingReports";
import { balancesByCurrency, hasPostedActivity, sumByAccountType } from "@/lib/accounting/reports";

function fmt(n: number, decimals: number) {
  return n.toLocaleString("en-NG", { minimumFractionDigits: decimals, maximumFractionDigits: decimals });
}

export function AccountingSnapshot() {
  const tb = useAccountingReport("accounting_trial_balance");
  const pl = useAccountingReport("accounting_profit_and_loss");
  const bs = useAccountingReport("accounting_balance_sheet");
  const ar = useAccountingReport("accounting_receivables_aging");
  const ap = useAccountingReport("accounting_payables_aging");
  const settings = useAccountingReportSettings();
  const d = settings.data?.decimal_places ?? 2;
  const base = settings.data?.base_currency ?? "";
  const queries = [tb, pl, bs, ar, ap];
  const loading = queries.some((q) => q.isLoading);
  const failed = queries.some((q) => q.isError);

  let body: React.ReactNode;
  if (loading) body = <div className="grid gap-3 sm:grid-cols-4">{[0, 1, 2, 3].map((i) => <Skeleton key={i} className="h-16" />)}</div>;
  else if (failed) body = <p role="alert" className="flex items-center gap-2 text-sm text-destructive"><AlertTriangle className="h-4 w-4" />Accounting figures could not be loaded. No balances are shown.</p>;
  else if (!hasPostedActivity(tb.data ?? [])) {
    body = (
      <div data-testid="accounting-no-posted" className="flex flex-col gap-3 rounded-md border border-dashed border-border p-4 text-sm sm:flex-row sm:items-center sm:justify-between">
        <div>
          <p className="font-medium">No posted transactions yet</p>
          <p className="text-muted-foreground">Accounting balances appear once journals are posted. Invoice totals above are not accounting figures.</p>
        </div>
        <Button asChild size="sm" variant="outline"><Link to="/app/accounting/journals">Journal entries</Link></Button>
      </div>
    );
  } else {
    const revenue = sumByAccountType(pl.data ?? [], "revenue", (r) => r.period_amount);
    const expenses = sumByAccountType(pl.data ?? [], "expense", (r) => r.period_amount);
    const assets = sumByAccountType(bs.data ?? [], "asset", (r) => r.balance);
    const liabilities = sumByAccountType(bs.data ?? [], "liability", (r) => r.balance);
    const arTotals = balancesByCurrency(ar.data ?? []);
    const apTotals = balancesByCurrency(ap.data ?? []);
    const tiles: Array<[string, string]> = [
      ["Revenue (posted)", `${base} ${fmt(revenue, d)}`],
      ["Expenses (posted)", `${base} ${fmt(expenses, d)}`],
      ["Total assets", `${base} ${fmt(assets, d)}`],
      ["Total liabilities", `${base} ${fmt(liabilities, d)}`],
      ["Receivables open", arTotals.length ? arTotals.map((t) => `${t.currency} ${fmt(t.total, d)}`).join(" · ") : "None open"],
      ["Payables open", apTotals.length ? apTotals.map((t) => `${t.currency} ${fmt(t.total, d)}`).join(" · ") : "None open"],
    ];
    body = (
      <div className="grid gap-3 sm:grid-cols-2 xl:grid-cols-3">
        {tiles.map(([label, value]) => (
          <div key={label} className="rounded-md border border-border p-3">
            <p className="text-xs text-muted-foreground">{label}</p>
            <p className="mt-1 text-sm font-semibold tabular-nums">{value}</p>
          </div>
        ))}
      </div>
    );
  }

  return (
    <Card className="p-5 shadow-elegant-sm sm:p-6">
      <div className="mb-4 flex items-start justify-between gap-3">
        <div>
          <h2 className="flex items-center gap-2 text-base font-semibold"><BookOpen className="h-4 w-4" />Accounting snapshot</h2>
          <p className="mt-1 text-xs text-muted-foreground">Cumulative posted-ledger figures only</p>
        </div>
        <Button variant="ghost" size="sm" asChild>
          <Link to="/app/accounting/reports" className="gap-1 text-xs">Financial reports <ArrowUpRight className="h-3.5 w-3.5" /></Link>
        </Button>
      </div>
      {body}
    </Card>
  );
}
