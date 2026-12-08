import { Link, useSearchParams } from "react-router-dom";
import { AlertTriangle, Loader2 } from "lucide-react";
import { PageHeader } from "@/components/shared/PageHeader";
import { Button } from "@/components/ui/button";
import { Card } from "@/components/ui/card";
import { Table, TableBody, TableCell, TableFooter, TableHead, TableHeader, TableRow } from "@/components/ui/table";
import { useAccountingReport, useAccountingReportSettings } from "@/hooks/useAccountingReports";
import {
  ACCOUNTING_REPORTS,
  GENERAL_LEDGER_LIMIT,
  isAccountingReportId,
  sumBy,
  toAmount,
  type AccountingReportId,
  type AccountingReportRows,
  type AccountingReportView,
} from "@/lib/accounting/reports";
import { formatDate } from "@/lib/format";
import { cn } from "@/lib/utils";

type Column<R> = { key: string; label: string; numeric?: boolean; render: (row: R) => React.ReactNode; total?: (rows: R[]) => number };

function amount(value: number | string | null | undefined, decimals: number) {
  const parsed = toAmount(value);
  if (parsed === null) return "—";
  return parsed.toLocaleString("en-NG", { minimumFractionDigits: decimals, maximumFractionDigits: decimals });
}

const NOTES: Record<AccountingReportId, string> = {
  "trial-balance": "Posted journal totals per account, cumulative across all periods.",
  "profit-loss": "Cumulative posted-ledger amounts for revenue and expense accounts. This is not filtered by date or month.",
  "balance-sheet": "Cumulative posted balances for asset, liability and equity accounts.",
  "general-ledger": `Posted journal lines by account with running balance. Shows up to ${GENERAL_LEDGER_LIMIT.toLocaleString()} lines.`,
  receivables: "Open customer balances by due-date bucket, in each document's own currency.",
  payables: "Open vendor bill balances by due-date bucket, in each document's own currency.",
  inventory: "Quantity on hand and weighted average cost by product and location.",
};

const EMPTY: Record<AccountingReportId, string> = {
  "trial-balance": "No posted journal activity yet. Balances appear here once journals are posted.",
  "profit-loss": "No posted revenue or expense activity yet.",
  "balance-sheet": "No posted asset, liability or equity balances yet.",
  "general-ledger": "No posted journal lines yet.",
  receivables: "No open receivables recorded in the accounting ledger.",
  payables: "No vendor bills recorded yet.",
  inventory: "No inventory movements recorded yet, so there is no stock on hand.",
};

function columnsFor(id: AccountingReportId, d: number): Column<any>[] {
  const acct: Column<any>[] = [
    { key: "code", label: "Code", render: (r) => r.account_code },
    { key: "name", label: "Account", render: (r) => r.account_name },
    { key: "type", label: "Type", render: (r) => <span className="capitalize">{r.account_type}</span> },
  ];
  const dc: Column<any>[] = [
    { key: "dr", label: "Debits", numeric: true, render: (r) => amount(r.total_debits, d), total: (rows) => sumBy(rows, (r) => r.total_debits) },
    { key: "cr", label: "Credits", numeric: true, render: (r) => amount(r.total_credits, d), total: (rows) => sumBy(rows, (r) => r.total_credits) },
  ];
  const aging = (doc: string, party: string, date: string): Column<any>[] => [
    { key: "doc", label: "Document", render: (r) => r[doc] },
    { key: "party", label: party === "customer_name" ? "Customer" : "Vendor", render: (r) => r[party] ?? "—" },
    { key: "date", label: "Date", render: (r) => (r[date] ? formatDate(r[date]) : "—") },
    { key: "due", label: "Due", render: (r) => (r.due_date ? formatDate(r.due_date) : "—") },
    { key: "bucket", label: "Bucket", render: (r) => r.aging_bucket },
    { key: "cur", label: "Currency", render: (r) => r.currency },
    { key: "total", label: "Total", numeric: true, render: (r) => amount(r.total, d) },
    { key: "paid", label: "Paid", numeric: true, render: (r) => amount(r.amount_paid, d) },
    { key: "bal", label: "Balance due", numeric: true, render: (r) => amount(r.balance_due, d) },
  ];
  switch (id) {
    case "trial-balance":
      return [...acct, ...dc, { key: "net", label: "Net balance", numeric: true, render: (r) => amount(r.net_balance, d) }];
    case "profit-loss":
      return [...acct, ...dc, { key: "amt", label: "Amount", numeric: true, render: (r) => amount(r.period_amount, d) }];
    case "balance-sheet":
      return [...acct, ...dc, { key: "bal", label: "Balance", numeric: true, render: (r) => amount(r.balance, d) }];
    case "general-ledger":
      return [
        { key: "acct", label: "Account", render: (r) => `${r.account_code} · ${r.account_name}` },
        { key: "date", label: "Date", render: (r) => formatDate(r.journal_date) },
        { key: "jn", label: "Journal", render: (r) => <Link className="text-primary hover:underline" to={`/app/accounting/journals/${r.journal_entry_id}`}>{r.journal_number ?? "Journal"}</Link> },
        { key: "desc", label: "Description", render: (r) => r.line_description || r.journal_description || "—" },
        { key: "dr", label: "Debit", numeric: true, render: (r) => amount(r.debit, d), total: (rows) => sumBy(rows, (r) => r.debit) },
        { key: "cr", label: "Credit", numeric: true, render: (r) => amount(r.credit, d), total: (rows) => sumBy(rows, (r) => r.credit) },
        { key: "run", label: "Running balance", numeric: true, render: (r) => amount(r.running_balance, d) },
      ];
    case "receivables":
      return aging("invoice_number", "customer_name", "issue_date");
    case "payables":
      return aging("bill_number", "vendor_name", "bill_date");
    case "inventory":
      return [
        { key: "sku", label: "SKU", render: (r) => r.sku ?? "—" },
        { key: "name", label: "Product", render: (r) => r.product_name },
        { key: "loc", label: "Location", render: (r) => r.location_name ?? "—" },
        { key: "qty", label: "Qty on hand", numeric: true, render: (r) => amount(r.quantity_on_hand, 2) },
        { key: "cost", label: "Weighted avg. cost", numeric: true, render: (r) => amount(r.weighted_average_cost, d) },
      ];
  }
}

