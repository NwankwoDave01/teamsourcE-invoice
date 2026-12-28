/**
 * NRS invoice payload mapping.
 *
 * This produces the REAL request body posted to
 *   POST /api/v1/invoice/validate
 *   POST /api/v1/invoice/sign
 * with the field names required by the NRS invoice schema. The sending function
 * and the on-screen preview both use it, so the preview shows what is sent.
 */
import { createNrsMonetaryTotals } from "./invoiceMonetaryTotals.ts";
import { normalizeInvoiceTypeCode, needsOriginalInvoice } from "./nrsInvoiceType.ts";
import { NO_PLACES, placeCodes, type NrsPlaces } from "./nrsLocation.ts";
import { TAX_CATEGORY_ID, normalizeTaxCategory } from "./taxCategory.ts";
import { toNrsPaymentStatus } from "./nrsPaymentStatus.ts";

type AnyRow = Record<string, unknown>;

/** Drop null / undefined / "" recursively so NRS never receives empty fields. */
export function omitEmpty<T extends Record<string, unknown>>(value: T): Record<string, unknown>;
export function omitEmpty(value: unknown): unknown;
export function omitEmpty(value: unknown): unknown {
  if (Array.isArray(value)) {
    return value.map(omitEmpty).filter((item) => item !== undefined);
  }
  if (value && typeof value === "object") {
    const entries = Object.entries(value)
      .map(([key, entryValue]) => [key, omitEmpty(entryValue)] as const)
      .filter(([, entryValue]) => entryValue !== undefined);
    return Object.fromEntries(entries);
  }
  return value === null || value === undefined || value === "" ? undefined : value;
}

/** Map an ERP line to exactly one of the NRS goods/service classification shapes. */
export function mapNrsLineClassification(line: AnyRow): AnyRow {
  const itemType = String(line?.item_type ?? "goods").trim().toLowerCase();
  if (itemType === "service") {
    return omitEmpty({
      isic_code: line?.isic_code ?? null,
      service_category: line?.service_category ?? null,
    }) as AnyRow;
  }
  return omitEmpty({
    hsn_code: (() => {
      const value = String(line?.hsn_code ?? line?.item_classification_code ?? "").trim();
      return /^\d{4}$/.test(value) ? `${value}.00` : value || null;
    })(),
    product_category: line?.product_category ?? null,
  }) as AnyRow;
}

/** NRS invoice_kind classifies the supplier/buyer transaction, not the line item type. */
export function deriveInvoiceKind(invoice: AnyRow, _lines: AnyRow[]): string {
  const explicitKind = String(invoice?.invoice_kind ?? "").trim();
  const transactionType = String(invoice?.transaction_type ?? "").trim();
  const value = (explicitKind || transactionType).toUpperCase();
  return ["B2C", "B2B", "B2G", "G2B"].includes(value) ? value : "";
}

/** TIN, or the incorporation number NRS accepts in its place as RN-<number>. */
export function partyTin(source: AnyRow | null): string {
  const tin = String(source?.tin ?? "").trim();
  const incorporation = String(source?.rc_number ?? "").trim().toUpperCase();
  return tin || (/^RN-\w+$/.test(incorporation) ? incorporation : "");
}

/** NRS wants +2348012345678; spaces, dashes and brackets are only formatting. */
export function partyPhone(source: AnyRow | null): string {
  return String(source?.phone ?? "").replace(/[\s().-]/g, "");
}

const filled = (value: unknown) => String(value ?? "").trim() !== "";

/**
 * NRS makes the buyer block optional for consumer (B2C) sales, but every main field
 * inside it is mandatory. So a consumer's details go in full or not at all.
 */
export function sendsBuyerParty(kind: string, customer: AnyRow | null): boolean {
  if (kind !== "B2C") return true;
  return filled(partyTin(customer)) &&
    [customer?.email, customer?.address_line1, customer?.city, customer?.state].every(filled);
}

function party(source: AnyRow | null, fallbackName: unknown, places: NrsPlaces) {
  const { state, lga } = placeCodes(source, places);
  return {
    party_name: source?.legal_name ?? source?.name ?? fallbackName,
    tin: partyTin(source),
    email: source?.email ?? null,
    telephone: partyPhone(source),
    business_description: source?.business_description ?? source?.industry ?? null,
    postal_address: {
      street_name: source?.address_line1 ?? null,
      city_name: source?.city ?? null,
      postal_zone: source?.postcode ?? null,
      lga,
      state,
      country: String(source?.country_code || "NG").trim().toUpperCase(),
    },
  };
}

