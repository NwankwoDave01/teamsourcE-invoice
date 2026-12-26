import type { CrmGrouping } from "@/lib/crm/listViews";
import { Select, SelectContent, SelectItem, SelectTrigger, SelectValue } from "@/components/ui/select";

export function CrmGroupBySelect({ value, groupings, onChange }: { value: string; groupings: CrmGrouping[]; onChange: (key: string) => void }) {
  return (
    <label className="flex items-center gap-2 text-sm text-muted-foreground">
      Group by
      <Select value={value} onValueChange={onChange}>
        <SelectTrigger className="h-8 w-44 text-foreground" aria-label="Group by"><SelectValue /></SelectTrigger>
        <SelectContent>{groupings.map((item) => <SelectItem key={item.key} value={item.key}>{item.label}</SelectItem>)}</SelectContent>
      </Select>
    </label>
  );
}