/** Rows that carry no posted activity are hidden so accounts with zero totals do not look like balances. */
function meaningfulRows(id: AccountingReportId, rows: any[]) {
  if (id === "trial-balance" || id === "profit-loss" || id === "balance-sheet") {
    return rows.filter((r) => (toAmount(r.total_debits) ?? 0) !== 0 || (toAmount(r.total_credits) ?? 0) !== 0);
  }
  if (id === "inventory") return rows.filter((r) => (toAmount(r.quantity_on_hand) ?? 0) !== 0);
  return rows;
}

export function ReportTable({ id, rows, decimals }: { id: AccountingReportId; rows: AccountingReportRows[AccountingReportView][]; decimals: number }) {
  const visible = meaningfulRows(id, rows as any[]);
  const cols = columnsFor(id, decimals);
  if (visible.length === 0) {
    return <p className="py-12 text-center text-sm text-muted-foreground" data-testid="report-empty">{EMPTY[id]}</p>;
  }
  const hasTotals = cols.some((c) => c.total) && !cols.some((c) => c.key === "cur");
  return (
    <div className="overflow-x-auto">
      <Table>
        <TableHeader>
          <TableRow>{cols.map((c) => <TableHead key={c.key} className={cn(c.numeric && "text-right")}>{c.label}</TableHead>)}</TableRow>
        </TableHeader>
        <TableBody>
          {visible.map((row, index) => (
            <TableRow key={row.journal_line_id ?? row.account_id ?? row.invoice_id ?? row.bill_id ?? `${row.product_id}-${row.location_id}-${index}`}>
              {cols.map((c) => <TableCell key={c.key} className={cn(c.numeric && "text-right tabular-nums")}>{c.render(row)}</TableCell>)}
            </TableRow>
          ))}
        </TableBody>
        {hasTotals && (
          <TableFooter>
            <TableRow>
              {cols.map((c, i) => (
                <TableCell key={c.key} className={cn(c.numeric && "text-right tabular-nums", "font-semibold")}>
                  {c.total ? amount(c.total(visible), decimals) : i === 0 ? "Total" : ""}
                </TableCell>
              ))}
            </TableRow>
          </TableFooter>
        )}
      </Table>
    </div>
  );
}

export default function AccountingReports() {
  const [params, setParams] = useSearchParams();
  const raw = params.get("report");
  const active: AccountingReportId = isAccountingReportId(raw) ? raw : "trial-balance";
  const report = ACCOUNTING_REPORTS.find((r) => r.id === active)!;
  const query = useAccountingReport(report.view);
  const settings = useAccountingReportSettings();
  const decimals = settings.data?.decimal_places ?? 2;
  const baseCurrency = settings.data?.base_currency;
  const documentCurrency = active === "receivables" || active === "payables";

  return (
    <div>
      <PageHeader title="Financial reports" description="Statements and ledgers built from posted accounting entries only." />
      <div className="space-y-4 p-6">
        <div role="tablist" aria-label="Accounting reports" className="flex flex-wrap gap-2">
          {ACCOUNTING_REPORTS.map((r) => (
            <Button
              key={r.id}
              role="tab"
              aria-selected={r.id === active}
              variant={r.id === active ? "default" : "outline"}
              size="sm"
              onClick={() => setParams((prev) => { const next = new URLSearchParams(prev); next.set("report", r.id); return next; })}
            >
              {r.label}
            </Button>
          ))}
        </div>
        <Card className="p-5 shadow-elegant-sm">
          <div className="mb-4">
            <h2 className="text-base font-semibold">{report.label}</h2>
            <p className="text-xs text-muted-foreground">
              {NOTES[active]}
              {!documentCurrency && active !== "inventory" && baseCurrency ? ` Amounts in ${baseCurrency} (company base currency).` : ""}
            </p>
          </div>
          {query.isLoading ? (
            <div className="flex items-center justify-center py-12 text-sm text-muted-foreground"><Loader2 className="mr-2 h-4 w-4 animate-spin" />Loading report…</div>
          ) : query.isError ? (
            <div role="alert" className="flex flex-col items-center gap-3 py-12 text-center text-sm">
              <AlertTriangle className="h-5 w-5 text-destructive" />
              <p className="text-destructive">This report could not be loaded. No figures are shown.</p>
              <Button variant="outline" size="sm" onClick={() => void query.refetch()}>Retry</Button>
            </div>
          ) : (
            <ReportTable id={active} rows={query.data ?? []} decimals={decimals} />
          )}
        </Card>
      </div>
    </div>
  );
}
