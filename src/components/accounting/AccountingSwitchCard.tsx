import { useState } from "react";
import { toast } from "sonner";
import { LoadError } from "@/components/shared/LoadError";
import { AlertDialog, AlertDialogAction, AlertDialogCancel, AlertDialogContent, AlertDialogDescription, AlertDialogFooter, AlertDialogHeader, AlertDialogTitle } from "@/components/ui/alert-dialog";
import { Card } from "@/components/ui/card";
import { Label } from "@/components/ui/label";
import { Switch } from "@/components/ui/switch";
import { useAccountingSwitch, useSetAccountingEnabled } from "@/hooks/useAccountingSwitch";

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
    <Card className="p-6 shadow-elegant-sm">
      <div className="flex items-start justify-between gap-6">
        <div>
          <Label htmlFor="accounting-switch" className="text-base font-semibold">Use accounting</Label>
          <p className="mt-1 max-w-2xl text-sm text-muted-foreground">Keeps your accounts from your signed invoices and recorded payments: journal entries, financial reports and what customers owe.</p>
        </div>
        <Switch id="accounting-switch" checked={on} disabled={!canChange || isLoading || change.isPending} onCheckedChange={setAsked} />
      </div>
      <p className="mt-4 border-t border-border pt-4 text-sm text-muted-foreground">Invoicing works fully without accounting. A problem in accounting never stops an invoice from being sent, signed or paid.</p>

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
    </Card>
  );
}