const money = (value: number) => Math.round(value * 100) / 100;

export interface MapPayloadInput {
  invoice: AnyRow;
  lines: AnyRow[];
  company: AnyRow | null;
  customer: AnyRow | null;
  /** The signed invoice a credit or debit note corrects. */
  original?: AnyRow | null;
  places?: NrsPlaces;
  irn: string;
}

export function mapNrsInvoicePayload(
  { invoice, lines, company, customer, original = null, places = NO_PLACES, irn }: MapPayloadInput,
): AnyRow {
  const taxGroups: Record<string, {
    taxable_amount: number; tax_amount: number; tax_category: { id: string | null; percent: number };
  }> = {};
  let subtotal = 0;
  let taxTotal = 0;

  const invoiceLines = lines.map((line, index) => {
    const quantity = Number(line.qty || 0);
    const unitPrice = Number(line.unit_price || 0);
    const discount = Number(line.discount_amount || 0);
    const gross = quantity * unitPrice;
    const net = money(gross - discount);
    const category = normalizeTaxCategory(line.tax_category ?? "S") ?? "O";
    // Only standard-rated lines carry VAT, whatever rate is left on the line.
    const rate = category === "S" ? Number(line.tax_rate || 0) : 0;
    const tax = money(net * rate / 100);

    subtotal = money(subtotal + net);
    taxTotal = money(taxTotal + tax);
    const group = taxGroups[`${category}:${rate}`] ??= {
      taxable_amount: 0, tax_amount: 0, tax_category: { id: TAX_CATEGORY_ID[category], percent: rate },
    };
    group.taxable_amount = money(group.taxable_amount + net);
    group.tax_amount = money(group.tax_amount + tax);

    return {
      position: line.position ?? index,
      ...mapNrsLineClassification(line),
      discount_rate: gross ? money(discount / gross * 100) : 0,
      discount_amount: discount,
      fee_rate: 0,
      fee_amount: 0,
      invoiced_quantity: quantity,
      line_extension_amount: net,
      item: {
        name: line.description,
        description: line.description,
        sellers_item_identification: line.line_uuid ?? line.id,
      },
      price: {
        price_amount: unitPrice,
        base_quantity: 1,
        price_unit: String(line.unit_code || "EA").trim().toUpperCase(),
      },
    };
  });

  const type = normalizeInvoiceTypeCode(invoice.invoice_type);
  const kind = deriveInvoiceKind(invoice, lines);

  return omitEmpty({
    business_id: company?.nrs_business_id,
    irn,
    issue_date: invoice.issue_date,
    due_date: invoice.due_date,
    issue_time: invoice.issue_time ? String(invoice.issue_time).slice(0, 8) : undefined,
    invoice_type_code: type.valid ? type.code : undefined,
    invoice_kind: kind,
    payment_status: toNrsPaymentStatus(invoice.nrs_payment_status),
    note: invoice.notes,
    tax_point_date: invoice.supply_date ?? invoice.issue_date,
    document_currency_code: String(invoice.currency || "NGN").toUpperCase(),
    tax_currency_code: String(invoice.tax_currency_code ?? invoice.currency ?? "NGN").toUpperCase(),
    accounting_cost: String(invoice.accounting_cost ?? subtotal),
    buyer_reference: invoice.customer_name,
    billing_reference: needsOriginalInvoice(invoice.invoice_type) && original
      ? [{ irn: original.irn, issue_date: original.issue_date }]
      : undefined,
    accounting_supplier_party: party(company, company?.name, places),
    accounting_customer_party: sendsBuyerParty(kind, customer)
      ? party(customer, invoice.customer_name, places)
      : undefined,
    actual_delivery_date: invoice.supply_date ?? invoice.issue_date,
    payment_means: invoice.payment_means_code
      ? [{ payment_means_code: invoice.payment_means_code, payment_due_date: invoice.due_date }]
      : undefined,
    payment_terms_note: invoice.payment_terms,
    tax_total: [{ tax_amount: taxTotal, tax_subtotal: Object.values(taxGroups) }],
    legal_monetary_total: createNrsMonetaryTotals(subtotal, taxTotal),
    invoice_line: invoiceLines,
  });
}
