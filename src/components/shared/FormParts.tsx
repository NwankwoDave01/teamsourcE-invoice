import { useId, type ReactNode } from "react";
import { Check, type LucideIcon } from "lucide-react";
import { Card } from "@/components/ui/card";
import { Label } from "@/components/ui/label";
import { cn } from "@/lib/utils";

export function FormSection({ title, note, action, children, className }: { title: string; note?: ReactNode; action?: ReactNode; children: ReactNode; className?: string }) {
  return (
    <Card className={cn("p-5 shadow-elegant-sm sm:p-6", className)}>
      <div className="mb-5 flex flex-wrap items-start justify-between gap-3">
        <div className="min-w-0">
          <h2 className="text-lg font-semibold">{title}</h2>
          {note && <p className="text-sm text-muted-foreground">{note}</p>}
        </div>
        {action}
      </div>
      {children}
    </Card>
  );
}

/** The child gets an id, so the label always belongs to its box. */
export function FormField({ label, optional, hint, className, children }: {
  label: string; optional?: boolean; hint?: ReactNode; className?: string; children: (id: string) => ReactNode;
}) {
  const id = useId();
  return (
    <div className={cn("min-w-0 space-y-1.5", className)}>
      <Label htmlFor={id} className="block text-sm font-medium leading-5">
        {label}{optional && <span className="font-normal text-muted-foreground"> (optional)</span>}
      </Label>
      {children(id)}
      {hint && <div className="text-sm text-muted-foreground">{hint}</div>}
    </div>
  );
}

export interface Choice<T extends string> { value: T; title: string; text: string; icon?: LucideIcon }

/** Large pictures-and-words choices. They are ordinary radio buttons underneath, so the keyboard works. */
export function ChoiceCards<T extends string>({ label, value, choices, onChange, className }: {
  label: string; value: T | null; choices: readonly Choice<T>[]; onChange: (value: T) => void; className?: string;
}) {
  const name = useId();
  return (
    <div role="radiogroup" aria-label={label} className={cn("grid gap-3 sm:grid-cols-2", className)}>
      {choices.map(({ value: option, title, text, icon: Icon }) => {
        const on = option === value;
        return (
          <label key={option} className={cn(
            "relative flex cursor-pointer items-start gap-3 rounded-xl border p-4 transition duration-200 focus-within:ring-2 focus-within:ring-ring focus-within:ring-offset-2",
            on ? "border-primary bg-accent shadow-[inset_0_0_0_1px_hsl(var(--primary))]" : "border-border bg-card hover:-translate-y-0.5 hover:border-primary/50 hover:shadow-elegant-sm",
          )}>
            <input type="radio" name={name} value={option} checked={on} onChange={() => onChange(option)} aria-label={title} className="sr-only" />
            {Icon && (
              <span className={cn("grid h-10 w-10 shrink-0 place-items-center rounded-lg transition-colors", on ? "bg-primary text-primary-foreground" : "bg-muted text-muted-foreground")}>
                <Icon aria-hidden="true" className="h-5 w-5" />
              </span>
            )}
            <span className="min-w-0 pr-5">
              <span className="block text-sm font-semibold">{title}</span>
              <span className="block text-sm text-muted-foreground">{text}</span>
            </span>
            {on && (
              <span aria-hidden="true" className="dot-in absolute right-3 top-3 grid h-5 w-5 place-items-center rounded-full bg-primary text-primary-foreground">
                <Check className="h-3 w-3" strokeWidth={3} />
              </span>
            )}
          </label>
        );
      })}
    </div>
  );
}
