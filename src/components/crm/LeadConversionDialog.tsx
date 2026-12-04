import { useEffect, useMemo, useState } from "react";
import { ArrowRight, Search } from "lucide-react";
import { Button } from "@/components/ui/button";
import { Dialog, DialogContent, DialogDescription, DialogFooter, DialogHeader, DialogTitle } from "@/components/ui/dialog";
import { Input } from "@/components/ui/input";
import { Label } from "@/components/ui/label";
import { RadioGroup, RadioGroupItem } from "@/components/ui/radio-group";
import type { DBCustomer } from "@/hooks/useCompanyData";
import type { CrmLead } from "@/integrations/supabase/appSchema";
import { findCustomerMatches } from "@/lib/crm/customerMatches";

export function LeadConversionDialog({
  open,
  onOpenChange,
  lead,
  customers,
  isPending,
  onConvert,
}: {
  open: boolean;
  onOpenChange: (open: boolean) => void;
  lead: CrmLead | null;
  customers: DBCustomer[];
  isPending: boolean;
  onConvert: (leadId: string, customerId?: string) => Promise<void>;
}) {
  const [selection, setSelection] = useState("");
  const [search, setSearch] = useState("");
  const [errorMessage, setErrorMessage] = useState<string | null>(null);

  const exactMatches = useMemo(() => lead ? findCustomerMatches(lead, customers) : [], [customers, lead]);

  const availableCustomers = useMemo(() => {
    const query = search.trim().toLowerCase();
    return customers.filter((customer) => !query || [customer.name, customer.email, customer.phone, customer.tin]
      .some((value) => value?.toLowerCase().includes(query)));
  }, [customers, search]);

  useEffect(() => {
    if (!open) return;
    setSelection(exactMatches.length === 1 ? exactMatches[0].id : exactMatches.length === 0 ? "new" : "");
    setSearch("");
    setErrorMessage(null);
  }, [open, exactMatches]);

  const submit = async () => {
    if (!lead) return;
    if (selection === "new" && exactMatches.length > 0) {
      setErrorMessage("A matching customer exists. Link the lead to that customer instead of creating a duplicate.");
      return;
    }
    setErrorMessage(null);
    try {
      await onConvert(lead.id, selection === "new" ? undefined : selection);
      onOpenChange(false);
    } catch (error) {
      setErrorMessage(error instanceof Error ? error.message : "Conversion could not be completed.");
    }
  };

  return (
    <Dialog open={open} onOpenChange={onOpenChange}>
      <DialogContent className="sm:max-w-lg">
        <DialogHeader>
          <DialogTitle>Review customer match</DialogTitle>
          <DialogDescription>
            {lead ? `Convert ${lead.business_name || lead.full_name} into the existing customer directory.` : "Choose how to link this lead."}
          </DialogDescription>
        </DialogHeader>
        {exactMatches.length > 0 && (
          <div className="rounded-md border border-border bg-muted/40 p-3 text-sm">
            <p className="font-medium">Possible existing match{exactMatches.length > 1 ? "es" : ""} found</p>
            <p className="mt-1 text-muted-foreground">Review and link a match to avoid creating a duplicate customer.</p>
          </div>
        )}
        {customers.length > 0 && (
          <div className="relative">
            <Search aria-hidden="true" className="pointer-events-none absolute left-3 top-1/2 h-4 w-4 -translate-y-1/2 text-muted-foreground" />
            <Input aria-label="Search existing customers" placeholder="Search existing customers" value={search} onChange={(event) => setSearch(event.target.value)} className="pl-9" />
          </div>
        )}
        <RadioGroup value={selection} onValueChange={setSelection} className="max-h-64 overflow-y-auto">
          {availableCustomers.map((customer) => (
            <Label key={customer.id} htmlFor={`crm-customer-${customer.id}`} className="flex cursor-pointer items-start gap-3 rounded-md border border-border p-3">
              <RadioGroupItem id={`crm-customer-${customer.id}`} value={customer.id} className="mt-0.5" />
              <span className="min-w-0">
                <span className="block truncate font-medium">{customer.name}</span>
                <span className="block truncate text-sm text-muted-foreground">{[customer.email, customer.tin].filter(Boolean).join(" · ") || "No matching contact details"}</span>
              </span>
            </Label>
          ))}
          {exactMatches.length === 0 && (
            <Label htmlFor="crm-create-customer" className="flex cursor-pointer items-start gap-3 rounded-md border border-border p-3">
              <RadioGroupItem id="crm-create-customer" value="new" className="mt-0.5" />
              <span>
                <span className="block font-medium">Create a new customer</span>
                <span className="block text-sm text-muted-foreground">A canonical customer record will be created and linked to this lead.</span>
              </span>
            </Label>
          )}
        </RadioGroup>
        {errorMessage && <p role="alert" className="text-sm text-destructive">{errorMessage}</p>}
        <DialogFooter>
          <Button type="button" variant="outline" onClick={() => onOpenChange(false)}>Cancel</Button>
          <Button type="button" onClick={submit} disabled={!lead || !selection || isPending}>
            {isPending ? "Converting…" : "Confirm conversion"}
            {!isPending && <ArrowRight data-icon="inline-end" />}
          </Button>
        </DialogFooter>
      </DialogContent>
    </Dialog>
  );
}
