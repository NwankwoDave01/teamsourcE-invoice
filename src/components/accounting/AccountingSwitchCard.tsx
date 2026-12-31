import { useState } from "react";
import { Calculator, Receipt, Scale, ShieldCheck, TrendingUp } from "lucide-react";
import { Link } from "react-router-dom";
import { toast } from "sonner";
import { CARD, IconTile } from "@/components/accounting/AccountingLook";
import { LoadError } from "@/components/shared/LoadError";
import { AlertDialog, AlertDialogAction, AlertDialogCancel, AlertDialogContent, AlertDialogDescription, AlertDialogFooter, AlertDialogHeader, AlertDialogTitle } from "@/components/ui/alert-dialog";
import { Button } from "@/components/ui/button";
import { Card } from "@/components/ui/card";
import { Label } from "@/components/ui/label";
import { Switch } from "@/components/ui/switch";
import { useAccountingSwitch, useSetAccountingEnabled } from "@/hooks/useAccountingSwitch";
import { cn } from "@/lib/utils";

const GIVES = [
  { icon: TrendingUp, hue: "green", title: "Profit and loss", line: "What you earned and spent" },
  { icon: Scale, hue: "blue", title: "Balance sheet", line: "What you own and owe" },
  { icon: Receipt, hue: "orange", title: "Expenses", line: "Record money you spend" },
] as const;

export function AccountingSwitchCard({ canChange }: { canChange: boolean }) {
  const { on, isLoading, isError, refetch } = useAccountingSwitch();
  const change = useSetAccountingEnabled();
  const [asked, setAsked] = useState<boolean | null>(null);
  if (isError) return <Card className="shadow-elegant-sm"><LoadError subject="the accounting setting" onRetry={() => void refetch()} /></Card>;

  const confirm = async () => {
    if (asked === null) return;
    try {
      await change.mutateAsync(asked);
      toast.success(asked ? "Accounting is on" : "Accounting is off");
    } catch (error) {
      toast.error((error as Error).message);
    }
    setAsked(null);
  };

  return (
    <div className="space-y-4">
      <section aria-label="Use accounting" className={cn(CARD, "flex items-center gap-4 p-5")}>
        <IconTile icon={Calculator} hue="violet" large />
        <div className="min-w-0 flex-1"><Label htmlFor="accounting-switch" className="text-base font-semibold">Use accounting</Label><p className="text-sm text-muted-foreground">Your signed invoices and payments are added to your accounts for you.</p></div>
        <Switch id="accounting-switch" checked={on} disabled={!canChange || isLoading || change.isPending} onCheckedChange={setAsked} />
      </section>
      <section aria-labelledby="accounting-gives" className={cn(CARD, "p-5")}>
        <h2 id="accounting-gives" className="font-semibold">What it gives you</h2>
        <ul className="mt-4 grid gap-3 md:grid-cols-3">{GIVES.map((item) => <li key={item.title} className="rounded-xl bg-muted/50 p-4 text-sm"><IconTile icon={item.icon} hue={item.hue} /><p className="mt-3 font-semibold">{item.title}</p><p className="text-muted-foreground">{item.line}</p></li>)}</ul>
        {on && <div className="mt-4 flex flex-wrap justify-end gap-2">
          <Button asChild variant="outline"><Link to="/app/accounting/setup">Accounting setup</Link></Button>
          <Button asChild><Link to="/app/accounting">Open accounting</Link></Button>
        </div>}
      </section>
      <p className={cn(CARD, "flex items-start gap-3 px-5 py-4 text-sm text-muted-foreground")}><ShieldCheck aria-hidden className="h-5 w-5 shrink-0 text-success" />Invoicing works fully without accounting. A problem in accounting never stops an invoice from being sent, signed or paid.</p>

      <AlertDialog open={asked !== null} onOpenChange={(open) => !open && !change.isPending && setAsked(null)}>
        <AlertDialogContent>
          <AlertDialogHeader>
            <AlertDialogTitle>{asked ? "Switch accounting on?" : "Switch accounting off?"}</AlertDialogTitle>
            <AlertDialogDescription>
              {asked ? "Invoices signed from now on are added to your accounts. You can bring in earlier ones from the waiting list."
                : "The Accounting menu is hidden and nothing new is added to your accounts. Everything already in them is kept. Invoicing carries on as normal."}
            </AlertDialogDescription>
          </AlertDialogHeader>
          <AlertDialogFooter>
            <AlertDialogCancel disabled={change.isPending}>Cancel</AlertDialogCancel>
            <AlertDialogAction disabled={change.isPending} onClick={(event) => { event.preventDefault(); void confirm(); }}>{asked ? "Switch on" : "Switch off"}</AlertDialogAction>
          </AlertDialogFooter>
        </AlertDialogContent>
      </AlertDialog>
    </div>
  );
}
