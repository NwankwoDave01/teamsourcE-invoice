/**
 * The one check an invoice must pass before it is sent to NRS. The screens use it to
 * show what is missing; the sending function runs it again and has the final say.
 *
 * Every rule comes from the NRS schema or from a reason NRS gave when it refused an
 * invoice. Errors stop sending; warnings do not.
 */
import { validateNrsInvoiceAmounts, type InvoiceAmountHeader, type InvoiceAmountLine } from "./invoiceMonetaryTotals.ts";
import { canBeOriginalInvoice, needsOriginalInvoice, normalizeInvoiceTypeCode } from "./nrsInvoiceType.ts";
import { deriveInvoiceKind, mapNrsLineClassification, partyPhone, partyTin, sendsBuyerParty } from "./nrsMap.ts";
import { OUT_OF_SCOPE_MESSAGE, normalizeTaxCategory } from "./taxCategory.ts";

export type StrictSeverity = "error" | "warning";

export interface StrictIssue {
  field: string;
  code: string;
  message: string;
  severity: StrictSeverity;
}

type AnyRow = Record<string, unknown>;

export interface StrictInput {
  invoice: AnyRow;
  lines: AnyRow[];
  company: AnyRow | null;
  customer: AnyRow | null;
  /** The invoice named as the original of a credit or debit note. */
  original?: AnyRow | null;
}

const EMAIL_RE = /^[^\s@]+@[^\s@]+\.[^\s@]{2,}$/;
const text = (value: unknown) => String(value ?? "").trim();
const e = (field: string, code: string, message: string): StrictIssue => ({ field, code, message, severity: "error" });
const w = (field: string, code: string, message: string): StrictIssue => ({ field, code, message, severity: "warning" });

function isRealDate(value: unknown): boolean {
  if (typeof value !== "string" || !/^\d{4}-\d{2}-\d{2}$/.test(value)) return false;
  const date = new Date(`${value}T00:00:00Z`);
  return !Number.isNaN(date.getTime()) && date.toISOString().slice(0, 10) === value;
}

/** Exported so the customer pages show what is missing with these same rules. */
export function checkParty(source: AnyRow | null, field: string, label: string): StrictIssue[] {
  const issues: StrictIssue[] = [];
  const tin = partyTin(source);
  if (!tin) issues.push(e(`${field}.tin`, "TIN_REQUIRED", `${label} TIN is missing.`));
  else if (!/\d/.test(tin)) issues.push(e(`${field}.tin`, "TIN_INVALID", `${label} TIN must contain numbers.`));
  else if (!tin.startsWith("RN-") && tin.replace(/\D/g, "").length < 8) {
    issues.push(w(`${field}.tin`, "TIN_SHORT", `${label} TIN looks short. Check it.`));
  }

  const email = text(source?.email);
  if (!email) issues.push(e(`${field}.email`, "EMAIL_REQUIRED", `${label} email address is missing.`));
  else if (!EMAIL_RE.test(email)) issues.push(e(`${field}.email`, "EMAIL_INVALID", `${label} email address "${email}" is not valid.`));

  for (const [column, name] of [["address_line1", "street address"], ["city", "city"], ["state", "state"]]) {
    if (!text(source?.[column])) issues.push(e(`${field}.${column}`, "REQUIRED", `${label} ${name} is missing.`));
  }
  if (!/^[A-Z]{2}$/.test((text(source?.country_code) || "NG").toUpperCase())) {
    issues.push(e(`${field}.country`, "COUNTRY_INVALID", `${label} country must be a two-letter code, such as NG.`));
  }

  const phone = partyPhone(source);
  if (phone && !/^\+[1-9]\d{6,14}$/.test(phone)) {
    issues.push(e(`${field}.phone`, "PHONE_INVALID", `${label} phone number must start with + and the country code, such as +2348012345678.`));
  }
  return issues;
}

