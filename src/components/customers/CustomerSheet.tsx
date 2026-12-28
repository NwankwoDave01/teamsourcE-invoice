import { useState } from "react";
import { Loader2 } from "lucide-react";
import { toast } from "sonner";
import { CustomerFields } from "@/components/customers/CustomerFields";
import { ReadyPill } from "@/components/nrs/Readiness";
import { Button } from "@/components/ui/button";
import { Sheet, SheetContent, SheetDescription, SheetTitle } from "@/components/ui/sheet";
import { useCreateCustomer, useUpdateCustomer, type DBCustomer } from "@/hooks/useCompanyData";
import { customerRecord, customerSaveProblem, draftFromCustomer, emptyCustomer } from "@/lib/customerDraft";
import { customerGap } from "@/lib/nrs/readiness";

/** Adds or corrects a customer beside the invoice, so the invoice is never lost. Mounted only while open. */
export function CustomerSheet({ customer, name, customers, onClose, onSaved }: {
  customer: DBCustomer | null; name?: string; customers: readonly DBCustomer[]; onClose: () => void; onSaved: (customer: DBCustomer) => void;
}) {
  const [draft, setDraft] = useState(() => customer ? draftFromCustomer(customer) : { ...emptyCustomer(), name: name ?? "" });
  const create = useCreateCustomer();
  const update = useUpdateCustomer();
  const saving = create.isPending || update.isPending;
  const record = customerRecord(draft);

  const save = async () => {
    const problem = customerSaveProblem(draft);
    if (problem) return void toast.error(problem);
    try {
      const saved = customer ? await update.mutateAsync({ id: customer.id, ...record }) : await create.mutateAsync(record);
      toast.success(customer ? "Customer updated" : "Customer added");
      onSaved(saved as DBCustomer);
    } catch (error) {
      toast.error("The customer wasn't saved", { description: error instanceof Error ? error.message : undefined });
    }
  };

  return (
    <Sheet open onOpenChange={(open) => { if (!open && !saving) onClose(); }}>
      <SheetContent overlayClassName="bg-slate-900/40" className="flex w-full flex-col gap-0 bg-card p-0 sm:inset-y-3 sm:right-3 sm:h-auto sm:w-[34rem] sm:max-w-[calc(100vw-1.5rem)] sm:rounded-2xl sm:border">
        <div className="p-6 pb-4 pr-12">
          <SheetTitle className="text-xl">{customer ? "Correct customer" : "New customer"}</SheetTitle>
          <SheetDescription>Your invoice stays exactly as you left it.</SheetDescription>
        </div>
        <div className="min-h-0 flex-1 overflow-y-auto px-6 pb-6 pt-1">
          <CustomerFields draft={draft} onChange={(patch) => setDraft((current) => ({ ...current, ...patch }))} customers={customers} ownId={customer?.id}
            onUseExisting={(id) => { const found = customers.find((row) => row.id === id); if (found) onSaved(found); }} />
        </div>
        <div className="flex flex-wrap items-center justify-end gap-2 border-t border-border p-5">
          {draft.name.trim() && <span className="mr-auto"><ReadyPill gap={customerGap(record)} /></span>}
          <Button type="button" variant="outline" onClick={onClose} disabled={saving}>Cancel</Button>
          <Button type="button" onClick={save} disabled={saving} className="gap-2">{saving && <Loader2 className="h-4 w-4 animate-spin" />}{customer ? "Save customer" : "Save and use on this invoice"}</Button>
        </div>
      </SheetContent>
    </Sheet>
  );
}
