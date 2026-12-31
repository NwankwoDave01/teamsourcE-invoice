import { useEffect, useState, type FormEvent } from "react";
import { Building2, Loader2, MapPin, Phone } from "lucide-react";
import { toast } from "sonner";
import { CARD } from "@/components/accounting/AccountingLook";
import { NrsPlaceFields } from "@/components/nrs/NrsPlaceFields";
import { ReadyCard } from "@/components/nrs/Readiness";
import { SettingsCard } from "@/components/settings/SettingsCard";
import { FormField } from "@/components/shared/FormParts";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { useUpdateCompany, type DBCompany } from "@/hooks/useCompanyData";
import { companySaveError } from "@/lib/companySaveError";
import { partyFacts } from "@/lib/invoiceDocument";
import { companyChecks } from "@/lib/nrs/readiness";
import { cn } from "@/lib/utils";

const FIELDS = [
  "name", "tin", "industry", "legal_name", "rc_number", "vat_number", "email", "phone", "address_line1",
  "address_line2", "city", "state", "lga", "postcode", "country_code", "industry_code",
] as const;
type CompanyForm = Record<(typeof FIELDS)[number], string>;

function formFrom(company: DBCompany): CompanyForm {
  const form = Object.fromEntries(FIELDS.map((key) => [key, company[key] ?? ""])) as CompanyForm;
  return { ...form, country_code: form.country_code || "NG" };
}

export function CompanySettings({ company, canEdit }: { company: DBCompany; canEdit: boolean }) {
  const update = useUpdateCompany();
  const [form, setForm] = useState(() => formFrom(company));
  useEffect(() => setForm(formFrom(company)), [company]);
  const saved = formFrom(company);
  const changed = FIELDS.some((key) => form[key] !== saved[key]);

  const save = async (event: FormEvent) => {
    event.preventDefault();
    if (!canEdit || !changed) return;
    try {
      await update.mutateAsync({ id: company.id, ...form });
      toast.success("Company details saved");
    } catch (error) {
      toast.error("Company details not saved", { description: companySaveError(error) });
    }
  };
  const text = (key: keyof CompanyForm, label: string, { optional, ...input }: { optional?: boolean; type?: string; placeholder?: string } = {}) => (
    <FormField label={label} optional={optional}>
      {(id) => <Input id={id} {...input} value={form[key]} onChange={(event) => setForm((before) => ({ ...before, [key]: event.target.value }))} />}
    </FormField>
  );
  const grid = "grid gap-4 md:grid-cols-2";

  return (
    <form onSubmit={save} className="grid gap-4 xl:grid-cols-[minmax(0,1fr)_17rem] xl:items-start">
      <fieldset disabled={!canEdit} className="min-w-0 space-y-4">
        <SettingsCard icon={Building2} hue="blue" title="Your business" note="Used on every invoice and sent to NRS.">
          <div className={grid}>
            {text("name", "Business name")}
            {text("legal_name", "Legal name", { placeholder: "As registered with CAC" })}
            {text("tin", "TIN")}
            {text("rc_number", "RC number", { optional: true })}
            {text("vat_number", "VAT number", { optional: true })}
            {text("industry", "Industry", { optional: true })}
            {text("industry_code", "Industry code", { optional: true })}
          </div>
        </SettingsCard>
        <SettingsCard icon={Phone} hue="green" title="How customers reach you" note="Printed on your invoices.">
          <div className={grid}>{text("email", "Email", { type: "email", placeholder: "billing@company.com" })}{text("phone", "Phone", { placeholder: "+2348012345678" })}</div>
        </SettingsCard>
        <SettingsCard icon={MapPin} hue="orange" title="Address" note="NRS checks the state and local government.">
          <div className={grid}>
            {text("address_line1", "Street address")}
            {text("address_line2", "Building or floor", { optional: true })}
            {text("city", "City")}
            <NrsPlaceFields state={form.state} lga={form.lga} country={form.country_code} labelClassName="block text-sm font-medium leading-5" onChange={(place) => setForm((before) => ({ ...before, ...place }))} />
            {text("postcode", "Postcode", { optional: true })}
            <FormField label="Country" hint="Two letters. NG is Nigeria.">
              {(id) => <Input id={id} value={form.country_code} maxLength={2} onChange={(event) => setForm((before) => ({ ...before, country_code: event.target.value.toUpperCase() }))} />}
            </FormField>
          </div>
        </SettingsCard>
      </fieldset>

      <aside className="space-y-4">
        <section aria-labelledby="on-invoices" className={cn(CARD, "p-5")}>
          <h2 id="on-invoices" className="text-sm font-medium text-muted-foreground">On your invoices</h2>
          <div className="mt-3 break-words rounded-xl border border-border p-4 text-sm">
            <p className="font-semibold">{form.name || "Your business name"}</p>
            {partyFacts(form, true).map((line) => <p key={line} className="mt-1 text-muted-foreground">{line}</p>)}
          </div>
        </section>
        <ReadyCard rows={companyChecks(form)} note={(ready) => ready ? "Everything NRS needs about your company is filled in." : "Invoices can’t be sent to NRS until these are filled in."} />
      </aside>

      {canEdit && changed && (
        <div className={cn(CARD, "panel-in sticky bottom-4 z-10 flex flex-wrap items-center justify-between gap-3 px-5 py-3 shadow-elegant-lg xl:col-span-2")}>
          <p className="text-sm font-medium">You have changes that are not saved</p>
          <div className="flex gap-2">
            <Button type="button" variant="outline" disabled={update.isPending} onClick={() => setForm(formFrom(company))}>Undo changes</Button>
            <Button type="submit" disabled={update.isPending}>{update.isPending && <Loader2 className="mr-2 h-4 w-4 animate-spin" />}Save changes</Button>
          </div>
        </div>
      )}
    </form>
  );
}