/** Exported so the product pages show what is missing with these same rules. */
export function checkLine(line: AnyRow, index: number): StrictIssue[] {
  const issues: StrictIssue[] = [];
  const add = (field: string, code: string, message: string) =>
    issues.push(e(`line[${index}].${field}`, code, `Line ${index + 1}: ${message}`));

  if (!text(line.description)) add("description", "REQUIRED", "description is missing.");

  const quantity = Number(line.qty);
  const unitPrice = Number(line.unit_price);
  const discount = Number(line.discount_amount ?? 0);
  const rate = Number(line.tax_rate ?? 0);
  if (!Number.isFinite(quantity) || quantity <= 0) add("qty", "QTY_INVALID", "quantity must be greater than zero.");
  if (!Number.isFinite(unitPrice) || unitPrice < 0) add("unit_price", "PRICE_INVALID", "unit price cannot be negative.");
  if (!Number.isFinite(discount) || discount < 0) add("discount_amount", "DISCOUNT_INVALID", "discount cannot be negative.");
  else if (discount > quantity * unitPrice + 0.005) add("discount_amount", "DISCOUNT_INVALID", "discount is more than the line amount.");

  // NRS: "priceunit can not be more than in length or value 3".
  if (!/^[A-Za-z0-9]{2,3}$/.test(text(line.unit_code) || "EA")) {
    add("unit_code", "UNIT_INVALID", `"${text(line.unit_code)}" is not an NRS unit code. Choose a unit from the list.`);
  }

  const itemType = (text(line.item_type) || "goods").toLowerCase();
  if (itemType === "service") {
    const category = text(line.service_category);
    if (!/^\d{4}$/.test(text(line.isic_code))) add("isic_code", "ISIC_CODE_INVALID", "choose a four-digit NRS service (ISIC) code.");
    if (!category || category.length > 255) add("service_category", "SERVICE_CATEGORY_INVALID", "service category is missing or longer than 255 characters.");
  } else if (itemType === "goods") {
    const category = text(line.product_category);
    // NRS: "hsncode must be a valid hsn code (format: 0000.00)".
    if (!/^\d{4}\.\d{2}$/.test(text(mapNrsLineClassification(line).hsn_code))) add("hsn_code", "HSN_CODE_INVALID", "choose an NRS product (HSN) code, such as 1006.30.");
    if (!category || category.length > 255) add("product_category", "PRODUCT_CATEGORY_INVALID", "product category is missing or longer than 255 characters.");
  } else {
    add("item_type", "ITEM_TYPE_INVALID", "item type must be goods or service.");
  }

  const taxCategory = normalizeTaxCategory(line.tax_category ?? "S");
  if (!taxCategory) add("tax_category", "TAX_CATEGORY_INVALID", `"${text(line.tax_category)}" is not a VAT type. Choose Standard, Zero rated or Exempt.`);
  else if (taxCategory === "O") add("tax_category", "TAX_CATEGORY_NOT_IN_NRS_LIST", OUT_OF_SCOPE_MESSAGE);
  if (!Number.isFinite(rate) || rate < 0 || rate > 100) add("tax_rate", "TAX_RATE_INVALID", "tax rate must be between 0 and 100.");
  else if (taxCategory === "S" && rate === 0) add("tax_rate", "TAX_RATE_REQUIRED", "standard VAT needs a rate above zero. For 0%, choose Zero rated or Exempt.");

  return issues;
}

