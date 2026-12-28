import { Link } from "react-router-dom";
import { CrmPanel } from "@/components/crm/CrmPanel";
import { useContactsAtAGlance } from "@/hooks/useCrmListPanels";
import { createEmptyFilterConfig, type CrmFilterConfig } from "@/lib/crm/filterEngine";
import { CRM_MODULE_REGISTRY } from "@/lib/crm/filterRegistry";
import { dayCount, daysSince } from "@/lib/crm/when";

const PLANNED: CrmFilterConfig = { version: 1, match: "all", conditions: [
  { id: "touch-planned", field: "open_activity_count", operator: "gt", value: 0 },
  { id: "touch-on-time", field: "overdue_activity_count", operator: "equals", value: 0 },
] };
const NOTHING: CrmFilterConfig = { version: 1, match: "all", conditions: [{ id: "touch-none", field: "open_activity_count", operator: "equals", value: 0 }] };
// The same rule as the Late tab, so both light up together.
const LATE = CRM_MODULE_REGISTRY.contacts.standardViews.find((view) => view.id === "std:contacts:overdue-activity")!.buildFilters(null);

export function CrmContactsPanel({ filters, onFilter }: { filters: CrmFilterConfig; onFilter: (next: CrmFilterConfig) => void }) {
  const data = useContactsAtAGlance(true).data;
  if (!data) return null;
  const total = data.planned + data.late + data.none;
  if (total === 0) return null;
  const tile = (key: string, label: string, hint: string, count: number, dot: string, rule: CrmFilterConfig) => {
    const active = JSON.stringify(rule) === JSON.stringify(filters);
    return { key, label, hint, count, dot, active, onClick: () => onFilter(active ? createEmptyFilterConfig() : rule) };
  };
  return (
    <CrmPanel
      title={`Staying in touch with ${total} ${total === 1 ? "person" : "people"}`}
      tiles={[
        tile("planned", "Next step planned", "You know what comes next", data.planned, "bg-emerald-400", PLANNED),
        tile("late", "Late", "Past the planned date", data.late, "bg-rose-300", LATE),
        tile("none", "Nothing planned", "Plan a call or a meeting", data.none, "bg-amber-300", NOTHING),
      ]}
    >
      <p className="font-semibold">Quiet for longest</p>
      {data.quiet.length === 0 ? <p className="mt-1.5 text-white/90">Log a call, email or meeting and it will show here.</p> : (
        <ul className="mt-1.5 space-y-1.5">
          {data.quiet.map((contact) => (
            <li key={contact.id} className="flex items-baseline justify-between gap-3">
              <Link to={`/app/crm/contacts/${contact.id}`} className="min-w-0 truncate rounded underline-offset-4 hover:underline focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-white">{contact.full_name}</Link>
              <span className="shrink-0 text-white/90">{daysSince(contact.last_activity_at) === 0 ? "Today" : dayCount(daysSince(contact.last_activity_at))}</span>
            </li>
          ))}
        </ul>
      )}
    </CrmPanel>
  );
}
