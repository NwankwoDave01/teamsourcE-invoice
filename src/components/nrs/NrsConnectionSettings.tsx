import { useState } from "react";
import { CheckCircle2, ChevronDown, Circle, Loader2 } from "lucide-react";
import { toast } from "sonner";
import { Button } from "@/components/ui/button";
import { Card } from "@/components/ui/card";
import { Collapsible, CollapsibleContent, CollapsibleTrigger } from "@/components/ui/collapsible";
import { Input } from "@/components/ui/input";
import { Label } from "@/components/ui/label";
import { Select, SelectContent, SelectItem, SelectTrigger, SelectValue } from "@/components/ui/select";
import { NrsListsCard } from "@/components/nrs/NrsListsCard";
import { TaxpayerCredentials } from "@/components/nrs/TaxpayerCredentials";
import { useAuth } from "@/contexts/AuthContext";
import { useUpdateCompany, type DBCompany } from "@/hooks/useCompanyData";
import { useNrsCredentialStatus } from "@/hooks/useNrsCredentials";
import type { NrsCompanyExtra } from "@/integrations/supabase/nrsTypes";
import { companySaveError } from "@/lib/companySaveError";
import { cn } from "@/lib/utils";
import { validateNrsBaseUrl } from "../../../supabase/functions/_shared/nrsBaseUrl";

type NrsCompany = DBCompany & Partial<NrsCompanyExtra>;

/** The published NRS addresses. They are filled in only when an administrator asks for them. */
const NRS_ADDRESSES = {
  sandbox: "https://sandbox.einvoice.nrs.gov.ng",
  production: "https://einvoice.nrs.gov.ng",
};

const MODE_NAMES: Record<string, string> = { sandbox: "Testing (sandbox)", production: "Live" };

function valuesFrom(company: NrsCompany) {
  return {
    nrs_environment: company.nrs_environment ?? "sandbox",
    nrs_business_id: company.nrs_business_id ?? "",
    nrs_service_id: company.nrs_service_id ?? "",
    nrs_sandbox_base_url: company.nrs_sandbox_base_url ?? "",
    nrs_production_base_url: company.nrs_production_base_url ?? "",
  };
}

