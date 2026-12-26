import { useEffect, useRef, type ReactNode } from "react";
import { cn } from "@/lib/utils";
import { CrmPreviewInlineContext } from "./crmPreviewMode";

export interface CrmSplitItem {
  id: string;
  title: string;
  subtitle?: string | null;
  badge?: ReactNode;
}

/** Records on the left, the chosen one open on the right. */
export function CrmSplitView({ label, items, selectedId, onSelect, children }: {
  label: string;
  items: CrmSplitItem[];
  selectedId: string | null;
  onSelect: (id: string) => void;
  /** A record preview, which shows here in place of its side panel. */
  children: ReactNode;
}) {
  const listRef = useRef<HTMLUListElement>(null);
  const detailRef = useRef<HTMLDivElement>(null);
  useEffect(() => { if (detailRef.current) detailRef.current.scrollTop = 0; }, [selectedId]);
  const step = (by: number) => {
    const next = items[items.findIndex((item) => item.id === selectedId) + by];
    if (!next) return;
    onSelect(next.id);
    listRef.current?.querySelector<HTMLElement>(`[data-id="${next.id}"]`)?.focus();
  };
  return (
    <div className="grid lg:h-[calc(100svh-15.5rem)] lg:min-h-80 lg:grid-cols-[300px_minmax(0,1fr)]">
      <ul
        ref={listRef}
        aria-label={label}
        className="relative max-h-72 divide-y divide-border overflow-y-auto border-b border-border lg:max-h-none lg:border-b-0 lg:border-r"
        onKeyDown={(event) => {
          if (event.key !== "ArrowDown" && event.key !== "ArrowUp") return;
          event.preventDefault();
          step(event.key === "ArrowDown" ? 1 : -1);
        }}
      >
        {items.map((item) => {
          const active = item.id === selectedId;
          return (
            <li key={item.id}>
              <button
                type="button"
                data-id={item.id}
                aria-current={active || undefined}
                onClick={() => onSelect(item.id)}
                className={cn("flex w-full items-start justify-between gap-2 border-l-2 border-transparent px-4 py-2.5 text-left hover:bg-muted/40 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-inset focus-visible:ring-ring", active && "border-primary bg-primary/5")}
              >
                <span className="min-w-0">
                  <span className={cn("block truncate text-sm font-medium", active && "text-primary")}>{item.title}</span>
                  {item.subtitle && <span className="mt-0.5 block truncate text-xs text-muted-foreground">{item.subtitle}</span>}
                </span>
                {item.badge && <span className="shrink-0">{item.badge}</span>}
              </button>
            </li>
          );
        })}
      </ul>
      <div ref={detailRef} className="relative min-w-0 overflow-y-auto">
        <CrmPreviewInlineContext.Provider value={true}>{children}</CrmPreviewInlineContext.Provider>
      </div>
    </div>
  );
}
