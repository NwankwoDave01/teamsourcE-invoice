import { useState } from "react";
import { CheckCircle2, ChevronDown, Circle, FlaskConical, IdCard, Loader2, Radio } from "lucide-react";
import { toast } from "sonner";
import { BLUE_PANEL, CARD, HuePill } from "@/components/accounting/AccountingLook";
import { SettingsCard } from "@/components/settings/SettingsCard";
import { FormField } from "@/components/shared/FormParts";
import { AlertDialog, AlertDialogAction, AlertDialogCancel, AlertDialogContent, AlertDialogDescription, AlertDialogFooter, AlertDialogHeader, AlertDialogTitle } from "@/components/ui/alert-dialog";
import { Button } from "@/components/ui/button";
import { Collapsible, CollapsibleContent, CollapsibleTrigger } from "@/components/ui/collapsible";
import { Input } from "@/components/ui/input";
import { NrsLogo } from "@/components/nrs/Readiness";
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

const MODES = [
  { id: "sandbox", icon: FlaskConical, name: "Testing", note: "Practise safely. Test invoices are not real tax records." },
  { id: "production", icon: Radio, name: "Live", note: "Real tax records. Live needs its own keys and certificate." },
];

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
  const [asked, setAsked] = useState<string | null>(null);
  const [advancedOpen, setAdvancedOpen] = useState(false);
  const set = (key: keyof typeof nrs) => (value: string) => setNrs((prev) => ({ ...prev, [key]: value }));
  const changed = JSON.stringify(nrs) !== JSON.stringify(saved);

  const commit = async (values: typeof nrs, done: string) => {
    const addresses: Record<"nrs_sandbox_base_url" | "nrs_production_base_url", string | null> = { nrs_sandbox_base_url: null, nrs_production_base_url: null };
    for (const mode of ["sandbox", "production"] as const) {
      const key = `nrs_${mode}_base_url` as const;
      // Only the address in use has to be there; the other is checked when it is filled in.
      if (!values[key].trim() && mode !== values.nrs_environment) continue;
      const check = validateNrsBaseUrl(values[key], mode);
      if (check.ok === false) {
        setAdvancedOpen(true);
        toast.error(`Check the NRS ${mode === "sandbox" ? "testing" : "live"} address`, {
          description: values[key].trim() ? `It should be ${NRS_ADDRESSES[mode]}` : "It is missing. Fill it in under Advanced.",
        });
        return;
      }
      addresses[key] = check.origin;
    }
    const next = {
      nrs_environment: values.nrs_environment,
      nrs_business_id: values.nrs_business_id.trim(),
      nrs_service_id: values.nrs_service_id.trim(),
      ...addresses,
    };
    try {
      await update.mutateAsync({ id: company.id, ...next } as Parameters<typeof update.mutateAsync>[0]);
      setNrs({ ...next, nrs_sandbox_base_url: next.nrs_sandbox_base_url ?? "", nrs_production_base_url: next.nrs_production_base_url ?? "" });
      toast.success(done);
    } catch (error) {
      toast.error("NRS details not saved", { description: companySaveError(error) });
    }
  };
  const save = (event: React.FormEvent) => {
    event.preventDefault();
    if (isAdmin && changed) void commit(nrs, "NRS details saved");
  };
  const switchMode = async () => {
    if (!isAdmin || changed || !asked) return;
    await commit({ ...nrs, nrs_environment: asked }, asked === "production" ? "NRS is now live" : "NRS is now on Testing");
    setAsked(null);
  };

  return (
    <div className="space-y-4">
      {isAdmin && <ConnectionStatus company={company} environment={saved.nrs_environment} />}

      <section aria-labelledby="nrs-mode" className={cn(CARD, "p-5")}>
        <h2 id="nrs-mode" className="font-semibold">Testing or live?</h2>
        <ul className="mt-4 grid gap-3 md:grid-cols-2">{MODES.map(({ id, icon: Icon, name, note }) => {
          const on = saved.nrs_environment === id;
          return (
            <li key={id} className={cn("rounded-xl border p-4 text-sm", on ? "border-primary bg-accent shadow-[inset_0_0_0_1px_hsl(var(--primary))]" : "border-border")}>
              <div className="flex min-h-9 flex-wrap items-center gap-2">
                <Icon aria-hidden className={cn("h-5 w-5", on ? "text-primary" : "text-muted-foreground")} /><h3 className="flex-1 font-semibold">{name}</h3>
                {on ? <HuePill hue="blue" label="In use now" /> : isAdmin && <Button type="button" size="sm" variant="outline" disabled={changed || update.isPending} onClick={() => setAsked(id)}>Switch to {name.toLowerCase()}</Button>}
              </div>
              <p className="mt-1.5 text-muted-foreground">{note}</p>
            </li>
          );
        })}</ul>
        {isAdmin && changed && <p className="mt-3 text-sm text-muted-foreground">Save or undo your changes below before you switch.</p>}
      </section>

      <form onSubmit={save} className="space-y-4">
        <SettingsCard icon={IdCard} hue="blue" title="Your NRS IDs" note="NRS gives you these when you register for e-invoicing.">
          <div className="grid gap-4 md:grid-cols-2">
            <FormField label="Business ID" hint="Identifies your company to NRS.">{(id) => <Input id={id} value={nrs.nrs_business_id} onChange={(e) => set("nrs_business_id")(e.target.value)} disabled={!isAdmin} />}</FormField>
            <FormField label="Service ID" hint="8 letters or numbers. It becomes part of each invoice’s reference number.">{(id) => <Input id={id} value={nrs.nrs_service_id} onChange={(e) => set("nrs_service_id")(e.target.value)} disabled={!isAdmin} />}</FormField>
          </div>
        </SettingsCard>

        {isAdmin && (
          <Collapsible open={advancedOpen} onOpenChange={setAdvancedOpen} className={cn(CARD, "px-5 py-4")}>
            <CollapsibleTrigger className="flex w-full flex-wrap items-center gap-x-3 gap-y-1 rounded text-left text-sm focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring">
              <ChevronDown aria-hidden className={cn("h-4 w-4 transition-transform", !advancedOpen && "-rotate-90")} /><span className="font-semibold">Advanced</span>
              <span className="text-muted-foreground">The NRS web addresses. You should not need to change these.</span>
            </CollapsibleTrigger>
            <CollapsibleContent className="space-y-4 pt-4">
              <div className="grid gap-4 md:grid-cols-2">
                <FormField label="NRS testing address">{(id) => <Input id={id} value={nrs.nrs_sandbox_base_url} onChange={(e) => set("nrs_sandbox_base_url")(e.target.value)} />}</FormField>
                <FormField label="NRS live address">{(id) => <Input id={id} value={nrs.nrs_production_base_url} onChange={(e) => set("nrs_production_base_url")(e.target.value)} />}</FormField>
              </div>
              <Button type="button" variant="outline" size="sm" onClick={() => setNrs((prev) => ({
                ...prev, nrs_sandbox_base_url: NRS_ADDRESSES.sandbox, nrs_production_base_url: NRS_ADDRESSES.production,
              }))}>Fill in the NRS addresses</Button>
            </CollapsibleContent>
          </Collapsible>
        )}

        {isAdmin && changed && (
          <div className={cn(CARD, "panel-in sticky bottom-4 z-10 flex flex-wrap items-center justify-between gap-3 px-5 py-3 shadow-elegant-lg")}>
            <p className="text-sm font-medium">You have changes that are not saved</p>
            <div className="flex gap-2">
              <Button type="button" variant="outline" onClick={() => setNrs(saved)} disabled={update.isPending}>Undo changes</Button>
              <Button type="submit" disabled={update.isPending}>{update.isPending && <Loader2 className="mr-2 h-4 w-4 animate-spin" />}Save NRS details</Button>
            </div>
          </div>
        )}
      </form>

      {isAdmin && (
        <TaxpayerCredentials
          key={`${user?.id}:${company.id}:${saved.nrs_environment}`}
          companyName={company.name}
          environment={saved.nrs_environment}
          environmentUnsaved={update.isPending || nrs.nrs_environment !== saved.nrs_environment}
        />
      )}

      {(isAdmin || roles.includes("finance_officer")) && <NrsListsCard key={company.id} companyId={company.id} />}

      <AlertDialog open={asked !== null} onOpenChange={(open) => { if (!open && !update.isPending) setAsked(null); }}>
        <AlertDialogContent>
          <AlertDialogHeader>
            <AlertDialogTitle>{asked === "production" ? "Switch to live?" : "Switch to testing?"}</AlertDialogTitle>
            <AlertDialogDescription>
              {asked === "production"
                ? "From then on, every invoice you send is a real tax record. Live has its own keys and certificate, separate from testing. Until those are added here, no invoice can be sent."
                : "From then on, invoices you send are only tests and do not count as real tax records. Invoices already signed live stay as they are."}
            </AlertDialogDescription>
          </AlertDialogHeader>
          <AlertDialogFooter>
            <AlertDialogCancel disabled={update.isPending}>Cancel</AlertDialogCancel>
            <AlertDialogAction disabled={update.isPending} onClick={(event) => { event.preventDefault(); void switchMode(); }}>{update.isPending && <Loader2 className="mr-2 h-4 w-4 animate-spin" />}{asked === "production" ? "Switch to live" : "Switch to testing"}</AlertDialogAction>
          </AlertDialogFooter>
        </AlertDialogContent>
      </AlertDialog>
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
    <section aria-label="NRS setup" className={cn(BLUE_PANEL, "flex flex-wrap items-center justify-between gap-x-6 gap-y-4")}>
      <div className="min-w-0 flex-1 basis-80">
        <h2 className="text-xl font-bold">
          {status.isLoading ? "Checking your NRS setup…"
            : !keys ? "Your NRS setup could not be checked"
            : missing === 0 ? (live ? "You are ready to send live invoices" : "You are ready to send test invoices")
            : `${missing} ${missing === 1 ? "thing" : "things"} left to set up`}
        </h2>
        {!status.isLoading && (
          <p className="mt-1 text-white/90">
            {!keys ? "Refresh the page to try again."
              : missing === 0 ? "Approved invoices go straight to NRS to be checked and signed."
              : "Invoices can’t be sent to NRS until everything here is ticked."}
          </p>
        )}
        {keys && (
          <ul className="mt-4 flex flex-wrap gap-x-5 gap-y-2 text-sm" aria-label="NRS setup">
            {steps.map((step) => (
              <li key={step.label} className={cn("flex items-center gap-1.5", step.done ? "font-medium" : "rounded-md bg-white px-2 py-0.5 font-semibold text-primary")}>
                {step.done ? <CheckCircle2 className="h-4 w-4" aria-hidden="true" /> : <Circle className="h-4 w-4" aria-hidden="true" />}
                {step.label}
                <span className="sr-only">{step.done ? "added" : "missing"}</span>
              </li>
            ))}
          </ul>
        )}
      </div>
      <span className="grid h-20 place-items-center rounded-xl bg-white px-4 [&_img]:mb-0"><NrsLogo /></span>
    </section>
  );
}
