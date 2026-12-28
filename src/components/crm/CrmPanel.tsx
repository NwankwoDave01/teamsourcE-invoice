import type { ReactNode } from "react";
import { CountUp } from "@/components/home/CountUp";
import { cn } from "@/lib/utils";

export interface CrmPanelTile {
  key: string;
  label: string;
  count: number;
  hint: string;
  /** Tailwind class for the dot. */
  dot: string;
  active: boolean;
  onClick: () => void;
}

/** The blue panel above a CRM list: how many records sit where, and what needs doing first. Tiles show just those records. */
export function CrmPanel({ title, tiles, children }: { title: ReactNode; tiles: CrmPanelTile[]; children?: ReactNode }) {
  return (
    <section aria-label="At a glance" className="panel-in grid gap-4 rounded-2xl bg-gradient-brand p-4 text-white shadow-elegant-lg sm:px-5 lg:grid-cols-[minmax(0,2.1fr)_minmax(0,1fr)] lg:gap-6">
      <div className="min-w-0">
        <div className="text-sm text-white/90">{title}</div>
        <div className={cn("mt-2.5 grid grid-cols-2 gap-2.5", tiles.length === 3 ? "sm:grid-cols-3" : "sm:grid-cols-4")}>
          {tiles.map((tile) => (
            <button key={tile.key} type="button" aria-pressed={tile.active} disabled={tile.count === 0 && !tile.active} onClick={tile.onClick}
              className={cn("flex min-w-0 flex-col items-stretch justify-start rounded-xl px-3.5 py-2.5 text-left transition duration-200 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-white",
                tile.active ? "bg-white text-foreground shadow-elegant-md" : "bg-white/10 enabled:hover:-translate-y-0.5 enabled:hover:bg-white/20")}>
              <span className="flex items-center gap-2 text-sm"><i aria-hidden className={cn("h-2 w-2 shrink-0 rounded-full", tile.dot)} /><span className="truncate">{tile.label}</span></span>
              <span className="mt-0.5 block text-xl font-semibold tabular-nums"><CountUp value={tile.count} format={(value) => String(Math.round(value))} /></span>
              <span className={cn("block text-xs", tile.active ? "text-muted-foreground" : "text-white/90")}>{tile.hint}</span>
            </button>
          ))}
        </div>
      </div>
      {children && <div className="min-w-0 rounded-xl bg-white/10 p-4 text-sm">{children}</div>}
    </section>
  );
}
