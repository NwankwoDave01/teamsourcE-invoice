import { useMemo, useState } from "react";
import { Check, ChevronsUpDown } from "lucide-react";
import { Button } from "@/components/ui/button";
import { Command, CommandEmpty, CommandGroup, CommandInput, CommandItem, CommandList } from "@/components/ui/command";
import { Popover, PopoverContent, PopoverTrigger } from "@/components/ui/popover";
import { OPTIONS_SHOWN, searchOptions, type PickerOption } from "@/lib/nrs/codes";
import { cn } from "@/lib/utils";

/** Searchable list for the long NRS code lists. Shows the best matches only. */
export function NrsCodePicker<T extends PickerOption>({ label, value, text, options, onSelect, placeholder, disabled, showCode = true, className }: {
  /** Read out by screen readers. */
  label: string;
  value: string;
  /** What the button shows for the current value. */
  text?: string;
  options: readonly T[];
  onSelect: (option: T) => void;
  placeholder: string;
  disabled?: boolean;
  showCode?: boolean;
  className?: string;
}) {
  const [open, setOpen] = useState(false);
  const [search, setSearch] = useState("");
  const matches = useMemo(() => open ? searchOptions(options, search) : [], [open, options, search]);

  return (
    <Popover open={open} onOpenChange={(next) => { setOpen(next); setSearch(""); }}>
      <PopoverTrigger asChild>
        <Button type="button" variant="outline" role="combobox" aria-expanded={open} aria-label={label} disabled={disabled}
          className={cn("h-10 w-full justify-between text-left font-normal", className)}>
          <span className={cn("truncate", !value && "text-muted-foreground")}>{value ? text || value : placeholder}</span>
          <ChevronsUpDown className="ml-2 h-4 w-4 shrink-0 opacity-50" />
        </Button>
      </PopoverTrigger>
      <PopoverContent className="w-[350px] max-w-[calc(100vw-2rem)] p-0" align="start">
        <Command shouldFilter={false}>
          <CommandInput value={search} onValueChange={setSearch} placeholder="Search by name or code" />
          <CommandList className="max-h-64">
            <CommandEmpty>No match found.</CommandEmpty>
            <CommandGroup>
              {matches.map((option) => (
                <CommandItem key={option.code} value={option.code} onSelect={() => { onSelect(option); setOpen(false); }} className="text-xs">
                  <Check className={cn("mr-2 h-4 w-4 shrink-0", option.code === value ? "opacity-100" : "opacity-0")} />
                  {showCode && <span className="mr-1.5 font-mono font-medium">{option.code}</span>}
                  <span className={cn("truncate", showCode && "text-muted-foreground")}>{option.label}</span>
                </CommandItem>
              ))}
            </CommandGroup>
            {matches.length === OPTIONS_SHOWN && <p className="px-3 py-2 text-xs text-muted-foreground">Type to narrow the list.</p>}
          </CommandList>
        </Command>
      </PopoverContent>
    </Popover>
  );
}
