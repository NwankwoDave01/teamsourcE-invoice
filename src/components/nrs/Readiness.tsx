import type { ReactNode } from "react";
import { CircleAlert, CircleCheck } from "lucide-react";
import { CountUp } from "@/components/home/CountUp";
import { Card } from "@/components/ui/card";
import type { ReadyRow } from "@/lib/nrs/readiness";
import { cn } from "@/lib/utils";

export const NrsLogo = () => <img src="/images/trust/nrs-official-wide.webp" width={542} height={152} alt="Nigeria Revenue Service" className="mb-4 h-8 w-auto dark:rounded dark:bg-white dark:p-1" />;

/** `gap` is what is missing, from customerGap or productGap. */
export function ReadyPill({ gap }: { gap: string | null }) {
  return (
    <span className={cn("inline-flex items-center gap-1.5 whitespace-nowrap rounded-full px-2.5 py-0.5 text-xs font-medium align-middle",
      gap ? "bg-warning/15 text-amber-800 dark:text-amber-300" : "bg-success/10 text-success")}>
      <span aria-hidden className="h-1.5 w-1.5 rounded-full bg-current" />
      {gap ?? "Ready for NRS"}
    </span>
  );
}

export function CheckList({ rows }: { rows: readonly ReadyRow[] }) {
  return (
    <ul className="space-y-2.5 text-sm">
      {rows.map((row) => (
        <li key={row.label} className="flex items-center gap-2.5">
          {row.ok ? <CircleCheck aria-hidden className="h-4 w-4 shrink-0 text-success" /> : <CircleAlert aria-hidden className="h-4 w-4 shrink-0 text-amber-700 dark:text-amber-400" />}
          <span className={cn(!row.ok && "font-medium")}>{row.label}<span className="sr-only">{row.ok ? ", done" : ", needed"}</span></span>
        </li>
      ))}
    </ul>
  );
}

export function ReadyCard({ rows, note }: { rows: readonly ReadyRow[]; note: (ready: boolean) => ReactNode }) {
  const done = rows.filter((row) => row.ok).length;
  const ready = done === rows.length;
  return (
    <Card className="p-6 shadow-elegant-sm">
      <NrsLogo />
      <div className="mb-3 flex items-baseline justify-between gap-3">
        <h2 aria-live="polite" className="font-semibold">{ready ? "Ready for NRS" : done > rows.length / 2 ? "Almost ready for NRS" : "Needed for NRS"}</h2>
        <span className="whitespace-nowrap text-sm text-muted-foreground">{done} of {rows.length}</span>
      </div>
      <div aria-hidden className="mb-4 flex gap-1">
        {rows.map((row) => <i key={row.label} className={cn("h-2 flex-1 rounded-full transition-colors duration-500", row.ok ? "bg-success" : "bg-warning")} />)}
      </div>
      <CheckList rows={rows} />
      <p className="mt-4 text-sm text-muted-foreground">{note(ready)}</p>
    </Card>
  );
}

const TICKS = 60;
export type ReadyFilter = "ready" | "missing";

/** The blue panel at the top of Customers and Products. Its two figures filter the list below. */
export function ReadyPanel({ title, ready, missing, noun, filter, onFilter, side, children }: {
  title: string; ready: number; missing: number; noun: [one: string, many: string];
  filter: ReadyFilter | null; onFilter: (filter: ReadyFilter | null) => void; side: string; children: ReactNode;
}) {
  const total = ready + missing;
  const share = Math.round((ready / Math.max(total, 1)) * TICKS);
  // Neither side disappears while it still has something in it.
  const readyTicks = ready && missing ? Math.min(TICKS - 1, Math.max(1, share)) : share;
  const tiles = [
    { key: "ready" as const, label: "Ready for NRS", count: ready, dot: "bg-white", activeDot: "bg-primary" },
    { key: "missing" as const, label: "Need details", count: missing, dot: "bg-amber-300", activeDot: "bg-amber-400" },
  ];
  return (
    <section aria-label={title} className="panel-in grid gap-6 rounded-2xl bg-gradient-brand p-5 text-white shadow-elegant-lg sm:p-6 xl:grid-cols-[minmax(0,1.15fr)_minmax(0,1fr)] xl:gap-10">
      <div className="flex min-w-0 flex-col justify-between gap-5">
        <div>
          <p className="text-sm text-white/90">{title}</p>
          <div aria-hidden className="mt-3 flex h-10 items-stretch gap-[3px]">
            {Array.from({ length: TICKS }, (_, tick) => {
              const isReady = tick < readyTicks;
              return <i key={tick} style={{ animationDelay: `${tick * 12}ms` }} className={cn("bar-in min-w-0 flex-1 rounded-full transition-opacity duration-300", isReady ? "bg-white" : "bg-amber-300", filter && (filter === "ready") !== isReady && "opacity-30")} />;
            })}
          </div>
        </div>
        <div className="grid grid-cols-2 gap-2">
          {tiles.map((tile) => {
            const active = filter === tile.key;
            return (
              <button key={tile.key} type="button" aria-pressed={active} disabled={tile.count === 0 && !active} onClick={() => onFilter(active ? null : tile.key)}
                className={cn("rounded-xl px-4 py-3 text-left transition duration-200 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-white",
                  active ? "bg-white text-foreground shadow-elegant-md" : "bg-white/10 enabled:hover:-translate-y-0.5 enabled:hover:bg-white/20")}>
                <span className="flex items-center gap-2 text-sm"><i aria-hidden className={cn("h-2.5 w-2.5 shrink-0 rounded-full", active ? tile.activeDot : tile.dot)} />{tile.label}</span>
                <span className="mt-1 block text-xl font-semibold"><CountUp value={tile.count} format={(value) => String(Math.round(value))} /> <span className={cn("text-sm font-normal", active ? "text-muted-foreground" : "text-white/90")}>{tile.count === 1 ? noun[0] : noun[1]}</span></span>
              </button>
            );
          })}
        </div>
      </div>
      <div className="min-w-0"><p className="mb-3 text-sm">{side}</p>{children}</div>
    </section>
  );
}

/** Up to three named amounts, longest first. */
export function TopBars({ rows, format, empty }: { rows: readonly { id: string; name: string; value: number }[]; format: (value: number) => string; empty: string }) {
  if (!rows.length) return <p className="text-sm text-white/90">{empty}</p>;
  return (
    <ul className="space-y-2.5">
      {rows.map((row, index) => (
        <li key={row.id} className="text-sm">
          <span className="flex justify-between gap-4"><span className="truncate" title={row.name}>{row.name}</span><span className="font-semibold tabular-nums"><CountUp value={row.value} format={(value) => format(Math.round(value * 100) / 100)} /></span></span>
          <span aria-hidden className="mt-1.5 block h-2 overflow-hidden rounded-full bg-white/20">
            <i className="grow-in block h-2 rounded-full bg-white" style={{ width: `${(row.value / rows[0].value) * 100}%`, animationDelay: `${index * 90}ms` }} />
          </span>
        </li>
      ))}
    </ul>
  );
}
