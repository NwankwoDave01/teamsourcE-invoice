import { useRef, useState, type FormEvent, type ReactNode } from "react";
import { Check, Loader2, Pencil, X } from "lucide-react";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { Popover, PopoverContent, PopoverTrigger } from "@/components/ui/popover";
import { cn } from "@/lib/utils";

interface CellEditBase {
  /** Names the detail for screen readers: "Edit phone". */
  label: string;
  /** What the input starts with. Empty when the record has no value. */
  value: string;
  required?: boolean;
  /** Gets trimmed text, empty when cleared. A rejected save stays open and shows why. */
  save: (value: string) => Promise<unknown>;
}
export type CrmCellEdit = CellEditBase & (
  | { type: "text" | "email" | "tel" | "number" | "date" | "datetime-local"; minLength?: number; maxLength?: number; min?: number }
  | { type: "select"; options: Array<{ value: string; label: string }> }
);

const EMAIL = /^[^\s@]+@[^\s@]+\.[^\s@]+$/;

function problemWith(edit: CrmCellEdit, value: string): string | null {
  if (!value) return edit.required ? `Enter the ${edit.label}.` : null;
  if (edit.type === "email" && !EMAIL.test(value)) return "Enter a valid email address or leave it blank.";
  if (edit.type === "number" && (!Number.isFinite(Number(value)) || (edit.min !== undefined && Number(value) < edit.min))) return "Enter a valid number.";
  if (edit.type !== "select" && edit.minLength && value.length < edit.minLength) return `Use at least ${edit.minLength} characters.`;
  return null;
}

function reasonFor(error: unknown): string {
  const { code, message } = (error ?? {}) as { code?: string; message?: string };
  // PGRST116: the change was filtered out, because this record is no longer theirs to edit.
  if (code === "42501" || code === "PGRST116") return "You don’t have access to change this record.";
  if (code === "23514") return "That value isn’t allowed here.";
  return message || "This could not be saved. Try again.";
}

/** A list cell whose value can be changed in place. Without `edit` it only shows the value. */
export function CrmEditableCell({ edit, alignRight, children }: { edit: CrmCellEdit | null | undefined | false; alignRight?: boolean; children: ReactNode }) {
  const [open, setOpen] = useState(false);
  if (!edit) return <>{children}</>;
  return (
    <div className="group/cell relative min-w-0">
      <div className="truncate">{children}</div>
      <Popover open={open} onOpenChange={setOpen}>
        <PopoverTrigger asChild>
          <button
            type="button"
            aria-label={`Edit ${edit.label}`}
            title={`Edit ${edit.label}`}
            className={cn(
              "absolute top-1/2 -translate-y-1/2 rounded border border-border bg-card p-1 text-muted-foreground opacity-0 shadow-sm transition-opacity hover:text-primary focus-visible:opacity-100 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring group-hover/cell:opacity-100 data-[state=open]:opacity-100 [@media(hover:none)]:opacity-100",
              alignRight ? "left-0" : "right-0",
            )}
          >
            <Pencil aria-hidden="true" className="h-3 w-3" />
          </button>
        </PopoverTrigger>
        {open && <CellEditor edit={edit} close={() => setOpen(false)} />}
      </Popover>
    </div>
  );
}

function CellEditor({ edit, close }: { edit: CrmCellEdit; close: () => void }) {
  // The list may refresh behind the editor, so remember what it opened with.
  const [initial] = useState(edit.value);
  const [value, setValue] = useState(edit.value);
  const [error, setError] = useState<string | null>(null);
  const [saving, setSaving] = useState(false);
  const input = useRef<HTMLInputElement>(null);

  const save = async (raw: string) => {
    const next = raw.trim();
    if (saving) return;
    // Browsers report a half-typed date or number as empty; saving that would wipe the old value.
    if (input.current?.validity.badInput) { setError(`Finish the ${edit.label} or press Escape to cancel.`); return; }
    if (next === initial.trim()) { close(); return; }
    const problem = problemWith(edit, next);
    if (problem) { setError(problem); return; }
    setSaving(true);
    setError(null);
    try {
      await edit.save(next);
      close();
    } catch (reason) {
      setError(reasonFor(reason));
      setSaving(false);
    }
  };

  return (
    <PopoverContent
      align="start"
      aria-label={`Edit ${edit.label}`}
      className={cn("p-2", edit.type === "select" ? "w-56" : "w-72")}
      // Clicking away keeps what was typed, the way a spreadsheet does.
      onInteractOutside={(event) => { if (saving || value.trim() !== initial.trim() || input.current?.validity.badInput) { event.preventDefault(); void save(value); } }}
    >
      {edit.type === "select" ? (
        <div role="group" aria-label={edit.label} aria-busy={saving} className="flex max-h-64 flex-col overflow-y-auto">
          {edit.options.map((option) => (
            <button
              key={option.value}
              type="button"
              aria-pressed={option.value === initial}
              disabled={saving}
              onClick={() => { setValue(option.value); void save(option.value); }}
              className="flex items-center gap-2 rounded px-2 py-1.5 text-left text-sm hover:bg-muted focus-visible:bg-muted focus-visible:outline-none disabled:opacity-60"
            >
              <span className="min-w-0 flex-1 truncate">{option.label}</span>
              {saving && option.value === value ? <Loader2 aria-hidden="true" className="h-4 w-4 animate-spin" /> : option.value === initial && <Check aria-hidden="true" className="h-4 w-4 text-primary" />}
            </button>
          ))}
        </div>
      ) : (
        <form noValidate className="flex items-center gap-1" onSubmit={(event: FormEvent) => { event.preventDefault(); void save(value); }}>
          <Input
            ref={input}
            autoFocus
            type={edit.type}
            step={edit.type === "number" ? "any" : undefined}
            maxLength={edit.maxLength}
            aria-label={edit.label}
            aria-invalid={Boolean(error)}
            value={value}
            onFocus={(event) => { if (edit.type === "text" || edit.type === "email" || edit.type === "tel" || edit.type === "number") event.target.select(); }}
            onChange={(event) => { setValue(event.target.value); setError(null); }}
            className="h-8"
          />
          <Button type="submit" size="icon" className="h-8 w-8 shrink-0" disabled={saving} aria-label="Save">{saving ? <Loader2 className="h-4 w-4 animate-spin" /> : <Check className="h-4 w-4" />}</Button>
          <Button type="button" size="icon" variant="ghost" className="h-8 w-8 shrink-0" disabled={saving} aria-label="Cancel" onClick={close}><X className="h-4 w-4" /></Button>
        </form>
      )}
      {error && <p role="alert" className="mt-1.5 px-1 text-xs text-destructive">{error}</p>}
    </PopoverContent>
  );
}
