import { BarChart3, CalendarDays, Kanban, LayoutList, PanelLeft, Table2, type LucideIcon } from "lucide-react";
import type { CrmListView } from "@/lib/crm/listViews";
import { cn } from "@/lib/utils";

const VIEWS: Array<{ key: CrmListView; label: string; icon: LucideIcon; word?: string }> = [
  { key: "list", label: "List view", word: "List", icon: LayoutList },
  { key: "kanban", label: "Board view", word: "Board", icon: Kanban },
  { key: "table", label: "Table view", icon: Table2 },
  { key: "chart", label: "Chart view", icon: BarChart3 },
  { key: "split", label: "Split view", icon: PanelLeft },
  { key: "calendar", label: "Calendar view", word: "Calendar", icon: CalendarDays },
];
const RECORD_VIEWS: readonly CrmListView[] = ["list", "kanban", "table", "chart", "split"];

export function CrmViewSwitcher({ value, views = RECORD_VIEWS, onChange }: { value: CrmListView; views?: readonly CrmListView[]; onChange: (next: CrmListView) => void }) {
  return (
    <div role="group" aria-label="View as" className="flex h-9 shrink-0 items-center rounded-md border border-border bg-card p-0.5">
      {VIEWS.filter((view) => views.includes(view.key)).map(({ key, label, word, icon: Icon }) => (
        <button
          key={key}
          type="button"
          aria-label={label}
          aria-pressed={value === key}
          title={label}
          onClick={() => onChange(key)}
          className={cn(
            "flex h-full items-center justify-center gap-1.5 rounded text-sm text-muted-foreground transition-colors hover:text-foreground focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring",
            word ? "px-2.5" : "w-8",
            value === key && "bg-primary/10 font-semibold text-primary hover:text-primary",
          )}
        >
          <Icon aria-hidden="true" className="h-4 w-4" />{word}
        </button>
      ))}
    </div>
  );
}
