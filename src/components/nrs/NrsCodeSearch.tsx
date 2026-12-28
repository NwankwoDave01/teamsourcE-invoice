import { useMemo, useState } from "react";
import { Check, Pencil } from "lucide-react";
import { Button } from "@/components/ui/button";
import { Command, CommandEmpty, CommandInput, CommandItem, CommandList } from "@/components/ui/command";
import { readableCode, searchOptions, suggestCodes, type PickerOption } from "@/lib/nrs/codes";

const SHOWN = 30;

/** The official NRS list, to look through or search with an everyday word, right on the page. */
export function NrsCodeSearch<T extends PickerOption>({ label, value, category, itemName = "", kind, options, loading, onSelect }: {
  label: string; value: string; category?: string | null; itemName?: string; kind: "goods" | "service"; options: readonly T[]; loading?: boolean; onSelect: (option: T) => void;
}) {
  const [search, setSearch] = useState("");
  const [changing, setChanging] = useState(false);
  // Older items hold 1006 where the list says 1006.00.
  const chosen = value ? options.find((option) => option.code === value) ?? { code: value, label: category || "Code saved on this item" } : null;
  const [shown, setShown] = useState(SHOWN);
  const typed = search.trim();
  const { list, heading } = useMemo(() => {
    const everything = { list: options, heading: `All ${options.length.toLocaleString("en-NG")} NRS ${kind} codes` };
    const suggested = suggestCodes(options, typed || itemName);
    if (!typed) return suggested.length ? { list: suggested, heading: `Suggested for "${itemName.trim()}"` } : everything;
    const found = searchOptions(options, typed);
    // An everyday word such as "laptop" is not in NRS's wording, so suggestions come before looser matches.
    const list = [...new Set([...suggested, ...found])];
    return { list, heading: list.length ? "Matches on the NRS list" : "" };
  }, [options, typed, itemName, kind]);
  const matches = list.slice(0, shown);

  if (chosen && !changing) {
    const { name, group } = readableCode(chosen);
    return (
      <div className="flex items-center gap-3 rounded-xl border border-primary bg-accent px-4 py-3">
        <span aria-hidden className="dot-in grid h-6 w-6 shrink-0 place-items-center rounded-full bg-primary text-primary-foreground"><Check className="h-3.5 w-3.5" strokeWidth={3} /></span>
        <div className="min-w-0 flex-1 text-sm"><p className="break-words font-semibold">{name}</p><p className="text-muted-foreground">{[group, chosen.code].filter(Boolean).join(" · ")}</p></div>
        <Button type="button" variant="outline" size="sm" className="gap-1.5" onClick={() => setChanging(true)}><Pencil className="h-3.5 w-3.5" />Change</Button>
      </div>
    );
  }
  if (!loading && options.length === 0) {
    return <p className="rounded-xl bg-warning/10 p-4 text-sm">The NRS list hasn't been loaded yet. An admin can load it in Settings, under NRS Integration, with Update NRS lists.</p>;
  }
  return (
    <div>
      <Command label={label} shouldFilter={false} className="h-auto rounded-xl border border-input focus-within:border-primary focus-within:ring-2 focus-within:ring-primary/20">
        <CommandInput value={search} onValueChange={(text) => { setSearch(text); setShown(SHOWN); }} placeholder={loading ? "Loading the NRS list…" : kind === "service" ? "Search a word or code, such as transport or 4923" : "Search a word or code, such as rice or 1006.30"} className="h-12 text-sm" />
        {!loading && (
          <CommandList className="max-h-80">
            {heading && <p className="px-4 py-2 text-sm font-medium text-muted-foreground">{heading}</p>}
            <CommandEmpty className="px-4 py-6 text-center text-sm text-muted-foreground">Nothing matches. Try a simpler word.</CommandEmpty>
            {matches.map((option) => {
              const { name, group } = readableCode(option);
              return (
                <CommandItem key={option.code} value={option.code} onSelect={() => { onSelect(option); setSearch(""); setChanging(false); }} className="flex cursor-pointer items-start justify-between gap-4 rounded-none border-t border-border px-4 py-3">
                  <span className="min-w-0"><span className="block text-sm font-semibold">{name}</span>{group && <span className="block text-sm text-muted-foreground">{group}</span>}</span>
                  <span className="shrink-0 rounded-md bg-muted px-2 py-0.5 text-sm font-medium tabular-nums">{option.code}</span>
                </CommandItem>
              );
            })}
            {list.length > shown && <Button type="button" variant="ghost" className="w-full rounded-none border-t border-border" onClick={() => setShown((count) => count + SHOWN)}>Show more</Button>}
          </CommandList>
        )}
      </Command>
      {changing && <Button type="button" variant="link" size="sm" className="mt-1 px-0" onClick={() => { setSearch(""); setChanging(false); }}>Keep the current code</Button>}
    </div>
  );
}
