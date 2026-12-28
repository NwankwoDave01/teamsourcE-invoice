import { useEffect, useState } from "react";
import { Loader2 } from "lucide-react";
import { Link, useNavigate, useParams } from "react-router-dom";
import { toast } from "sonner";
import { CustomerFields } from "@/components/customers/CustomerFields";
import { ReadyCard } from "@/components/nrs/Readiness";
import { FormField, FormSection } from "@/components/shared/FormParts";
import { LoadError } from "@/components/shared/LoadError";
import { PageHeader } from "@/components/shared/PageHeader";
import { Button } from "@/components/ui/button";
import { Card } from "@/components/ui/card";
import { Switch } from "@/components/ui/switch";
import { Textarea } from "@/components/ui/textarea";
import { useCreateCustomer, useCustomer, useCustomers, useInvoices, useUpdateCustomer, type DBCustomer } from "@/hooks/useCompanyData";
import { customerRecord, customerSaveProblem, draftFromCustomer, emptyCustomer, type CustomerDraft } from "@/lib/customerDraft";
import { customerMoney } from "@/lib/customerMoney";
import { formatNGN } from "@/lib/format";
import { customerChecks, isConsumer } from "@/lib/nrs/readiness";

export default function CustomerForm({ mode }: { mode: "create" | "edit" }) {
  const navigate = useNavigate();
  const { id } = useParams();
  const isEdit = mode === "edit";
  const { data: existing, isLoading, isError, isFetching, refetch } = useCustomer(isEdit ? id : undefined);
  const { data: customers = [] } = useCustomers();
  const { data: invoices } = useInvoices();
  const create = useCreateCustomer();
  const update = useUpdateCustomer();
  const saving = create.isPending || update.isPending;
  const [draft, setDraft] = useState<CustomerDraft>(emptyCustomer);
  const change = (patch: Partial<CustomerDraft>) => setDraft((current) => ({ ...current, ...patch }));

  useEffect(() => {
    if (isEdit && existing) setDraft(draftFromCustomer(existing as DBCustomer));
  }, [isEdit, existing]);

  const record = customerRecord(draft);
  const money = isEdit && id && invoices ? customerMoney(invoices, new Date()).get(id) ?? { count: 0, owed: 0, otherCurrency: false } : null;

  const save = async () => {
    const problem = customerSaveProblem(draft);
    if (problem) return void toast.error(problem);
    try {
      if (isEdit && id) await update.mutateAsync({ id, ...record });
      else await create.mutateAsync(record);
      toast.success(isEdit ? "Customer updated" : "Customer added");
      navigate("/app/customers");
    } catch (error) {
      toast.error("The customer wasn't saved", { description: error instanceof Error ? error.message : undefined });
    }
  };

  const header = (ready: boolean) => (
    <PageHeader
      title={isEdit ? "Edit customer" : "Add customer"}
      description={isEdit ? "Changes apply to new invoices. Invoices already sent stay as they were." : "Choose the type first. We then ask only for what that type needs."}
      actions={<>
        <Button variant="outline" asChild><Link to="/app/customers">Cancel</Link></Button>
        {ready && <Button onClick={save} disabled={saving} className="gap-2">{saving && <Loader2 className="h-4 w-4 animate-spin" />}{isEdit ? "Save changes" : "Save customer"}</Button>}
      </>}
    />
  );

  if (isEdit && !existing) {
    return (
      <div>
        {header(false)}
        <div className="p-4 md:px-8 md:py-6">
          <Card>{isLoading ? <p className="flex items-center justify-center py-20 text-muted-foreground"><Loader2 className="mr-2 h-4 w-4 animate-spin" />Loading customer…</p>
            : isError ? <LoadError subject="this customer" onRetry={() => void refetch()} retrying={isFetching} />
              : <p className="py-20 text-center text-muted-foreground">This customer no longer exists.</p>}</Card>
        </div>
      </div>
    );
  }

  return (
    <div>
      {header(true)}
      <div className="grid items-start gap-5 p-4 md:px-8 md:py-6 xl:grid-cols-[minmax(0,1fr)_20rem]">
        <div className="min-w-0 space-y-5">
          <CustomerFields draft={draft} onChange={change} customers={customers} ownId={isEdit ? id : undefined} />
          <FormSection title="For your team" note="Customers never see this.">
            <FormField label="Notes" optional>
              {(fieldId) => <Textarea id={fieldId} rows={3} value={draft.notes} onChange={(event) => change({ notes: event.target.value })} placeholder="Payment habits, who to call, special arrangements" className="resize-none bg-card" />}
            </FormField>
            {isEdit && (
              <label className="mt-5 flex items-center justify-between gap-4 rounded-xl bg-muted/50 p-4 text-sm">
                <span><span className="block font-medium">Active customer</span><span className="text-muted-foreground">Switch off to mark that you no longer sell to them.</span></span>
                <Switch checked={draft.status !== "Disabled"} onCheckedChange={(on) => change({ status: on ? "Active" : "Disabled" })} />
              </label>
            )}
          </FormSection>
        </div>
        <div className="space-y-5 xl:sticky xl:top-4">
          {money && (
            <Card className="panel-in border-0 bg-gradient-brand p-6 text-white shadow-elegant-lg">
              <p className="text-sm text-white/90">Owes you</p>
              <p className="mt-1 text-3xl font-semibold tracking-tight">{formatNGN(money.owed)}</p>
              <p className="mt-1 text-sm text-white/90">{money.otherCurrency ? "Plus invoices in other currencies. " : ""}{money.count} {money.count === 1 ? "invoice" : "invoices"} so far</p>
            </Card>
          )}
          <ReadyCard rows={customerChecks(record)} note={(ready) => ready
            ? isConsumer(record) ? "You can invoice this person now." : "You can send this customer invoices through NRS."
            : "You can save now and add the rest later. NRS needs all of it before you send an invoice."} />
        </div>
      </div>
    </div>
  );
}
