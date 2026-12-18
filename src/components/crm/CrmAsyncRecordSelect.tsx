import { useEffect, useState } from "react";
import { Check, ChevronsUpDown, Loader2 } from "lucide-react";
import { Button } from "@/components/ui/button";
import { Command, CommandEmpty, CommandGroup, CommandInput, CommandItem, CommandList } from "@/components/ui/command";
import { Popover, PopoverContent, PopoverTrigger } from "@/components/ui/popover";
import { useCrmLookupOption, useCrmLookupOptions, type CrmLookupOption, type CrmLookupRecordType } from "@/hooks/useCrmLookups";
import { cn } from "@/lib/utils";

export function CrmAsyncRecordSelect({
  recordType,
  value,
  onValueChange,
  customerId,
  disabled,
  placeholder,
  emptyMessage,
}: {
  recordType: CrmLookupRecordType;
  value: string;
  onValueChange: (value: string) => void;
  customerId?: string;
  disabled?: boolean;
  placeholder?: string;
  emptyMessage?: string;
}) {
  const [open, setOpen] = useState(false);
  const [search, setSearch] = useState("");
  const [debouncedSearch, setDebouncedSearch] = useState("");
  const optionsQuery = useCrmLookupOptions(recordType, debouncedSearch, customerId, open);
  const selectedQuery = useCrmLookupOption(recordType, value, Boolean(value));
  const options = optionsQuery.data ?? [];
  const selected = options.find((option) => option.value === value) ?? selectedQuery.data;

  useEffect(() => {
    const handle = window.setTimeout(() => setDebouncedSearch(search.trim()), 250);
    return () => window.clearTimeout(handle);
  }, [search]);

  useEffect(() => {
    if (!open) {
      setSearch("");
      setDebouncedSearch("");
    }
  }, [open]);

  const label = selected?.label ?? (value ? "Selected record" : placeholder ?? `Select ${recordType}`);

  return (
    <Popover open={open} onOpenChange={setOpen}>
      <PopoverTrigger asChild>
        <Button
          type="button"
          variant="outline"
          role="combobox"
          aria-expanded={open}
          disabled={disabled}
          className="w-full justify-between font-normal"
        >
          <span className="truncate">{label}</span>
          <ChevronsUpDown className="ml-2 h-4 w-4 shrink-0 opacity-50" />
        </Button>
      </PopoverTrigger>
      <PopoverContent align="start" className="w-[var(--radix-popover-trigger-width)] p-0">
        <Command shouldFilter={false}>
          <CommandInput value={search} onValueChange={setSearch} placeholder={`Search ${recordType}s…`} />
          <CommandList>
            {optionsQuery.isLoading && <div className="flex items-center gap-2 px-3 py-4 text-sm text-muted-foreground"><Loader2 className="h-4 w-4 animate-spin" />Searching…</div>}
            {!optionsQuery.isLoading && options.length === 0 && <CommandEmpty>{optionsQuery.isError ? "Search failed. Try again." : emptyMessage ?? `No ${recordType}s found.`}</CommandEmpty>}
            {options.length > 0 && <CommandGroup>
              {options.map((option: CrmLookupOption) => (
                <CommandItem
                  key={option.value}
                  value={option.value}
                  onSelect={() => { onValueChange(option.value); setOpen(false); }}
                >
                  <Check className={cn("mr-2 h-4 w-4", value === option.value ? "opacity-100" : "opacity-0")} />
                  <span className="min-w-0">
                    <span className="block truncate">{option.label}</span>
                    {option.description && <span className="block truncate text-xs text-muted-foreground">{option.description}</span>}
                  </span>
                </CommandItem>
              ))}
            </CommandGroup>}
          </CommandList>
        </Command>
      </PopoverContent>
    </Popover>
  );
}
