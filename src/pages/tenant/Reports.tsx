import { Download, Loader2 } from "lucide-react";
import { PageHeader } from "@/components/shared/PageHeader";
import { Button } from "@/components/ui/button";
import { Card } from "@/components/ui/card";
import { LoadError, RefreshFailedNotice } from "@/components/shared/LoadError";
import { useInvoices } from "@/hooks/useCompanyData";
import { formatNGN } from "@/lib/format";
import { Link } from "react-router-dom";
import { useAccountingSwitch } from "@/hooks/useAccountingSwitch";
import { useAuth } from "@/contexts/AuthContext";
import { canAccessAccounting } from "@/hooks/useAccountingReports";
import { downloadCsv, generateCsv } from "@/lib/csvExport";

export default function Reports() {
  const { data: loadedInvoices, isLoading, isError, isFetching, refetch } = useInvoices();
  const invoices = loadedInvoices ?? [];
  const loadFailed = isError && !loadedInvoices;
  const { roles } = useAuth();
  const { on: accountingOn } = useAccountingSwitch();

  // Last 6 months revenue trend (Confirmed/Signed only)
  const now = new Date();
  const months: string[] = [];
  const monthPeriods: string[] = [];
  const series: number[] = [];
  for (let i = 5; i >= 0; i--) {
    const d = new Date(now.getFullYear(), now.getMonth() - i, 1);
    months.push(d.toLocaleString("en-GB", { month: "short" }));
    monthPeriods.push(d.toLocaleString("en-GB", { month: "short", year: "numeric" }));
    const total = invoices
      .filter((inv) => {
        const issue = new Date(inv.issue_date);
        return (
          ["Confirmed", "Signed"].includes(inv.status) &&
          issue.getFullYear() === d.getFullYear() &&
          issue.getMonth() === d.getMonth()
        );
      })
      .reduce((s, inv) => s + Number(inv.total), 0);
    series.push(total);
  }
  const max = Math.max(...series, 1);

  const byCustomer = invoices.reduce<Record<string, number>>((acc, i) => {
    acc[i.customer_name] = (acc[i.customer_name] ?? 0) + Number(i.total);
    return acc;
  }, {});
  const top = Object.entries(byCustomer).sort((a, b) => b[1] - a[1]).slice(0, 6);
  const topMax = top[0]?.[1] ?? 1;

  // Status mix percentages
  const total = invoices.length || 1;
  const pct = (statuses: string[]) =>
    Math.round((invoices.filter((i) => statuses.includes(i.status)).length / total) * 100);
  const statusMix = [
    { label: "Confirmed", statuses: ["Confirmed"], tone: "success" as const },
    { label: "Signed / Validated", statuses: ["Signed", "Validated"], tone: "info" as const },
    { label: "Submitted", statuses: ["Submitted", "Ready"], tone: "info" as const },
    { label: "In Review / Approved", statuses: ["In Review", "Approved"], tone: "warning" as const },
    { label: "Draft", statuses: ["Draft"], tone: "muted" as const },
  ].map(({ label, statuses, tone }) => ({ label, pct: pct(statuses), tone }));

  // VAT summary (current month)
  const monthInvoices = invoices.filter((i) => {
    const issue = new Date(i.issue_date);
    return issue.getFullYear() === now.getFullYear() && issue.getMonth() === now.getMonth();
  });
  const taxableSales = monthInvoices.reduce((s, i) => s + Number(i.subtotal), 0);
  const vat = monthInvoices.reduce((s, i) => s + Number(i.tax), 0);

  const handleExport = () => {
    const reportRows: unknown[][] = [
      ...series.map((value, index) => [
        "Revenue trend",
        "Confirmed/Signed revenue",
        monthPeriods[index],
        value,
        "NGN",
      ]),
      ...statusMix.map(({ label, pct: percentage }) => [
        "Status mix",
        label,
        "All invoices",
        percentage,
        "%",
      ]),
      ...top.map(([name, amount]) => ["Top customers", name, "All invoices", amount, "NGN"]),
      ["Invoice tax (as invoiced)", "Invoice subtotals", monthPeriods[5], taxableSales, "NGN"],
      ["Invoice tax (as invoiced)", "VAT on invoices", monthPeriods[5], vat, "NGN"],
    ];
    const csv = generateCsv(
      ["Report section", "Item", "Period", "Value", "Unit"],
      reportRows,
    );
    const dateStr = new Date().toISOString().slice(0, 10);
    downloadCsv(csv, `reports-${dateStr}.csv`);
  };

  return (
    <div>
      <PageHeader
        title="Invoice reports"
        description="Invoice and compliance analytics based on invoice records, not posted accounting entries."
        actions={
          <>
            <span className="mr-1 text-sm text-muted-foreground">Trend covers the last 6 months</span>
            <Button
              variant="outline"
              size="sm"
              className="gap-1.5"
              onClick={handleExport}
              disabled={isLoading || loadFailed}
            >
              <Download className="h-4 w-4" />Export
            </Button>
          </>
        }
      />

      {isLoading ? (
        <div className="flex items-center justify-center py-24 text-muted-foreground">
          <Loader2 className="mr-2 h-4 w-4 animate-spin" /> Loading reports…
        </div>
      ) : loadFailed ? (
        <LoadError subject="invoice reports" onRetry={() => void refetch()} retrying={isFetching} />
      ) : (
      <>
      {isError && <RefreshFailedNotice subject="invoice reports" onRetry={() => void refetch()} retrying={isFetching} className="mx-4 mt-4 md:mx-8" />}
      {canAccessAccounting(roles) && accountingOn && (
        <p className="mx-6 mt-6 rounded-md border border-border bg-muted/40 p-3 text-xs text-muted-foreground">
          Signed or confirmed invoices are not the same as posted accounting entries. For statements and ledgers, open{" "}
          <Link to="/app/accounting/reports" className="font-medium text-primary hover:underline">Financial reports</Link>.
        </p>
      )}
      <div className="grid gap-6 p-6 lg:grid-cols-3">
        <Card className="lg:col-span-2 p-5 shadow-elegant-sm">
          <h3 className="text-base font-semibold">Revenue trend</h3>
          <p className="mb-6 text-xs text-muted-foreground">Confirmed invoices, monthly</p>
          <div className="flex h-56 items-end gap-4 px-2">
            {series.map((v, i) => (
              <div key={i} className="flex flex-1 flex-col items-center gap-2">
                <div className="flex w-full flex-1 items-end">
                  <div
                    className="w-full rounded-t-md bg-gradient-primary transition-all hover:opacity-90"
                    style={{ height: `${Math.max((v / max) * 100, v > 0 ? 4 : 0)}%` }}
                    title={formatNGN(v)}
                  />
                </div>
                <span className="text-xs text-muted-foreground">{months[i]}</span>
              </div>
            ))}
          </div>
        </Card>

        <Card className="p-5 shadow-elegant-sm">
          <h3 className="text-base font-semibold">Status mix</h3>
          <p className="mb-4 text-xs text-muted-foreground">Current pipeline</p>
          <div className="space-y-3 text-sm">
            {statusMix.map(({ label, pct: percentage, tone }) => (
              <Mix key={label} label={label} pct={percentage} tone={tone} />
            ))}
          </div>
        </Card>

        <Card className="lg:col-span-2 p-5 shadow-elegant-sm">
          <h3 className="text-base font-semibold">Top customers</h3>
          <p className="mb-4 text-xs text-muted-foreground">By invoiced amount</p>
          {top.length === 0 ? (
            <p className="py-8 text-center text-sm text-muted-foreground">No invoiced customers yet.</p>
          ) : (
          <div className="space-y-3">
            {top.map(([name, amt]) => (
              <div key={name} className="flex items-center gap-3">
                <span className="w-40 shrink-0 truncate text-sm">{name}</span>
                <div className="relative h-2 flex-1 overflow-hidden rounded-full bg-muted">
                  <div className="h-full rounded-full bg-primary" style={{ width: `${(amt / topMax) * 100}%` }} />
                </div>
                <span className="w-32 text-right text-sm tabular-nums font-medium">{formatNGN(amt)}</span>
              </div>
            ))}
          </div>
          )}
        </Card>

        <Card className="p-5 shadow-elegant-sm">
          <h3 className="text-base font-semibold">Invoice tax summary</h3>
          <p className="mb-4 text-xs text-muted-foreground">
            VAT collected ({now.toLocaleString("en-GB", { month: "short" })})
          </p>
          <div className="space-y-3 text-sm">
            <Row label="Invoice subtotals" value={formatNGN(taxableSales)} />
            <Row label="VAT on invoices" value={formatNGN(vat)} bold />
            <p className="pt-2 text-xs text-muted-foreground">Totals as recorded on invoices this month. Not a tax return or remittance figure.</p>
          </div>
        </Card>
      </div>
      </>
      )}
    </div>
  );
}

function Mix({ label, pct, tone }: { label: string; pct: number; tone: "success" | "info" | "warning" | "muted" }) {
  const color = { success: "bg-success", info: "bg-info", warning: "bg-warning", muted: "bg-muted-foreground/40" }[tone];
  return (
    <div>
      <div className="mb-1 flex items-center justify-between text-xs">
        <span className="text-muted-foreground">{label}</span>
        <span className="font-medium tabular-nums">{pct}%</span>
      </div>
      <div className="h-1.5 overflow-hidden rounded-full bg-muted">
        <div className={`h-full rounded-full ${color}`} style={{ width: `${pct}%` }} />
      </div>
    </div>
  );
}

function Row({ label, value, bold }: { label: string; value: string; bold?: boolean }) {
  return (
    <div className="flex items-center justify-between">
      <span className={bold ? "font-medium" : "text-muted-foreground"}>{label}</span>
      <span className={`tabular-nums ${bold ? "font-semibold" : ""}`}>{value}</span>
    </div>
  );
}
