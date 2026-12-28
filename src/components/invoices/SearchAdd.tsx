import { useState, type ReactNode, type Ref } from "react";
import { Command, CommandEmpty, CommandInput, CommandItem, CommandList } from "@/components/ui/command";

export interface SearchRow { id: string; title: string; detail?: ReactNode; end?: ReactNode; words: (string | null | undefined)[] }
const SHOWN = 8;

/** Type to find something and press it to use it. `create` offers to add what was typed. */
export function SearchAdd({ inputRef, label, placeholder, rows, onPick, create, empty, autoFocus }: {
  inputRef?: Ref<HTMLInputElement>; label: string; placeholder: string; rows: readonly SearchRow[]; onPick: (id: string) => void;
  create?: { text: (typed: string) => string; onCreate: (typed: string) => void }; empty: string; autoFocus?: boolean;
}) {
  const [search, setSearch] = useState("");
  const [open, setOpen] = useState(false);
  const typed = search.trim();
  const words = typed.toLowerCase().split(/\s+/).filter(Boolean);
  const matches = rows.filter((row) => {
    const text = [row.title, ...row.words].filter(Boolean).join(" ").toLowerCase();
    return words.every((word) => text.includes(word));
  });
  const finish = (action: () => void) => { action(); setSearch(""); setOpen(false); };

  return (
    <Command label={label} shouldFilter={false} className="relative h-auto overflow-visible bg-transparent"
      onBlur={(event) => { if (!event.currentTarget.contains(event.relatedTarget)) setOpen(false); }}
      onKeyDown={(event) => { if (event.key === "Escape") setOpen(false); }}>
      <div className="rounded-xl border border-dashed border-primary/50 bg-accent/50 transition-colors focus-within:border-solid focus-within:border-primary focus-within:bg-card focus-within:ring-2 focus-within:ring-primary/20 [&_[cmdk-input-wrapper]]:border-0">
        <CommandInput ref={inputRef} autoFocus={autoFocus} value={search} placeholder={placeholder} className="h-12 text-sm"
          onValueChange={(value) => { setSearch(value); setOpen(true); }} onFocus={() => setOpen(true)} onClick={() => setOpen(true)} />
      </div>
      {open && (
        // Pressing the list must not take focus from the box, or it would close first.
        <CommandList onMouseDown={(event) => event.preventDefault()} className="absolute inset-x-0 top-full z-20 mt-1 max-h-80 rounded-xl border border-border bg-popover p-1 shadow-elegant-lg">
          <CommandEmpty className="px-4 py-6 text-center text-sm text-muted-foreground">{empty}</CommandEmpty>
          {matches.slice(0, SHOWN).map((row) => (
            <CommandItem key={row.id} value={row.id} onSelect={() => finish(() => onPick(row.id))} className="flex cursor-pointer items-center gap-4 rounded-lg px-3 py-2.5">
              <span className="min-w-0 flex-1"><span className="block truncate text-sm font-semibold">{row.title}</span>{row.detail && <span className="block truncate text-sm text-muted-foreground">{row.detail}</span>}</span>
              {row.end}
            </CommandItem>
          ))}
          {matches.length > SHOWN && <p className="px-3 py-2 text-sm text-muted-foreground">{matches.length - SHOWN} more. Type to narrow this down.</p>}
          {create && typed && (
            <CommandItem value="create-new" onSelect={() => finish(() => create.onCreate(typed))} className="cursor-pointer rounded-lg border-t border-border px-3 py-3 text-sm font-semibold text-primary">{create.text(typed)}</CommandItem>
          )}
        </CommandList>
      )}
    </Command>
  );
}
