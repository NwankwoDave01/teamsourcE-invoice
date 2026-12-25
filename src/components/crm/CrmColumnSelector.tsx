import { Columns3 } from "lucide-react";
import { Button } from "@/components/ui/button";
import { Checkbox } from "@/components/ui/checkbox";
import { Popover, PopoverContent, PopoverTrigger } from "@/components/ui/popover";
import type { CrmColumnDefinition } from "@/lib/crm/filterEngine";

interface CrmColumnSelectorProps {
  columns: CrmColumnDefinition[];
  visibleColumns: string[];
  onChange: (next: string[]) => void;
}

export function CrmColumnSelector({ columns, visibleColumns, onChange }: CrmColumnSelectorProps) {
  const toggleColumn = (key: string, checked: boolean) => {
    const col = columns.find((c) => c.key === key);
    if (!col || col.locked) return;
    const next = checked
      ? Array.from(new Set([...visibleColumns, key]))
      : visibleColumns.filter((k) => k !== key);
    onChange(next);
  };

  return (
    <Popover>
      <PopoverTrigger asChild>
        <Button type="button" variant="outline" size="sm" className="h-9 gap-1.5">
          <Columns3 className="h-4 w-4" />
          Columns
        </Button>
      </PopoverTrigger>
      <PopoverContent className="w-56 p-3" align="end">
        <p className="mb-2 text-xs font-medium uppercase tracking-wide text-muted-foreground">
          Visible columns
        </p>
        <div className="max-h-80 space-y-1.5 overflow-y-auto">
          {columns.map((col) => {
            const checked = col.locked || visibleColumns.includes(col.key);
            return (
              <label
                key={col.key}
                className="flex cursor-pointer items-center gap-2 rounded px-1.5 py-1 text-sm hover:bg-muted/60"
              >
                <Checkbox
                  checked={checked}
                  disabled={col.locked}
                  onCheckedChange={(v) => toggleColumn(col.key, Boolean(v))}
                />
                <span className="truncate">{col.label}</span>
                {col.locked && (
                  <span className="ml-auto text-[10px] text-muted-foreground">Required</span>
                )}
              </label>
            );
          })}
        </div>
      </PopoverContent>
    </Popover>
  );
}
