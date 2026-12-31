import type { ReactNode } from "react";
import { Banknote, Gem, Hourglass, Smartphone, Tag, UserPlus, type LucideIcon } from "lucide-react";
import { CARD, IconTile } from "@/components/accounting/AccountingLook";
import { SidebarTrigger } from "@/components/ui/sidebar";
import type { OwnerChange, OwnerCompanyRow } from "@/integrations/supabase/appSchema";
import type { Hue } from "@/lib/accounting/words";
import { formatCurrency } from "@/lib/format";
import { paymentLate, planName, planOf, type PlanName } from "@/lib/plan";
import { cn } from "@/lib/utils";

export const naira = (value: number) => formatCurrency(Math.round(value * 100) / 100, "NGN", 0);
export const PLAN_HUES: Record<PlanName, Hue> = { Basic: "blue", Pro: "violet", "Trying Pro": "orange" };

/** A company with its plan worked out. A company on trial is never “late”. */
export function companyPlan(company: OwnerCompanyRow) {
  const state = planOf(company);
  const name = planName(state);
  return { company, state, name, late: name !== "Trying Pro" && paymentLate(state) };
}
export type OwnerCompany = ReturnType<typeof companyPlan>;

export function OwnerPage({ title, actions, children }: { title: ReactNode; actions?: ReactNode; children: ReactNode }) {
  return (
    <div className="mx-auto w-full max-w-[90rem] space-y-4 px-4 pb-8 pt-4 md:px-8">
      <div className="flex min-h-10 flex-wrap items-center gap-3">
        <SidebarTrigger className="text-muted-foreground md:hidden" />
        <h1 className="mr-auto flex min-w-0 items-center gap-3 text-xl font-semibold">{title}</h1>
        {actions}
      </div>
      {children}
    </div>
  );
}

export function ListCard({ title, children, className }: { title: ReactNode; children: ReactNode; className?: string }) {
  return <section className={cn(CARD, "px-5 pb-2 pt-4", className)}><h2 className="font-semibold">{title}</h2>{children}</section>;
}
export const LineList = ({ children }: { children: ReactNode }) => <ul className="divide-y divide-border">{children}</ul>;
export function Line({ icon, title, note, right }: { icon: ReactNode; title: ReactNode; note: ReactNode; right?: ReactNode }) {
  return (
    <li className="flex items-center gap-3 py-3 text-sm">
      {icon}
      <div className="min-w-0 flex-1"><p className="break-words font-semibold">{title}</p><p className="break-words text-muted-foreground">{note}</p></div>
      {right && <div className="shrink-0 text-right">{right}</div>}
    </li>
  );
}
export const Nothing = ({ children }: { children: ReactNode }) => <p className="py-6 text-sm text-muted-foreground">{children}</p>;

const KINDS: Record<OwnerChange["kind"], { icon: LucideIcon; hue: Hue }> = {
  plan: { icon: Gem, hue: "violet" }, trial: { icon: Hourglass, hue: "orange" }, payment: { icon: Banknote, hue: "green" },
  price: { icon: Tag, hue: "rose" }, admin: { icon: UserPlus, hue: "orange" }, phone: { icon: Smartphone, hue: "cyan" },
};
export function ChangeLines({ changes, empty }: { changes: OwnerChange[]; empty: string }) {
  if (changes.length === 0) return <Nothing>{empty}</Nothing>;
  return <LineList>{changes.map((change) => <Line key={change.id} icon={<IconTile {...KINDS[change.kind]} />} title={change.what} note={`By ${change.by}`} right={<span className="text-muted-foreground">{whenWords(change.at)}</span>} />)}</LineList>;
}

/** “Today, 10:12” or “12 Dec, 15:40”, with the year once it is not this one. */
export function whenWords(iso: string, now = new Date()) {
  const date = new Date(iso);
  const time = date.toLocaleTimeString("en-GB", { hour: "2-digit", minute: "2-digit" });
  return `${dateWords(iso, now)}, ${time}`;
}
export function dateWords(iso: string, now = new Date()) {
  const date = new Date(iso);
  if (date.toDateString() === now.toDateString()) return "Today";
  const yesterday = new Date(now);
  yesterday.setDate(now.getDate() - 1);
  if (date.toDateString() === yesterday.toDateString()) return "Yesterday";
  return date.toLocaleDateString("en-GB", { day: "numeric", month: "short", ...(date.getFullYear() === now.getFullYear() ? {} : { year: "numeric" }) });
}
