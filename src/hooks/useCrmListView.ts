import { useState } from "react";
import type { CrmGrouping, CrmListView } from "@/lib/crm/listViews";

function read(key: string): string | null {
  try {
    return localStorage.getItem(key);
  } catch {
    return null;
  }
}

/** A choice this person made on this device. */
export function useRemembered<T extends string>(key: string, allowed: readonly T[], fallback: T): [T, (next: T) => void] {
  // Keyed, so moving between two lists that share a page never shows the other list's choice.
  const [choice, setChoice] = useState<{ key: string; value: string | null }>(() => ({ key, value: read(key) }));
  const stored = choice.key === key ? choice.value : read(key);
  return [allowed.find((item) => item === stored) ?? fallback, (next) => {
    setChoice({ key, value: next });
    try {
      localStorage.setItem(key, next);
    } catch {
      // Private browsing can refuse storage; the choice still applies for now.
    }
  }];
}

const RECORD_VIEWS: readonly CrmListView[] = ["list", "kanban", "table", "chart", "split"];

/** How this person last looked at a list. */
export const useCrmListView = (listKey: string, fallback: CrmListView = "list", views = RECORD_VIEWS) =>
  useRemembered<CrmListView>(`tsflow-crm-view:${listKey}`, views, fallback);

/** What a board or chart is grouped by, remembered per list. */
export function useCrmGrouping(listKey: string, groupings: CrmGrouping[]) {
  const [key, setKey] = useRemembered(`tsflow-crm-group:${listKey}`, groupings.map((item) => item.key), groupings[0]?.key ?? "");
  return { grouping: groupings.find((item) => item.key === key) ?? groupings[0], setGrouping: setKey };
}