export function NrsConnectionSettings({ company, isAdmin }: { company: NrsCompany; isAdmin: boolean }) {
  const { user, roles } = useAuth();
  const update = useUpdateCompany();
  const saved = valuesFrom(company);
  const [nrs, setNrs] = useState(saved);
  const [advancedOpen, setAdvancedOpen] = useState(false);
  const set = (key: keyof typeof nrs) => (value: string) => setNrs((prev) => ({ ...prev, [key]: value }));
  const changed = JSON.stringify(nrs) !== JSON.stringify(saved);

  const save = async (event: React.FormEvent) => {
    event.preventDefault();
    if (!isAdmin) return;
    const addresses: Record<"nrs_sandbox_base_url" | "nrs_production_base_url", string | null> = { nrs_sandbox_base_url: null, nrs_production_base_url: null };
    for (const mode of ["sandbox", "production"] as const) {
      const key = `nrs_${mode}_base_url` as const;
      // Only the address in use has to be there; the other is checked when it is filled in.
      if (!nrs[key].trim() && mode !== nrs.nrs_environment) continue;
      const check = validateNrsBaseUrl(nrs[key], mode);
      if (check.ok === false) {
        setAdvancedOpen(true);
        toast.error(`Check the NRS ${mode === "sandbox" ? "testing" : "live"} address`, {
          description: nrs[key].trim() ? `It should be ${NRS_ADDRESSES[mode]}` : "It is missing. Fill it in under Advanced.",
        });
        return;
      }
      addresses[key] = check.origin;
    }
    const next = {
      nrs_environment: nrs.nrs_environment,
      nrs_business_id: nrs.nrs_business_id.trim(),
      nrs_service_id: nrs.nrs_service_id.trim(),
      ...addresses,
    };
    try {
      await update.mutateAsync({ id: company.id, ...next } as Parameters<typeof update.mutateAsync>[0]);
      setNrs({ ...next, nrs_sandbox_base_url: next.nrs_sandbox_base_url ?? "", nrs_production_base_url: next.nrs_production_base_url ?? "" });
      toast.success("NRS details saved");
    } catch (error) {
      toast.error("NRS details not saved", { description: companySaveError(error) });
    }
  };

  return (
    <div className="space-y-4">
      {isAdmin && <ConnectionStatus company={company} environment={saved.nrs_environment} />}

      <Card className="p-6 shadow-elegant-sm">
        <form onSubmit={save} className="space-y-4">
          <div>
            <h3 className="text-base font-semibold">NRS details</h3>
            <p className="mt-1 text-sm text-muted-foreground">
              NRS gives you these two IDs when you register for e-invoicing. Your TIN and legal name are on the Company tab.
            </p>
          </div>
          <div className="grid gap-4 md:grid-cols-3">
            <div className="space-y-1.5">
              <Label htmlFor="nrs-mode">Mode</Label>
              <Select value={nrs.nrs_environment} onValueChange={set("nrs_environment")} disabled={!isAdmin || update.isPending}>
                <SelectTrigger id="nrs-mode"><SelectValue /></SelectTrigger>
                <SelectContent>
                  <SelectItem value="sandbox">{MODE_NAMES.sandbox}</SelectItem>
                  <SelectItem value="production">{MODE_NAMES.production}</SelectItem>
                </SelectContent>
              </Select>
              <p className="text-xs text-muted-foreground">
                {nrs.nrs_environment === "production"
                  ? "Live invoices are real tax records and need their own live keys."
                  : "Test invoices are not real tax records."}
              </p>
            </div>
            <div className="space-y-1.5">
              <Label htmlFor="nrs-business-id">Business ID</Label>
              <Input id="nrs-business-id" value={nrs.nrs_business_id} onChange={(e) => set("nrs_business_id")(e.target.value)} disabled={!isAdmin} />
              <p className="text-xs text-muted-foreground">Identifies your company to NRS.</p>
            </div>
            <div className="space-y-1.5">
              <Label htmlFor="nrs-service-id">Service ID</Label>
              <Input id="nrs-service-id" value={nrs.nrs_service_id} onChange={(e) => set("nrs_service_id")(e.target.value)} disabled={!isAdmin} />
              <p className="text-xs text-muted-foreground">8 letters or numbers. It becomes part of each invoice's reference number.</p>
            </div>
          </div>

          {isAdmin && (
            <Collapsible open={advancedOpen} onOpenChange={setAdvancedOpen}>
              <CollapsibleTrigger asChild>
                <Button type="button" variant="ghost" size="sm" className="-ml-3 gap-1.5 text-muted-foreground">
                  <ChevronDown className={cn("h-4 w-4 transition-transform", advancedOpen && "rotate-180")} />
                  Advanced
                </Button>
              </CollapsibleTrigger>
              <CollapsibleContent className="space-y-3 pt-3">
                <div className="grid gap-4 md:grid-cols-2">
                  <div className="space-y-1.5">
                    <Label htmlFor="nrs-sandbox-url">NRS testing address</Label>
                    <Input id="nrs-sandbox-url" value={nrs.nrs_sandbox_base_url} onChange={(e) => set("nrs_sandbox_base_url")(e.target.value)} />
                  </div>
                  <div className="space-y-1.5">
                    <Label htmlFor="nrs-production-url">NRS live address</Label>
                    <Input id="nrs-production-url" value={nrs.nrs_production_base_url} onChange={(e) => set("nrs_production_base_url")(e.target.value)} />
                  </div>
                </div>
                <div className="flex flex-wrap items-center gap-3">
                  <Button type="button" variant="outline" size="sm" onClick={() => setNrs((prev) => ({
                    ...prev, nrs_sandbox_base_url: NRS_ADDRESSES.sandbox, nrs_production_base_url: NRS_ADDRESSES.production,
                  }))}>
                    Fill in the NRS addresses
                  </Button>
                  <p className="text-xs text-muted-foreground">Where invoices are sent. You should not need to change these.</p>
                </div>
              </CollapsibleContent>
            </Collapsible>
          )}

          {isAdmin && (
            <div className="flex justify-end gap-2">
              <Button type="button" variant="outline" onClick={() => setNrs(saved)} disabled={!changed || update.isPending}>Undo changes</Button>
              <Button type="submit" disabled={!changed || update.isPending}>
                {update.isPending && <Loader2 className="mr-2 h-4 w-4 animate-spin" />}
                Save NRS details
              </Button>
            </div>
          )}
        </form>
      </Card>

      {isAdmin && (
        <TaxpayerCredentials
          key={`${user?.id}:${company.id}:${saved.nrs_environment}`}
          companyName={company.name}
          environment={saved.nrs_environment}
          environmentUnsaved={update.isPending || nrs.nrs_environment !== saved.nrs_environment}
        />
      )}

      {(isAdmin || roles.includes("finance_officer")) && <NrsListsCard key={company.id} companyId={company.id} />}
    </div>
  );
}