export function validateForNrsStrict({ invoice, lines, company, customer, original = null }: StrictInput): StrictIssue[] {
  const issues: StrictIssue[] = [];

  const type = normalizeInvoiceTypeCode(invoice.invoice_type);
  if ("reason" in type) {
    issues.push(type.reason === "missing"
      ? e("invoice.invoice_type", "INVOICE_TYPE_REQUIRED", "Invoice type is missing.")
      : e("invoice.invoice_type", "INVOICE_TYPE_UNSUPPORTED", "This invoice type is not on the NRS list."));
  } else if (needsOriginalInvoice(type.code)) {
    if (!original) {
      issues.push(e("invoice.original_invoice_id", "ORIGINAL_INVOICE_REQUIRED",
        "Credit and debit notes must name the invoice they correct. Edit this invoice and choose the original."));
    } else if (!canBeOriginalInvoice(original) || original.company_id !== invoice.company_id || original.id === invoice.id) {
      issues.push(e("invoice.original_invoice_id", "ORIGINAL_INVOICE_INVALID",
        "The original invoice has not been signed by NRS. Choose a signed invoice."));
    }
  }

  if (!/[A-Za-z0-9]/.test(text(invoice.number))) {
    issues.push(e("invoice.number", "REQUIRED", "Invoice number must contain at least one letter or number."));
  }
  if (!isRealDate(invoice.issue_date)) issues.push(e("invoice.issue_date", "DATE_INVALID", "Issue date is missing or not a real date."));
  if (text(invoice.due_date) && !isRealDate(invoice.due_date)) issues.push(e("invoice.due_date", "DATE_INVALID", "Due date is not a real date."));
  if (text(invoice.supply_date) && !isRealDate(invoice.supply_date)) issues.push(e("invoice.supply_date", "DATE_INVALID", "Supply date is not a real date."));

  const currency = (text(invoice.currency) || "NGN").toUpperCase();
  if (!/^[A-Z]{3}$/.test(currency)) issues.push(e("invoice.currency", "CURRENCY_INVALID", "Currency must be a three-letter code, such as NGN."));

  if (!company) {
    issues.push(e("supplier", "COMPANY_MISSING", "Your company details could not be loaded."));
  } else {
    if (!text(company.legal_name) && !text(company.name)) issues.push(e("supplier.name", "REQUIRED", "Your company name is missing."));
    if (!text(company.nrs_business_id)) {
      issues.push(e("company.nrs_business_id", "BUSINESS_ID_REQUIRED", "Your NRS Business ID is missing. Add it in Settings, under NRS Integration."));
    }
    if (!/^[A-Za-z0-9]{8}$/.test(text(company.nrs_service_id))) {
      issues.push(e("company.nrs_service_id", "SERVICE_ID_REQUIRED", "Your NRS Service ID must be 8 letters or numbers. Add it in Settings, under NRS Integration."));
    }
    issues.push(...checkParty(company, "supplier", "Your company's"));
  }

  const kind = deriveInvoiceKind(invoice, lines);
  if (!kind) {
    issues.push(e("invoice.invoice_kind", "INVOICE_KIND_REQUIRED", "Transaction type must be B2B, B2C, B2G or G2B."));
  }
  if (!text(customer?.name) && !text(invoice.customer_name)) issues.push(e("buyer.name", "REQUIRED", "Customer name is missing."));
  if (sendsBuyerParty(kind, customer)) issues.push(...checkParty(customer, "buyer", "Customer's"));
  if (kind === "B2C" && ["business", "government"].includes(text(customer?.buyer_type))) {
    issues.push(w("invoice.transaction_type", "CUSTOMER_IS_NOT_A_CONSUMER",
      "This is marked as a consumer (B2C) sale, but the customer is saved as a business or government body."));
  }

  if (!lines.length) issues.push(e("invoice.lines", "REQUIRED", "Add at least one line item."));
  const lineIssues = lines.flatMap(checkLine);
  issues.push(...lineIssues);
  // Totals can only be compared once every line makes sense.
  if (lines.length && !lineIssues.length) {
    issues.push(...validateNrsInvoiceAmounts(
      invoice as unknown as InvoiceAmountHeader, lines as unknown as InvoiceAmountLine[],
    ).map((message) => e("invoice.total", "TOTAL_MISMATCH", `${message}. Open the invoice, check it and save it again.`)));
  }

  return issues;
}

export function hasStrictErrors(issues: StrictIssue[]): boolean {
  return issues.some((issue) => issue.severity === "error");
}
