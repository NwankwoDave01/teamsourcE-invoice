import { useState, type FormEvent } from "react";
import { FileCheck2, Gem, Loader2 } from "lucide-react";
import { toast } from "sonner";
import { BLUE_PANEL, CARD, IconTile, PageLoading, Problem } from "@/components/accounting/AccountingLook";
import { naira, OwnerPage } from "@/components/owner/OwnerLook";
import { FormField } from "@/components/shared/FormParts";
import { LoadError } from "@/components/shared/LoadError";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { Label } from "@/components/ui/label";
import { Switch } from "@/components/ui/switch";
import { useOwnerPrices, useSavePrices } from "@/hooks/useOwner";
import type { PlanPricesRow } from "@/integrations/supabase/appSchema";
import { planError } from "@/lib/plan";
import { cn } from "@/lib/utils";

const KEYS = ["basic_setup", "basic_year", "pro_month", "pro_year"] as const;
type Key = typeof KEYS[number];
const toNumber = (text: string) => text.trim() ? Number(text.replace(/[₦,\s]/g, "")) : NaN;

export default function OwnerPrices() {
  const prices = useOwnerPrices();
  if (!prices.data) return <OwnerPage title="Prices"><div className={CARD}>{prices.isError ? <LoadError subject="the prices" onRetry={() => void prices.refetch()} retrying={prices.isFetching} /> : <PageLoading />}</div></OwnerPage>;
  return <PricesForm key={JSON.stringify(prices.data)} saved={prices.data} />;
}

function PricesForm({ saved }: { saved: PlanPricesRow }) {
  const [form, setForm] = useState(() => Object.fromEntries(KEYS.map((key) => [key, Number(saved[key]).toLocaleString("en-NG")])) as Record<Key, string>);
  const [shown, setShown] = useState(saved.shown_to_customers);
  const [problem, setProblem] = useState<string | null>(null);
  const save = useSavePrices();
  const value = Object.fromEntries(KEYS.map((key) => [key, toNumber(form[key])])) as Record<Key, number>;
  const changed = shown !== saved.shown_to_customers || KEYS.some((key) => value[key] !== Number(saved[key]));
  const saves = value.pro_month * 12 - value.pro_year;
  const box = (key: Key, label: string, hint?: string) => <FormField label={label} hint={hint}>{(id) => <Input id={id} inputMode="decimal" value={form[key]} onChange={(event) => { setForm({ ...form, [key]: event.target.value }); setProblem(null); }} />}</FormField>;
  const submit = async (event: FormEvent) => {
    event.preventDefault();
    if (KEYS.some((key) => !Number.isFinite(value[key]) || value[key] < 0)) return setProblem("Every price should be a number. Use 0 for free.");
    setProblem(null);
    try { await save.mutateAsync({ ...value, shown_to_customers: shown }); toast.success("Prices saved"); }
    catch (error) { setProblem(planError(error)); }
  };
  return (
    <form onSubmit={submit}>
      <OwnerPage title="Prices" actions={<Button type="submit" disabled={!changed || save.isPending}>{save.isPending && <Loader2 aria-hidden className="mr-2 h-4 w-4 animate-spin" />}Save prices</Button>}>
        <Problem text={problem} />
        <div className="grid items-start gap-4 lg:grid-cols-[minmax(0,1fr)_22rem]">
          <div className="space-y-4">
            <section aria-labelledby="basic-prices" className={cn(CARD, "p-5")}>
              <div className="mb-4 flex items-center gap-3"><IconTile icon={FileCheck2} hue="blue" /><div><h2 id="basic-prices" className="font-semibold">Basic</h2><p className="text-sm text-muted-foreground">Invoicing with NRS</p></div></div>
              <div className="grid gap-4 sm:grid-cols-2">{box("basic_setup", "Set-up, paid once (₦)")}{box("basic_year", "Each year (₦)")}</div>
            </section>
            <section aria-labelledby="pro-prices" className={cn(CARD, "p-5")}>
              <div className="mb-4 flex items-center gap-3"><IconTile icon={Gem} hue="violet" /><div><h2 id="pro-prices" className="font-semibold">Pro</h2><p className="text-sm text-muted-foreground">Basic, plus Sales and Accounting</p></div></div>
              <div className="grid gap-4 sm:grid-cols-2">{box("pro_month", "Each month (₦)")}{box("pro_year", "Each year (₦)", saves > 0 ? `Saves ${naira(saves)} against paying monthly` : undefined)}</div>
            </section>
            <section className={cn(CARD, "flex items-center gap-4 px-5 py-4")}><Label htmlFor="show-prices" className="flex-1 font-semibold leading-snug">Show prices to customers<span className="mt-0.5 block text-sm font-normal text-muted-foreground">When this is off, they see “Contact us for pricing”.</span></Label><Switch id="show-prices" checked={shown} onCheckedChange={setShown} /></section>
          </div>
          <section aria-labelledby="customers-see" className={cn(CARD, "p-5")}>
            <h2 id="customers-see" className="mb-3 text-sm font-semibold text-muted-foreground">{changed ? "What customers will see" : "What customers see now"}</h2>
            <div className={cn(BLUE_PANEL, "!p-5")}>
              <p className="text-lg font-semibold">Do more with Pro</p><p className="mt-1 text-sm text-white/90">Sales and Accounting, together with your invoicing.</p>
              <p className="mt-4 font-semibold">{shown && Number.isFinite(value.pro_month) && Number.isFinite(value.pro_year) ? <>{naira(value.pro_month)} a month<span className="block text-sm font-normal text-white/90">Or {naira(value.pro_year)} a year</span></> : "Contact us for pricing"}</p>
            </div>
            <p className="mt-3 text-sm text-muted-foreground">New prices don’t change what a company has already paid.</p>
          </section>
        </div>
      </OwnerPage>
    </form>
  );
}
