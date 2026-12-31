import type { ReactNode } from "react";
import type { LucideIcon } from "lucide-react";
import { CARD, IconTile } from "@/components/accounting/AccountingLook";
import type { Hue } from "@/lib/accounting/words";
import { cn } from "@/lib/utils";

export function SettingsCard({ icon, hue, title, note, action, children, className }: { icon: LucideIcon; hue: Hue; title: string; note?: ReactNode; action?: ReactNode; children?: ReactNode; className?: string }) {
  return (
    <section aria-label={title} className={cn(CARD, "min-w-0 p-5", className)}>
      <div className="flex flex-wrap items-center gap-3">
        <IconTile icon={icon} hue={hue} />
        <div className="min-w-0 flex-1 basis-48"><h2 className="font-semibold">{title}</h2>{note && <p className="text-sm text-muted-foreground">{note}</p>}</div>
        {action}
      </div>
      {children && <div className="mt-5">{children}</div>}
    </section>
  );
}
