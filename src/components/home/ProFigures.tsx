import { Handshake, PhoneCall, TrendingUp, type LucideIcon } from "lucide-react";
import { Link } from "react-router-dom";
import { CARD, IconTile } from "@/components/accounting/AccountingLook";
import { CountUp } from "@/components/home/CountUp";
import { ProTag } from "@/components/plan/ProTag";
import { Skeleton } from "@/components/ui/skeleton";
import { useAuth } from "@/contexts/AuthContext";
import { useChartOfAccounts } from "@/hooks/useAccountingChartOfAccounts";
import { useAccountingSettings } from "@/hooks/useAccountingOperations";
import { useCrmDealPipelineMetrics } from "@/hooks/useCrmMetrics";
import { useCrmMyFollowUps } from "@/hooks/useCrmReminders";
import { useLedger } from "@/hooks/useLedger";
import { usePlan } from "@/hooks/usePlan";
import { isoDay, periodRange } from "@/lib/accounting/calendar";
import { profitAndLoss } from "@/lib/accounting/ledger";
import { money, type Hue } from "@/lib/accounting/words";
import { cn } from "@/lib/utils";

const TILE = cn(CARD, "flex min-w-0 items-center gap-4 p-4 transition-colors hover:border-primary/40 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring sm:p-5");
type Query = { isLoading: boolean; isError: boolean };

function Tile({ to, icon, hue, label, query, value, format, note }: { to: string; icon: LucideIcon; hue: Hue; label: string; query: Query; value: number; format: (value: number) => string; note: string }) {
  return (
    <Link to={to} className={TILE}>
      <IconTile icon={icon} hue={hue} large />
      <span className="min-w-0 text-sm text-muted-foreground">
        <span className="block">{label}</span>
        {query.isLoading ? <Skeleton className="my-1 h-7 w-28" /> : query.isError ? <span className="block py-1">Couldn’t be loaded</span>
          : <><CountUp value={value} format={format} className="block break-words text-xl font-bold tabular-nums text-foreground" /><span className="block">{note}</span></>}
      </span>
    </Link>
  );
}

function Profit() {
  const ledger = useLedger();
  const chart = useChartOfAccounts();
  const settings = useAccountingSettings();
  const all = [ledger, chart, settings];
  const result = ledger.data && chart.data ? profitAndLoss(ledger.data, chart.data, periodRange("month", [], isoDay(new Date()))) : null;
  const profit = result?.profit ?? 0;
  const currency = settings.data?.base_currency ?? "NGN";
  return <Tile to="/app/accounting" icon={TrendingUp} hue="green" label={profit < 0 ? "Loss this month" : "Profit this month"} value={Math.abs(profit)} format={(value) => money(value, currency)}
    query={{ isLoading: all.some((query) => query.isLoading), isError: all.some((query) => query.isError) }}
    note={!result?.totalEarned ? "Nothing earned yet this month" : profit > 0 ? `${money(Math.round((profit / result.totalEarned) * 100), currency)} kept of every ${money(100, currency)}` : "You spent more than you earned"} />;
}

function Deals() {
  const query = useCrmDealPipelineMetrics();
  const open = (query.data ?? []).filter((row) => !row.is_won && !row.is_lost);
  const naira = open.filter((row) => (row.currency || "NGN").toUpperCase() === "NGN");
  const sum = (key: "total_amount" | "weighted_amount") => naira.reduce((total, row) => total + Number(row[key]), 0);
  const count = open.reduce((total, row) => total + Number(row.deal_count), 0);
  return <Tile to="/app/crm/deals" icon={Handshake} hue="violet" label="Open deals" query={query} value={sum("total_amount")} format={(value) => money(value, "NGN")}
    note={count === 0 ? "No open deals yet" : `${count} ${count === 1 ? "deal" : "deals"}, ${money(Math.round(sum("weighted_amount")), "NGN")} likely to be won`} />;
}

function FollowUps() {
  const query = useCrmMyFollowUps(true);
  const now = new Date().toISOString();
  const late = (query.data?.items ?? []).filter((item) => new Date(item.due).toISOString() < now);
  return <Tile to="/app/crm/activities" icon={PhoneCall} hue="orange" label="Your follow-ups late" query={query} value={late.length}
    format={(value) => `${Math.round(value)}${query.data?.hasMore && late.length === query.data.items.length ? "+" : ""}`}
    note={late.length === 0 ? "You are up to date" : `Longest wait: ${late[0].title}`} />;
}

const LOCKED: { to: string; icon: LucideIcon; hue: Hue; label: string; line: string; money?: boolean }[] = [
  { to: "/app/accounting", icon: TrendingUp, hue: "green", label: "Profit this month", line: "See if you made money", money: true },
  { to: "/app/crm/deals", icon: Handshake, hue: "violet", label: "Open deals", line: "See what is about to be won" },
  { to: "/app/crm/activities", icon: PhoneCall, hue: "orange", label: "Follow-ups late", line: "See who to call today" },
];

/** Profit, deals and follow-ups under the money panel. On Basic the same places say what Pro would show there, never a figure. */
export function ProFigures({ accountingOn }: { accountingOn: boolean }) {
  const { pro, locked } = usePlan();
  const { roles } = useAuth();
  const seesAccounts = roles.includes("company_admin") || roles.includes("finance_officer");
  if (locked) {
    return (
      <section aria-label="Part of Pro" className="grid gap-4 md:grid-cols-3">
        {LOCKED.filter((item) => !item.money || seesAccounts).map((item) => (
          <Link key={item.to} to={item.to} className={TILE}>
            <IconTile icon={item.icon} hue={item.hue} large />
            <span className="min-w-0 text-sm"><span className="flex items-center gap-2 font-semibold">{item.label}<ProTag /></span><span className="block text-muted-foreground">{item.line}</span></span>
          </Link>
        ))}
      </section>
    );
  }
  if (!pro) return null;
  return (
    <section aria-label="Sales and accounts" className={cn("grid gap-4", accountingOn ? "md:grid-cols-3" : "md:grid-cols-2")}>
      {accountingOn && <Profit />}<Deals /><FollowUps />
    </section>
  );
}
