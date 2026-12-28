import { useState } from "react";
import { Link } from "react-router-dom";
import { Building2, ChevronDown, CircleAlert, Globe2, Landmark, User } from "lucide-react";
import { NrsCodePicker } from "@/components/nrs/NrsCodePicker";
import { NrsPlaceFields } from "@/components/nrs/NrsPlaceFields";
import { ChoiceCards, FormField, FormSection, type Choice } from "@/components/shared/FormParts";
import { Input } from "@/components/ui/input";
import type { DBCustomer } from "@/hooks/useCompanyData";
import { COUNTRIES, countryName } from "@/lib/countries";
import { findSameCustomer, fullPhone, type BuyerType, type CustomerDraft } from "@/lib/customerDraft";
import { cn } from "@/lib/utils";

const TYPES: Choice<BuyerType>[] = [
  { value: "business", title: "Business", text: "A company or registered trader", icon: Building2 },
  { value: "government", title: "Government", text: "A ministry, agency or council", icon: Landmark },
  { value: "individual", title: "Individual", text: "A person buying for themselves", icon: User },
  { value: "foreign", title: "Foreign", text: "A customer outside Nigeria", icon: Globe2 },
];
const NAMES: Record<BuyerType, [title: string, name: string, example: string]> = {
  business: ["Business details", "Business name", "e.g. Adeola Ventures Ltd"],
  government: ["Government body details", "Name of the ministry or agency", "e.g. Lagos State Ministry of Works"],
  individual: ["Their details", "Full name", "e.g. Amina Bello"],
  foreign: ["Customer details", "Customer name", "e.g. Accra Trading Ltd"],
};
const LINK = "rounded text-sm font-medium text-primary hover:underline focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring";

/** Asks for the type first, then only for what that type needs. Used on the customer page and beside a new invoice. */
export function CustomerFields({ draft, onChange, customers, ownId, onUseExisting }: {
  draft: CustomerDraft; onChange: (patch: Partial<CustomerDraft>) => void; customers: readonly DBCustomer[]; ownId?: string;
  /** On an invoice, choosing the customer already saved is better than leaving the page. */
  onUseExisting?: (id: string) => void;
}) {
  const person = draft.buyer_type === "individual";
  const abroad = draft.buyer_type === "foreign" || draft.country_code !== "NG";
  const beside = Boolean(onUseExisting);
  const [moreOpen, setMoreOpen] = useState(false);
  const showExtra = !person || moreOpen || Boolean(draft.tin || draft.address_line1 || draft.state);
  const same = findSameCustomer(draft, customers, ownId);
  const [title, nameLabel, example] = NAMES[draft.buyer_type];

  const chooseType = (buyer_type: BuyerType) => onChange({
    buyer_type,
    country_code: buyer_type === "foreign" ? (draft.country_code === "NG" ? "" : draft.country_code) : draft.country_code || "NG",
  });

  const text = (key: "name" | "tin" | "rc_number" | "email" | "phone" | "address_line1" | "address_line2" | "city" | "postcode", placeholder?: string, type?: string) =>
    (id: string) => <Input id={id} type={type} value={draft[key]} placeholder={placeholder} onChange={(event) => onChange({ [key]: event.target.value })} className="h-11 bg-card" />;

  const taxNumber = (
    <FormField
      label={draft.idBy === "cac" ? "CAC number" : abroad ? "Tax number" : "Tax number (TIN)"} optional={person}
      hint={<button type="button" className={LINK} onClick={() => onChange({ idBy: draft.idBy === "cac" ? "tin" : "cac" })}>{draft.idBy === "cac" ? "Use the TIN instead" : "No TIN? Use the CAC number"}</button>}
    >
      {draft.idBy === "cac" ? text("rc_number", "e.g. 1234567") : text("tin", "e.g. 12345678-0001")}
    </FormField>
  );

  const address = (
    <div className="grid gap-5 sm:grid-cols-2">
      {abroad && (
        <div className="space-y-1.5 sm:col-span-2">
          <p className="text-sm font-medium">Country</p>
          <NrsCodePicker label="Country" value={draft.country_code} text={countryName(draft.country_code)} options={COUNTRIES} showCode={false} placeholder="Choose a country" className="h-11 bg-card" onSelect={(option) => onChange({ country_code: option.code, state: "", lga: "" })} />
        </div>
      )}
      <FormField label="Street address" className="sm:col-span-2">{text("address_line1", "Number and street")}</FormField>
      <NrsPlaceFields state={draft.state} lga={draft.lga} country={draft.country_code} labelClassName="block text-sm font-medium leading-5" fieldClassName="h-11 bg-card" onChange={onChange} />
      <FormField label="City">{text("city", "e.g. Ikeja")}</FormField>
      <FormField label="Postcode" optional>{text("postcode")}</FormField>
      <FormField label="Building or floor" optional className="sm:col-span-2">{text("address_line2")}</FormField>
    </div>
  );

  const details = (
    <div className="grid gap-5 sm:grid-cols-2">
      <FormField label={nameLabel} className={cn((person || beside) && "sm:col-span-2")}>{text("name", example)}</FormField>
      {!person && taxNumber}
      {same && (
        <div role="status" className="panel-in flex items-start gap-3 rounded-xl bg-warning/10 p-4 text-sm sm:col-span-2">
          <CircleAlert aria-hidden className="mt-0.5 h-4 w-4 shrink-0 text-amber-700 dark:text-amber-400" />
          <p className="min-w-0 flex-1 break-words"><span className="block font-semibold">You may already have this customer.</span>{same.customer.name} {same.why}.</p>
          {onUseExisting
            ? <button type="button" className={LINK} onClick={() => onUseExisting(same.customer.id)}>Use it</button>
            : <Link className={LINK} to={`/app/customers/${same.customer.id}/edit`}>Open it</Link>}
        </div>
      )}
      <FormField label="Email" optional={person}>{text("email", "accounts@company.com", "email")}</FormField>
      <FormField label="Phone" optional>
        {(id) => <Input id={id} type="tel" value={draft.phone} placeholder="0803 000 0000" onChange={(event) => onChange({ phone: event.target.value })} onBlur={() => onChange({ phone: fullPhone(draft.phone, draft.country_code) })} className="h-11 bg-card" />}
      </FormField>
    </div>
  );

  const extra = person ? (
    <div className="space-y-5">
      {!showExtra && <button type="button" className={cn(LINK, "inline-flex items-center gap-1.5")} onClick={() => setMoreOpen(true)}><ChevronDown aria-hidden className="h-4 w-4" />Add a TIN or address</button>}
      {showExtra && <><div className="grid gap-5 sm:grid-cols-2">{taxNumber}</div>{address}</>}
    </div>
  ) : address;

  const types = <ChoiceCards label="Type of customer" value={draft.buyer_type} choices={TYPES} onChange={chooseType} />;
  if (beside) return <div className="space-y-6">{types}{details}{extra}</div>;
  return (
    <>
      <FormSection title="Who are you selling to?">{types}</FormSection>
      <FormSection title={title} note={person ? "NRS needs only their name." : "NRS checks these on every invoice you send to this customer."}>{details}</FormSection>
      <FormSection title="Address" note={person ? "Optional for a person." : undefined}>{extra}</FormSection>
    </>
  );
}
