import type { DBCustomer } from "@/hooks/useCompanyData";
import { partyTin } from "../../supabase/functions/_shared/nrsMap";

export type BuyerType = "business" | "individual" | "government" | "foreign";
export interface CustomerDraft {
  name: string; tin: string; status: "Active" | "Invited" | "Disabled"; city: string; email: string; phone: string;
  buyer_type: BuyerType; rc_number: string; address_line1: string; address_line2: string; state: string; lga: string;
  postcode: string; country_code: string; notes: string;
  /** Whether the customer is identified by TIN or by CAC number. Not saved. */
  idBy: "tin" | "cac";
}

export const emptyCustomer = (): CustomerDraft => ({
  name: "", tin: "", status: "Active", city: "", email: "", phone: "", buyer_type: "business", rc_number: "", address_line1: "",
  address_line2: "", state: "", lga: "", postcode: "", country_code: "NG", notes: "", idBy: "tin",
});

const isNrsCac = (value: string) => value.toUpperCase().startsWith("RN-");

export function draftFromCustomer(customer: DBCustomer): CustomerDraft {
  const rc = customer.rc_number ?? "";
  return {
    name: customer.name, tin: customer.tin ?? "", status: customer.status ?? "Active", city: customer.city ?? "",
    email: customer.email ?? "", phone: customer.phone ?? "", buyer_type: (customer.buyer_type as BuyerType) ?? "business",
    rc_number: isNrsCac(rc) ? rc.slice(3) : rc, address_line1: customer.address_line1 ?? "", address_line2: customer.address_line2 ?? "",
    state: customer.state ?? "", lga: customer.lga ?? "", postcode: customer.postcode ?? "", country_code: customer.country_code ?? "NG",
    notes: customer.notes ?? "", idBy: isNrsCac(rc) && !customer.tin?.trim() ? "cac" : "tin",
  };
}

/** NRS wants +2348012345678; most people type 08012345678. Other shapes are left for the check to point out. */
export function fullPhone(phone: string, country: string): string {
  const digits = phone.replace(/[\s().-]/g, "");
  if (country !== "NG") return phone.trim();
  if (/^0[789]\d{9}$/.test(digits)) return `+234${digits.slice(1)}`;
  return /^234[789]\d{9}$/.test(digits) ? `+${digits}` : phone.trim();
}

/** The record as it will be saved. */
export function customerRecord({ idBy, ...draft }: CustomerDraft) {
  const cac = draft.rc_number.trim().replace(/^(RC|RN)[\s-]*/i, "");
  return {
    ...draft,
    name: draft.name.trim(),
    email: draft.email.trim(),
    phone: fullPhone(draft.phone, draft.country_code),
    tin: idBy === "cac" ? "" : draft.tin.trim(),
    rc_number: idBy === "cac" ? (cac ? `RN-${cac}` : "") : draft.rc_number.trim(),
    notes: draft.notes.trim() || null,
  };
}

/** Why it cannot be saved yet, or null. Missing NRS details are shown, not refused: they can be added later. */
export function customerSaveProblem(draft: CustomerDraft): string | null {
  if (!draft.name.trim()) return "Enter the customer's name.";
  if (!draft.country_code) return "Choose the customer's country.";
  return null;
}

const plain = (value: string | null | undefined) => (value ?? "").toLowerCase().replace(/[^a-z0-9]/g, "");

/** Another customer that looks like the same one. */
export function findSameCustomer(draft: CustomerDraft, customers: readonly DBCustomer[], ownId?: string) {
  const record = customerRecord(draft);
  const id = plain(partyTin(record));
  const name = plain(record.name);
  const others = customers.filter((customer) => customer.id !== ownId);
  const sameId = id.length >= 6 && others.find((customer) => plain(partyTin(customer)) === id);
  if (sameId) return { customer: sameId, why: draft.idBy === "cac" ? "has the same CAC number" : "has the same TIN" };
  const sameName = name.length >= 3 && others.find((customer) => plain(customer.name) === name);
  return sameName ? { customer: sameName, why: "has the same name" } : null;
}
