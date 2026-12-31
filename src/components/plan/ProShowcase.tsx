import { Check, ChevronRight, Lock } from "lucide-react";
import { Link } from "react-router-dom";
import { BLUE_PANEL, CARD, IconTile } from "@/components/accounting/AccountingLook";
import { ProTag } from "@/components/plan/ProTag";
import { TryPro } from "@/components/plan/TryPro";
import { ACCOUNTING_SETUP, PRO_FEATURES, type ProFeature, type ProPart } from "@/lib/proFeatures";
import { cn } from "@/lib/utils";

const GLASS = "rounded-xl bg-white/[0.13]";

/** Small invented pictures of the real screens. They say so, so nobody takes them for their own figures. */
function Example({ part }: { part: ProPart }) {
  return (
    <div aria-hidden className={cn(GLASS, "hidden w-[23rem] shrink-0 p-4 lg:block")}>
      <p className="mb-3 text-xs text-white/80">Example</p>
      {part === "Sales" ? (
        <div className="grid grid-cols-3 gap-2 text-[11px]">
          {[["Talking", [["Rice order", "₦1.2m"], ["Office fit-out", "₦3.4m"]]], ["Offer sent", [["Generator service", "₦850k"]]], ["Won", [["Printing contract", "₦2.1m"], ["Monthly supply", "₦960k"]]]].map(([stage, cards]) => (
            <div key={stage as string} className="space-y-1.5 rounded-lg bg-white/10 p-1.5">
              <p className="px-0.5 font-semibold">{stage as string}</p>
              {(cards as string[][]).map(([name, value]) => <div key={name} className="rounded-md bg-white p-1.5 text-slate-900 shadow-sm"><p className="truncate font-medium">{name}</p><p className="font-bold text-primary">{value}</p></div>)}
            </div>
          ))}
        </div>
      ) : (
        <div className="flex h-32 items-end gap-3">
          {[[52, 38], [60, 41], [57, 44], [74, 46], [82, 49], [96, 52]].map(([earned, spent], index) => (
            <div key={index} className="flex h-full flex-1 items-end gap-1"><span className="flex-1 rounded-t bg-white" style={{ height: `${earned}%` }} /><span className="flex-1 rounded-t bg-sky-300" style={{ height: `${spent}%` }} /></div>
          ))}
        </div>
      )}
      {part === "Accounting" && <p className="mt-2 flex gap-4 text-xs"><span className="flex items-center gap-1.5"><i className="h-2.5 w-2.5 rounded-sm bg-white" />Earned</span><span className="flex items-center gap-1.5"><i className="h-2.5 w-2.5 rounded-sm bg-sky-300" />Spent</span></p>}
    </div>
  );
}

/** What a Basic company sees in place of a Pro page: what it does, and the way to get it. Nothing here changes anything. */
export function ProShowcase({ part, feature = PRO_FEATURES[part][0], setup }: { part: ProPart; feature?: ProFeature; setup?: boolean }) {
  const shown = setup ? ACCOUNTING_SETUP : feature;
  return (
    <div className="space-y-4">
      <section aria-labelledby="pro-title" className={cn(BLUE_PANEL, "flex items-center gap-8")}>
        <div className="min-w-0 flex-1">
          <ProTag className="mb-2" />
          <h2 id="pro-title" className="text-2xl font-bold">{shown.title}</h2>
          <p className="mt-1 text-white/90">{shown.line}</p>
          {!setup && <ul className="mt-4 space-y-1.5 text-sm">{feature.gives.map((text) => <li key={text} className="flex items-center gap-2"><Check aria-hidden className="h-4 w-4 shrink-0" />{text}</li>)}</ul>}
          <div className="mt-5"><TryPro seePlan /></div>
        </div>
        <Example part={part} />
      </section>

      <section aria-labelledby="pro-more" className={cn(CARD, "p-5")}>
        <h2 id="pro-more" className="font-semibold">{setup ? "What you can set up" : `Everything in ${part}`}</h2>
        {setup ? (
          <ul className="mt-3 grid gap-2 md:grid-cols-2">{ACCOUNTING_SETUP.items.map(([title, line]) => (
            <li key={title} className="flex items-center gap-3 rounded-xl bg-muted/50 px-4 py-3 text-sm">
              <span className="min-w-0 flex-1"><span className="block font-semibold">{title}</span><span className="block text-muted-foreground">{line}</span></span>
              <Lock aria-label="Part of Pro" className="h-4 w-4 shrink-0 text-muted-foreground" />
            </li>
          ))}</ul>
        ) : (
          <ul className="mt-3 grid gap-2 md:grid-cols-2">{PRO_FEATURES[part].map((item) => (
            <li key={item.to}><Link to={item.to} aria-current={item === feature ? "page" : undefined} className={cn("flex h-full items-center gap-3 rounded-xl border border-transparent bg-muted/50 px-3 py-2.5 text-sm transition-colors hover:border-primary/40 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring", item === feature && "border-primary bg-accent")}>
              <IconTile icon={item.icon} hue={item.hue} />
              <span className="min-w-0 flex-1"><span className="block font-semibold">{item.title}</span><span className="block text-muted-foreground">{item.line}</span></span>
              <ChevronRight aria-hidden className="h-4 w-4 shrink-0 text-muted-foreground" />
            </Link></li>
          ))}</ul>
        )}
      </section>
      <p className="px-1 text-sm text-muted-foreground">Your invoicing works fully without Pro. Anything you saved in {part} before is kept, and comes back when you have Pro.</p>
    </div>
  );
}
