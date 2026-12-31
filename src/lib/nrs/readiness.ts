import { checkLine, checkParty, validateForNrsStrict, type StrictInput, type StrictIssue } from "../../../supabase/functions/_shared/strictValidators";

type AnyRow = Record<string, unknown>;
export interface ReadyRow { label: string; ok: boolean }

const PARTY_NAMES: Record<string, string> = {
  tin: "TIN", email: "email", address_line1: "street address", city: "city", state: "state", country: "country", phone: "phone number",
};
const LINE_NAMES: Record<string, string> = {
  description: "name", hsn_code: "NRS code", isic_code: "NRS code", product_category: "NRS code", service_category: "NRS code",
  unit_code: "unit", unit_price: "price", tax_category: "VAT", tax_rate: "VAT",
};
const lastPart = (field: string) => field.split(".").pop() ?? field;
const errors = (issues: StrictIssue[]) => issues.filter((issue) => issue.severity === "error");

/** A person's invoice needs only their name; NRS asks for the rest from businesses and government. */
export const isConsumer = (customer: AnyRow) => customer.buyer_type === "individual";

const customerIssues = (customer: AnyRow) => isConsumer(customer) ? [] : errors(checkParty(customer, "buyer", "Customer's"));
const productIssues = (product: AnyRow) => errors(checkLine({
  ...product, description: product.name, qty: 1, unit_price: product.price, discount_amount: 0,
}, 0));

export function customerChecks(customer: AnyRow): ReadyRow[] {
  const name = { label: "Name", ok: Boolean(String(customer.name ?? "").trim()) };
  if (isConsumer(customer)) return [name];
  const wrong = new Set(customerIssues(customer).map((issue) => lastPart(issue.field)));
  return [
    name,
    { label: "TIN or CAC number", ok: !wrong.has("tin") },
    { label: "Email", ok: !wrong.has("email") },
    { label: "Street address", ok: !wrong.has("address_line1") },
    { label: "State and city", ok: !wrong.has("state") && !wrong.has("city") },
    ...(wrong.has("phone") ? [{ label: "Phone number starting with +234", ok: false }] : []),
    ...(wrong.has("country") ? [{ label: "Country", ok: false }] : []),
  ];
}

/** What NRS needs about your own company, apart from the IDs it gives you. */
export function companyChecks(company: AnyRow): ReadyRow[] {
  const wrong = new Set(errors(checkParty(company, "supplier", "Your company's")).map((issue) => lastPart(issue.field)));
  return [
    { label: "Business name", ok: Boolean(String(company.name ?? "").trim() || String(company.legal_name ?? "").trim()) },
    { label: "TIN", ok: !wrong.has("tin") },
    { label: "Email", ok: !wrong.has("email") },
    { label: "Street address", ok: !wrong.has("address_line1") },
    { label: "State and city", ok: !wrong.has("state") && !wrong.has("city") },
    ...(wrong.has("phone") ? [{ label: "Phone number starting with +234", ok: false }] : []),
    ...(wrong.has("country") ? [{ label: "Country", ok: false }] : []),
  ];
}

export function productChecks(product: AnyRow): ReadyRow[] {
  const wrong = new Set(productIssues(product).map((issue) => LINE_NAMES[lastPart(issue.field)]));
  return [
    { label: "Name", ok: !wrong.has("name") },
    { label: "NRS code", ok: !wrong.has("NRS code") },
    { label: "Unit", ok: !wrong.has("unit") },
    { label: "Price and VAT", ok: !wrong.has("price") && !wrong.has("VAT") },
  ];
}

const isMissing = (issue: StrictIssue) => issue.code.endsWith("REQUIRED") && issue.code !== "TAX_RATE_REQUIRED";

function summary(issues: StrictIssue[], names: Record<string, string>, blank: (issue: StrictIssue) => boolean): string | null {
  const label = (rows: StrictIssue[]) => [...new Set(rows.map((issue) => names[lastPart(issue.field)] ?? "details"))];
  const missing = label(issues.filter(blank));
  const wrong = label(issues.filter((issue) => !blank(issue)));
  const say = (list: string[]) => list.join(" and ");
  if (missing.length > 2) return `${missing.length} details missing`;
  if (missing.length) return `${say(missing).replace(/^./, (first) => first.toUpperCase())} missing`;
  return wrong.length ? `Check ${say(wrong)}` : null;
}

/** What stops this customer going on an NRS invoice, in a few words. Null when nothing does. */
export const customerGap = (customer: AnyRow) => summary(customerIssues(customer), PARTY_NAMES, isMissing);

export const productGap = (product: AnyRow) => summary(productIssues(product), LINE_NAMES, (issue) => {
  const field = lastPart(issue.field);
  if (field === "hsn_code") return !String(product.hsn_code ?? product.item_classification_code ?? "").trim();
  if (field === "isic_code") return !String(product.isic_code ?? "").trim();
  return isMissing(issue) || field.endsWith("_category") && field !== "tax_category";
});

export type InvoiceArea = "customer" | "items" | "details" | "company";

/** Which part of the invoice a problem belongs to. */
export function issueArea(field: string): InvoiceArea {
  if (field.startsWith("supplier") || field.startsWith("company")) return "company";
  if (field.startsWith("line") || field === "invoice.lines") return "items";
  if (field.startsWith("buyer") || field === "invoice.transaction_type" || field === "invoice.invoice_kind") return "customer";
  return "details";
}

/** Where someone goes to correct a problem on a saved invoice. Null when they may not edit it. */
export function whereToFix(field: string, invoice: { id: string; customer_id: string | null }, canEdit: boolean): { to: string; label: string } | null {
  if (issueArea(field) === "company") return { to: "/app/settings", label: "Correct it in Settings" };
  if (field.startsWith("buyer") && invoice.customer_id) return { to: `/app/customers/${invoice.customer_id}/edit`, label: "Correct the customer" };
  return canEdit ? { to: `/app/invoices/${invoice.id}/edit`, label: "Edit the invoice" } : null;
}

/** The full NRS check on an invoice being written, sorted by where each problem is corrected. */
export function invoiceProblems(input: StrictInput, companyLoaded: boolean): Record<InvoiceArea, string[]> {
  const found: Record<InvoiceArea, string[]> = { customer: [], items: [], details: [], company: [] };
  for (const issue of validateForNrsStrict(input)) {
    // Totals are worked out when the invoice is saved, so there is nothing to compare yet.
    if (issue.code === "TOTAL_MISMATCH") continue;
    const area = issueArea(issue.field);
    if (area === "company" && !companyLoaded || area === "customer" && !input.customer) continue;
    found[area].push(issue.message);
  }
  if (!input.customer) found.customer.push("Choose a customer.");
  return found;
}

/** An invoice cannot be saved, even as a draft, until each line has its NRS code. */
export const needsNrsCode = (line: AnyRow, index = 0) =>
  errors(checkLine(line, index)).some((issue) => ["hsn_code", "isic_code", "product_category", "service_category"].includes(lastPart(issue.field)));
