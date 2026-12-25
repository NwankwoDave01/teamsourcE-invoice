import type { ReactNode } from "react";
import { PageAction } from "@/components/shared/PageHeader";
import { cn } from "@/lib/utils";

export interface CrmViewTab {
  id: string;
  name: string;
  count?: number;
}

/** Ready-made views above a list. They change what the list shows, so they are toggle buttons rather than page tabs. */
export function CrmViewTabs({ label, views, activeId, onSelect, children, action }: {
  label: string;
  views: CrmViewTab[];
  activeId: string | null;
  onSelect: (id: string) => void;
  children?: ReactNode;
  /** The page's main button, at the right end of the row. */
  action?: ReactNode;
}) {
  return (
    <div className="flex items-end gap-2 border-b border-border">
      <div role="group" aria-label={label} className="relative flex min-w-0 items-center gap-1 overflow-x-auto">
        {views.map((view) => {
          const active = view.id === activeId;
          return (
            <button
              key={view.id}
              type="button"
              aria-pressed={active}
              onClick={() => onSelect(view.id)}
              className={cn(
                "inline-flex shrink-0 items-center gap-1.5 border-b-2 border-transparent px-3 py-2 text-sm text-muted-foreground transition-colors hover:text-foreground focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-inset focus-visible:ring-ring",
                active && "border-primary font-medium text-primary",
              )}
            >
              {view.name}
              {typeof view.count === "number" && <span className="rounded-full bg-muted px-1.5 text-[11px] tabular-nums text-muted-foreground">{view.count}</span>}
            </button>
          );
        })}
      </div>
      {children && <div className="shrink-0 pb-1">{children}</div>}
      <PageAction>{action && <div className="ml-auto shrink-0 pb-1.5">{action}</div>}</PageAction>
    </div>
  );
}
