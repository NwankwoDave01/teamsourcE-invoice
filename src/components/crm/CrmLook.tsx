import type { ReactNode } from "react";
import { AlertCircle, ArrowRight, CheckSquare, Mail, Phone, Sparkles, StickyNote, UserCheck, UsersRound, type LucideIcon } from "lucide-react";
import { avatarClass, initialsOf, leadStage, softColor } from "@/lib/crm/look";
import type { DueState } from "@/lib/crm/when";
import { cn } from "@/lib/utils";

/** Coloured initials beside a person or company. */
export function CrmAvatar({ name, small, className }: { name: string; small?: boolean; className?: string }) {
  return <span aria-hidden className={cn("grid shrink-0 place-items-center rounded-full font-semibold", small ? "h-7 w-7 text-[11px]" : "h-9 w-9 text-xs", avatarClass(name), className)}>{initialsOf(name)}</span>;
}

export function CrmPill({ label, color }: { label: string; color: string }) {
  return (
    <span className="inline-flex max-w-full items-center gap-1.5 whitespace-nowrap rounded-full px-2.5 py-0.5 text-xs font-semibold" style={{ color, background: softColor(color, 0.12) }}>
      <span aria-hidden className="h-1.5 w-1.5 shrink-0 rounded-full bg-current" /><span className="truncate">{label}</span>
    </span>
  );
}

export function LeadStagePill({ status }: { status: string }) {
  const { label, color } = leadStage(status);
  return <CrmPill label={label} color={color} />;
}

/** When something is due, with late ones standing out. */
export function CrmDue({ state, label, title }: { state: DueState | "none"; label: string; title?: string }) {
  return (
    <span title={title} className={cn("inline-flex items-center gap-1.5 whitespace-nowrap", state === "late" ? "font-semibold text-destructive" : state === "none" ? "text-muted-foreground" : "font-semibold")}>
      {state === "late" && <AlertCircle aria-hidden className="h-4 w-4 shrink-0" />}{label}
    </span>
  );
}

const TILES: Record<string, { icon: LucideIcon; className: string }> = {
  Call: { icon: Phone, className: "bg-emerald-100 text-emerald-700" },
  Email: { icon: Mail, className: "bg-blue-100 text-blue-700" },
  Meeting: { icon: UsersRound, className: "bg-violet-100 text-violet-700" },
  Task: { icon: CheckSquare, className: "bg-orange-100 text-orange-700" },
  Note: { icon: StickyNote, className: "bg-amber-100 text-amber-800" },
  move: { icon: ArrowRight, className: "bg-muted text-muted-foreground" },
  added: { icon: Sparkles, className: "bg-muted text-muted-foreground" },
  customer: { icon: UserCheck, className: "bg-emerald-100 text-emerald-700" },
};

/** The coloured square that says what kind of thing happened. */
export function CrmKindTile({ kind }: { kind: string }) {
  const { icon: Icon, className } = TILES[kind] ?? TILES.Note;
  return <span aria-hidden className={cn("grid h-9 w-9 shrink-0 place-items-center rounded-lg", className)}><Icon className="h-4 w-4" /></span>;
}

/** The strip that appears above a list while rows are ticked. */
export function CrmBulkBar({ children }: { children: ReactNode }) {
  return <div className="flex flex-wrap items-center gap-2 border-b border-border bg-accent/50 px-4 py-2.5">{children}</div>;
}
