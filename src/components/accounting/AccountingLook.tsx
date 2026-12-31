import type { ReactNode } from "react";
import { Loader2, type LucideIcon } from "lucide-react";
import { ENTRY_STATUS, type Hue } from "@/lib/accounting/words";
import type { AccountingJournalStatus } from "@/integrations/supabase/appSchema";
import { cn } from "@/lib/utils";

const HUES: Record<Hue, string> = {
  blue: "bg-blue-100 text-blue-700", green: "bg-emerald-100 text-emerald-700", violet: "bg-violet-100 text-violet-700", orange: "bg-orange-100 text-orange-700",
  rose: "bg-rose-100 text-rose-700", cyan: "bg-cyan-100 text-cyan-700", grey: "bg-muted text-muted-foreground",
};

export function IconTile({ icon: Icon, hue, large }: { icon: LucideIcon; hue: Hue; large?: boolean }) {
  return <span aria-hidden className={cn("grid shrink-0 place-items-center rounded-lg", large ? "h-11 w-11" : "h-9 w-9", HUES[hue])}><Icon className={large ? "h-5 w-5" : "h-4 w-4"} /></span>;
}

export function HuePill({ label, hue }: { label: string; hue: Hue }) {
  return <span className={cn("inline-flex items-center gap-1.5 whitespace-nowrap rounded-full px-2.5 py-0.5 text-xs font-semibold", HUES[hue])}><span aria-hidden className="h-1.5 w-1.5 rounded-full bg-current" />{label}</span>;
}
export const EntryPill = ({ status }: { status: AccountingJournalStatus }) => <HuePill {...ENTRY_STATUS[status]} />;

export const CARD = "rounded-2xl border border-border bg-card shadow-elegant-sm";
export const BLUE_PANEL = "panel-in rounded-2xl bg-gradient-brand p-5 text-white shadow-elegant-lg sm:p-6";

export const PageLoading = ({ words = "Loading…" }: { words?: string }) => (
  <p role="status" className="flex min-h-56 items-center justify-center text-sm text-muted-foreground"><Loader2 aria-hidden className="mr-2 h-4 w-4 animate-spin" />{words}</p>
);

export function EmptyState({ icon: Icon, title, children }: { icon: LucideIcon; title: string; children?: ReactNode }) {
  return (
    <div className="flex flex-col items-center gap-2 px-6 py-12 text-center text-sm">
      <Icon aria-hidden className="h-7 w-7 text-primary" /><p className="font-semibold">{title}</p>
      <div className="max-w-md space-y-3 text-muted-foreground">{children}</div>
    </div>
  );
}

export const Problem = ({ text }: { text: string | null | undefined }) => text ? <p role="alert" className="text-sm text-destructive">{text}</p> : null;
