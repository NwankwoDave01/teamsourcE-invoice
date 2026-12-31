import { useState, type FormEvent } from "react";
import { Loader2 } from "lucide-react";
import { toast } from "sonner";
import { Problem } from "@/components/accounting/AccountingLook";
import { FormField } from "@/components/shared/FormParts";
import { Button } from "@/components/ui/button";
import { Dialog, DialogContent, DialogDescription, DialogFooter, DialogHeader, DialogTitle } from "@/components/ui/dialog";
import { Input } from "@/components/ui/input";
import { Label } from "@/components/ui/label";
import { Switch } from "@/components/ui/switch";
import { useSavePlanPrices } from "@/hooks/usePlan";
import type { PlanPricesRow } from "@/integrations/supabase/appSchema";
import { planError } from "@/lib/plan";

const BOXES = [["basic_setup", "Basic set-up, paid once"], ["basic_year", "Basic, a year"], ["pro_month", "Pro, a month"], ["pro_year", "Pro, a year"]] as const;

export function PlanPricesDialog({ prices, onClose }: { prices: PlanPricesRow; onClose: () => void }) {
  const [form, setForm] = useState(() => Object.fromEntries(BOXES.map(([key]) => [key, Number(prices[key]).toLocaleString("en-NG")])) as Record<typeof BOXES[number][0], string>);
  const [shown, setShown] = useState(prices.shown_to_customers);
  const [problem, setProblem] = useState<string | null>(null);
  const save = useSavePlanPrices();
  const submit = async (event: FormEvent) => {
    event.preventDefault();
    const value = (key: keyof typeof form) => form[key].trim() ? Number(form[key].replace(/[₦,\s]/g, "")) : NaN;
    if (BOXES.some(([key]) => !Number.isFinite(value(key)) || value(key) < 0)) return setProblem("Every price should be a number. Use 0 for free.");
    try {
      await save.mutateAsync({ basic_setup: value("basic_setup"), basic_year: value("basic_year"), pro_month: value("pro_month"), pro_year: value("pro_year"), shown_to_customers: shown });
      toast.success("Prices saved");
      onClose();
    } catch (error) { setProblem(planError(error)); }
  };
  return (
    <Dialog open onOpenChange={(open) => { if (!open && !save.isPending) onClose(); }}>
      <DialogContent>
        <DialogHeader><DialogTitle>Plan prices</DialogTitle><DialogDescription>In Naira. Pro includes Basic.</DialogDescription></DialogHeader>
        <form onSubmit={submit} className="space-y-5">
          <div className="grid gap-4 sm:grid-cols-2">{BOXES.map(([key, label]) => <FormField key={key} label={label}>{(id) => <Input id={id} inputMode="decimal" value={form[key]} onChange={(event) => setForm({ ...form, [key]: event.target.value })} />}</FormField>)}</div>
          <div className="flex items-center justify-between gap-4 rounded-lg bg-muted/50 px-4 py-3"><Label htmlFor="show-prices" className="leading-snug">Show prices to customers<span className="block text-sm font-normal text-muted-foreground">When off, they see “Contact us for pricing”.</span></Label><Switch id="show-prices" checked={shown} onCheckedChange={setShown} /></div>
          <Problem text={problem} />
          <DialogFooter className="gap-2"><Button type="button" variant="outline" disabled={save.isPending} onClick={onClose}>Cancel</Button><Button type="submit" disabled={save.isPending}>{save.isPending && <Loader2 className="mr-2 h-4 w-4 animate-spin" />}Save prices</Button></DialogFooter>
        </form>
      </DialogContent>
    </Dialog>
  );
}
