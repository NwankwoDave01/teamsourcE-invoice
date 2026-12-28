import type { ReactNode } from "react";
import { cn } from "@/lib/utils";

export interface CrmViewTab {
  id: string;
  name: string;
  count?: number;
}

/** Ready-made views above a list. They change what the list shows, so they are toggle buttons rather than page tabs. */
export function CrmViewTabs({ label, views, activeId, onSelect, children }: {
  label: string;
  views: CrmViewTab[];
  activeId: string | null;
  onSelect: (id: string) => void;
  children?: ReactNode;
}) {
  return (
    <div className="flex min-w-0 max-w-full items-center gap-1">
      <div role="group" aria-label={label} className="relative flex min-w-0 items-center gap-1 overflow-x-auto p-0.5">
        {views.map((view) => {
          const active = view.id === activeId;
          return (
            <button
              key={view.id}
              type="button"
              aria-pressed={active}
              onClick={() => onSelect(view.id)}
              className={cn(
                "inline-flex h-9 shrink-0 items-center gap-1.5 whitespace-nowrap rounded-lg px-2.5 text-sm transition-colors focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring",
                active ? "bg-primary font-semibold text-primary-foreground" : "text-muted-foreground hover:bg-muted hover:text-foreground",
              )}
            >
              {view.name}
              {typeof view.count === "number" && <span className={cn("tabular-nums", active ? "font-normal" : "text-xs")}>{view.count}</span>}
            </button>
          );
        })}
      </div>
      {children && <div className="shrink-0">{children}</div>}
    </div>
  );
}
