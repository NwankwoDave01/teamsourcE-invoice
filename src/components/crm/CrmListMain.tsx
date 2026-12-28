import { useEffect, useMemo, useState, type ReactNode } from "react";
import { CrmFilterDockContext } from "@/components/crm/crmFilterDock";
import { cn } from "@/lib/utils";

const DOCK_MIN_WIDTH = 1280;

function readPreference(key: string): boolean | null {
  try {
    const saved = localStorage.getItem(key);
    return saved === null ? null : saved === "open";
  } catch {
    return null;
  }
}

/** A CRM list page: toolbar on top, then the filter panel beside the records on wide screens. */
export function CrmListMain({ listKey, openFrom = 1440, joined = true, toolbar, before, children }: {
  /** Remembers whether the filter panel is open, per list. */
  listKey: string;
  /** Screen width from which the panel starts open. Use a higher one for wide tables. */
  openFrom?: number;
  before?: ReactNode;
  /** One card holds the toolbar and the records. Boards and charts sit on the page instead. */
  joined?: boolean;
  toolbar: ReactNode;
  children: ReactNode;
}) {
  const storageKey = `tsflow-crm-filters:${listKey}`;
  const [width, setWidth] = useState(() => window.innerWidth);
  const [choice, setChoice] = useState<{ key: string; open: boolean } | null>(null);
  const [slot, setSlot] = useState<HTMLElement | null>(null);

  useEffect(() => {
    const onResize = () => setWidth(window.innerWidth);
    window.addEventListener("resize", onResize);
    return () => window.removeEventListener("resize", onResize);
  }, []);

  const canDock = width >= DOCK_MIN_WIDTH;
  const preference = choice?.key === storageKey ? choice.open : readPreference(storageKey);
  const open = canDock && (preference ?? width >= openFrom);

  const dock = useMemo(() => canDock ? {
    slot,
    open,
    setOpen: (next: boolean) => {
      setChoice({ key: storageKey, open: next });
      try {
        localStorage.setItem(storageKey, next ? "open" : "closed");
      } catch {
        // Private browsing can refuse storage; the panel still toggles for now.
      }
    },
  } : null, [canDock, open, slot, storageKey]);

  return (
    <CrmFilterDockContext.Provider value={dock}>
      <main className="flex flex-col gap-3 px-4 pb-6 pt-3 md:px-8">
        {before}
        <div className={cn("flex flex-col", joined ? "overflow-clip rounded-2xl border border-border bg-card shadow-sm" : "gap-3")}>
          <div className={cn("p-2.5", joined ? "border-b border-border" : "rounded-2xl border border-border bg-card shadow-sm")}>{toolbar}</div>
          <div className={cn("flex items-start", !joined && "gap-4")}>
            <aside
              ref={setSlot}
              aria-label="Filters"
              className={cn("sticky top-20 h-[calc(100svh-6rem)] w-64 shrink-0 overflow-hidden bg-card", joined ? "border-r border-border" : "rounded-2xl border border-border", !open && "hidden")}
            />
            <div className={cn("flex min-w-0 flex-1 flex-col", !joined && "gap-3")}>{children}</div>
          </div>
        </div>
      </main>
    </CrmFilterDockContext.Provider>
  );
}