/** What is saved, and what is still missing. It never claims that NRS has accepted anything. */
function ConnectionStatus({ company, environment }: { company: NrsCompany; environment: string }) {
  const status = useNrsCredentialStatus(environment);
  const keys = status.data?.environment === environment ? status.data : undefined;
  const address = validateNrsBaseUrl(environment === "production" ? company.nrs_production_base_url : company.nrs_sandbox_base_url, environment);
  const steps = [
    { label: "Company TIN", done: Boolean(company.tin?.trim()) },
    { label: "Business ID", done: Boolean(company.nrs_business_id?.trim()) },
    { label: "Service ID", done: /^[A-Za-z0-9]{8}$/.test(company.nrs_service_id?.trim() ?? "") },
    { label: "NRS keys", done: keys?.api_key_configured === true && keys.api_secret_configured === true },
    { label: "Certificate", done: keys?.crypto_configured === true && !keys.crypto_validation_error },
    // Filled in under Advanced, so it is listed only when it needs attention.
    ...(address.ok ? [] : [{ label: "NRS address (under Advanced)", done: false }]),
  ];
  const missing = steps.filter((step) => !step.done).length;
  const live = environment === "production";

  return (
    <Card className="p-6 shadow-elegant-sm">
      <h3 className="text-base font-semibold">
        {status.isLoading ? "Checking your NRS setup…"
          : !keys ? "Your NRS setup could not be checked"
          : missing === 0 ? (live ? "Setup complete for live invoices" : "Setup complete for test invoices")
          : `${missing} ${missing === 1 ? "thing" : "things"} left to set up`}
      </h3>
      {!status.isLoading && (
        <p className="mt-1 text-sm text-muted-foreground">
          {!keys ? "Refresh the page to try again."
            : missing === 0 ? "Approved invoices are sent straight to NRS to be checked and signed."
            : "Invoices can't be sent to NRS until everything here is ticked."}
        </p>
      )}
      {keys && (
        <ul className="mt-4 flex flex-wrap gap-x-6 gap-y-2 text-sm" aria-label="NRS setup">
          {steps.map((step) => (
            <li key={step.label} className={cn("flex items-center gap-1.5", !step.done && "text-muted-foreground")}>
              {step.done ? <CheckCircle2 className="h-4 w-4 text-success" aria-hidden="true" /> : <Circle className="h-4 w-4" aria-hidden="true" />}
              {step.label}
              <span className="sr-only">{step.done ? "added" : "missing"}</span>
            </li>
          ))}
        </ul>
      )}
    </Card>
  );
}
