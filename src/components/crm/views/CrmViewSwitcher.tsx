import { BarChart3, Kanban, LayoutList, PanelLeft, Table2, type LucideIcon } from "lucide-react";
import type { CrmListView } from "@/lib/crm/listViews";
import { cn } from "@/lib/utils";

const VIEWS: Array<{ key: CrmListView; label: string; icon: LucideIcon }> = [
  { key: "list", label: "List view", icon: LayoutList },
  { key: "kanban", label: "Kanban view", icon: Kanban },
  { key: "table", label: "Table view", icon: Table2 },
  { key: "chart", label: "Chart view", icon: BarChart3 },
  { key: "split", label: "Split view", icon: PanelLeft },
];

export function CrmViewSwitcher({ value, onChange }: { value: CrmListView; onChange: (next: CrmListView) => void }) {
  return (
    <div role="group" aria-label="View as" className="flex h-9 shrink-0 items-center rounded-md border border-border bg-card p-0.5">
      {VIEWS.map(({ key, label, icon: Icon }) => (
        <button
          key={key}
          type="button"
          aria-label={label}
          aria-pressed={value === key}
          title={label}
          onClick={() => onChange(key)}
          className={cn(
            "flex h-full w-8 items-center justify-center rounded text-muted-foreground transition-colors hover:text-foreground focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring",
            value === key && "bg-primary/10 text-primary hover:text-primary",
          )}
        >
          <Icon aria-hidden="true" className="h-4 w-4" />
        </button>
      ))}
    </div>
  );
}
