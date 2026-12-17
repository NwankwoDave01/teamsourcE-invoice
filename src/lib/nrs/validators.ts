
import type { NrsValidationIssue } from "./types";
import type { AppDatabase } from "@/integrations/supabase/appSchema";
import {
  ALLOWED_CURRENCIES,
  ALLOWED_TAX_CATEGORIES,
  ALLOWED_UNIT_CODES,
  ALLOWED_COUNTRY_CODES_RE,
  approxEqual,
  round2,
} from "./codes";

interface ValidateInput {
  invoice: AppDatabase["public"]["Tables"]["invoices"]["Row"];
  lines: AppDatabase["public"]["Tables"]["invoice_lines"]["Row"][];
  company: AppDatabase["public"]["Tables"]["companies"]["Row"] | null;
  customer: AppDatabase["public"]["Tables"]["customers"]["Row"] | null;
}

function err(field: string, code: string, message: string): NrsValidationIssue {
  return { field, code, message, severity: "error" };
}

function warn(field: string, code: string, message: string): NrsValidationIssue {
  return { field, code, message, severity: "warning" };
}

function isBlank(value: unknown): boolean {
  return value == null || String(value).trim().length === 0;
}

function isValidInternationalPhone(value: string | null | undefined): boolean {
  if (!value?.trim()) return false;

  const normalized = value.replace(/[\s()-]/g, "");
  return /^\+[1-9]\d{6,14}$/.test(normalized);
}

function checkTin(
  value: string | null | undefined,
  field: string,
  opts: { required: boolean },
): NrsValidationIssue[] {
  const issues: NrsValidationIssue[] = [];

  if (isBlank(value)) {
    if (opts.required) {
      issues.push(err(field, "TIN_REQUIRED", "TIN is required for NRS submission."));
    }
    return issues;
  }

  const normalized = value!.trim();

  if (!/\d/.test(normalized)) {
    issues.push(err(field, "TIN_FORMAT", "TIN must contain digits."));
  } else if (normalized.length < 8) {
    issues.push(warn(field, "TIN_LENGTH", "TIN looks short. Verify it against NRS records."));
  }

  return issues;
}

function checkPhone(
  value: string | null | undefined,
  field: string,
): NrsValidationIssue[] {
  if (isBlank(value)) return [];

  if (!isValidInternationalPhone(value)) {
    return [
      err(
        field,
        "PHONE_FORMAT",
        "Telephone must use international format, starting with + and containing a valid country code.",
      ),
    ];
  }

  return [];
}

function checkCountryCode(
  value: string | null | undefined,
  field: string,
  required = true,
): NrsValidationIssue[] {
  const country = (value ?? "").trim().toUpperCase();

  if (!country) {
    return required
      ? [err(field, "COUNTRY_REQUIRED", "Country code is required.")]
      : [];
  }

  if (!ALLOWED_COUNTRY_CODES_RE.test(country)) {
    return [
      err(
        field,
        "COUNTRY_FORMAT",
        "Country code must be ISO 3166-1 alpha-2.",
      ),
    ];
  }

  return [];
}

function checkPartyAddress(
  party: {
    address_line1?: string | null;
    city?: string | null;
    state?: string | null;
    country_code?: string | null;
  },
  field: string,
  options: { requireAddress: boolean },
): NrsValidationIssue[] {
  const issues: NrsValidationIssue[] = [];

  if (options.requireAddress) {
    if (isBlank(party.address_line1)) {
      issues.push(err(`${field}.address.line1`, "ADDRESS_REQUIRED", "Street address is required."));
    }

    if (isBlank(party.city)) {
      issues.push(err(`${field}.address.city`, "CITY_REQUIRED", "City is required."));
    }

    if (isBlank(party.state)) {
      issues.push(err(`${field}.address.state`, "STATE_REQUIRED", "State is required."));
    }
  }

  issues.push(
    ...checkCountryCode(
      party.country_code,
      `${field}.address.countryCode`,
      options.requireAddress,
    ),
  );

  return issues;
}

export function validateForNrs({
  invoice,
  lines,
  company,
  customer,
}: ValidateInput): NrsValidationIssue[] {
  const issues: NrsValidationIssue[] = [];

  // ---------- Invoice header ----------

  if (isBlank(invoice.number)) {
    issues.push(err("invoice.number", "REQUIRED", "Invoice number is required."));
  }

  if (isBlank(invoice.issue_date)) {
    issues.push(err("invoice.issue_date", "REQUIRED", "Issue date is required."));
  }

  if (isBlank(invoice.due_date)) {
    issues.push(err("invoice.due_date", "REQUIRED", "Due date is required."));
  }

  if (isBlank(invoice.customer_name)) {
    issues.push(err("invoice.customer_name", "REQUIRED", "Customer name is required."));
  }

  if (!lines || lines.length === 0) {
    issues.push(err("invoice.lines", "REQUIRED", "Invoice must have at least one line item."));
  }

  // ---------- Currency ----------

  const currency = (invoice.currency ?? "NGN").trim().toUpperCase();

  if (!/^[A-Z]{3}$/.test(currency)) {
    issues.push(err("invoice.currency", "CURRENCY_FORMAT", "Currency must be a 3-letter ISO 4217 code."));
  } else if (!ALLOWED_CURRENCIES.has(currency)) {
    issues.push(err("invoice.currency", "CURRENCY_UNKNOWN", `Currency ${currency} is not in the supported list.`));
  }

  const exchangeRate = Number(invoice.exchange_rate ?? 1);

  if (currency !== "NGN" && (!Number.isFinite(exchangeRate) || exchangeRate <= 0)) {
    issues.push(err("invoice.exchange_rate", "EXCHANGE_RATE", "A positive exchange rate is required when currency is not NGN."));
  }

  // ---------- Document type ----------

  if (
    (invoice.invoice_type === "credit_note" || invoice.invoice_type === "debit_note") &&
    !invoice.original_invoice_id
  ) {
    issues.push(
      err(
        "invoice.original_invoice_id",
        "ORIGINAL_REF_REQUIRED",
        "Credit and debit notes must reference an original invoice.",
      ),
    );
  }

  // ---------- Supplier ----------

  if (!company) {
    issues.push(err("supplier", "COMPANY_MISSING", "Supplier company record could not be loaded."));
  } else {
    if (isBlank(company.name)) {
      issues.push(err("supplier.name", "REQUIRED", "Supplier name is required."));
    }

    if (isBlank(company.legal_name)) {
      issues.push(err("supplier.legal_name", "LEGAL_NAME_REQUIRED", "Supplier legal name is required."));
    }

    issues.push(...checkTin(company.tin, "supplier.tin", { required: true }));

    issues.push(
      ...checkPartyAddress(company, "supplier", { requireAddress: true }),
    );

    issues.push(...checkPhone(company.phone, "supplier.phone"));

    if (isBlank(company.email)) {
      issues.push(err("supplier.email", "EMAIL_REQUIRED", "Supplier email is required."));
    }
  }

  // ---------- Buyer ----------

  const buyerType = String(customer?.buyer_type ?? "business").toLowerCase();

  if (!customer) {
    issues.push(err("buyer", "CUSTOMER_MISSING", "Customer record could not be loaded."));
  } else {
    if (isBlank(customer.name)) {
      issues.push(err("buyer.name", "REQUIRED", "Buyer name is required."));
    }

    const businessBuyer = buyerType === "business" || buyerType === "government";
    const foreignBuyer = buyerType === "foreign";

    if (businessBuyer) {
      issues.push(...checkTin(customer.tin, "buyer.tin", { required: true }));
    } else if (foreignBuyer && isBlank(customer.tin)) {
      issues.push(
        warn(
          "buyer.tin",
          "FOREIGN_TIN_RECOMMENDED",
          "Foreign buyer TIN should be supplied when available.",
        ),
      );
    }

    issues.push(...checkPhone(customer.phone, "buyer.phone"));

    if (isBlank(customer.email)) {
      issues.push(
        warn("buyer.email", "EMAIL_RECOMMENDED", "Buyer email is recommended."),
      );
    }

    const requireBuyerAddress = businessBuyer || foreignBuyer;

    issues.push(
      ...checkPartyAddress(customer, "buyer", {
        requireAddress: requireBuyerAddress,
      }),
    );

    if (foreignBuyer) {
      const country = (customer.country_code ?? "").trim().toUpperCase();

      if (!country || country === "NG") {
        issues.push(
          err(
            "buyer.address.countryCode",
            "FOREIGN_COUNTRY_REQUIRED",
            "A foreign buyer must have a valid non-NG country code.",
          ),
        );
      }
    }
  }

  // ---------- Invoice lines ----------

  let computedSubtotal = 0;
  let computedTaxTotal = 0;

  lines?.forEach((line, i) => {
    const path = `line[${i}]`;

    if (isBlank(line.description)) {
      issues.push(err(`${path}.description`, "REQUIRED", "Line description is required."));
    }

    const qty = Number(line.qty ?? 0);
    const unitPrice = Number(line.unit_price ?? 0);
    const taxRate = Number(line.tax_rate ?? 0);
    const discount = Number(line.discount_amount ?? 0);

    if (!Number.isFinite(qty) || qty <= 0) {
      issues.push(err(`${path}.qty`, "QTY_INVALID", "Quantity must be a positive number."));
    }

    if (!Number.isFinite(unitPrice) || unitPrice < 0) {
      issues.push(err(`${path}.unit_price`, "PRICE_INVALID", "Unit price must be a valid non-negative number."));
    }

    if (!Number.isFinite(taxRate) || taxRate < 0 || taxRate > 100) {
      issues.push(err(`${path}.tax_rate`, "TAX_RATE_INVALID", "Tax rate must be between 0 and 100."));
    }

    if (!Number.isFinite(discount) || discount < 0) {
      issues.push(err(`${path}.discount_amount`, "DISCOUNT_INVALID", "Discount cannot be negative."));
    }

    if (
      Number.isFinite(qty) &&
      Number.isFinite(unitPrice) &&
      Number.isFinite(discount) &&
      discount > qty * unitPrice
    ) {
      issues.push(err(`${path}.discount_amount`, "DISCOUNT_EXCEEDS_LINE", "Discount cannot exceed the line gross amount."));
    }

    // ---------- Unit code ----------

    const unit = (line.unit_code ?? "EA").trim().toUpperCase();

    if (!ALLOWED_UNIT_CODES.has(unit)) {
      issues.push(
        err(
          `${path}.unit_code`,
          "UNIT_UNKNOWN",
          `Unit code "${unit}" is not in the supported list. Select a valid NRS unit.`,
        ),
      );
    }

    // ---------- Tax category ----------

    const cat = (line.tax_category ?? "S").trim().toUpperCase();

    if (!ALLOWED_TAX_CATEGORIES.has(cat)) {
      issues.push(
        err(
          `${path}.tax_category`,
          "TAX_CATEGORY_UNKNOWN",
          `Tax category "${cat}" is not supported. Select a valid NRS tax category.`,
        ),
      );
    }

    const zeroRatedCategory = cat === "Z" || cat === "E" || cat === "O";

    if (zeroRatedCategory && Number(line.tax_amount ?? 0) > 0) {
      issues.push(
        err(
          `${path}.tax_amount`,
          "TAX_ON_NON_STANDARD",
          "Tax amount must be zero for Z, E and O tax categories.",
        ),
      );
    }

    // ---------- Goods / services classification ----------

    const itemType = String(line.item_type ?? "").trim().toLowerCase();

    if (itemType === "service") {
      if (!/^\d{4}$/.test(String(line.isic_code ?? "").trim())) {
        issues.push(
          err(
            `${path}.isic_code`,
            "ISIC_REQUIRED",
            "Services require a valid four-digit ISIC code.",
          ),
        );
      }

      if (isBlank(line.service_category)) {
        issues.push(
          err(
            `${path}.service_category`,
            "SERVICE_CATEGORY_REQUIRED",
            "Service category is required for service lines.",
          ),
        );
      }

      if (!isBlank(line.hsn_code) || !isBlank(line.product_category) || !isBlank(line.item_classification_code)) {
        issues.push(
          err(
            `${path}.classification`,
            "MIXED_CLASSIFICATION",
            "Service lines must not contain goods HSN or product-category fields.",
          ),
        );
      }
    } else if (itemType === "goods") {
      const hsn = String(
        line.hsn_code ?? line.item_classification_code ?? "",
      ).trim();

      if (!/^\d{4}(\.\d{2})?$/.test(hsn)) {
        issues.push(
          err(
            `${path}.hsn_code`,
            "HSN_REQUIRED",
            "Goods require a valid NRS HSN code.",
          ),
        );
      }

      if (isBlank(line.product_category)) {
        issues.push(
          err(
            `${path}.product_category`,
            "PRODUCT_CATEGORY_REQUIRED",
            "Product category is required for goods.",
          ),
        );
      }

      if (!isBlank(line.isic_code) || !isBlank(line.service_category)) {
        issues.push(
          err(
            `${path}.classification`,
            "MIXED_CLASSIFICATION",
            "Goods lines must not contain service ISIC or service-category fields.",
          ),
        );
      }
    } else {
      issues.push(
        err(
          `${path}.item_type`,
          "ITEM_TYPE_REQUIRED",
          "Every invoice line must be classified as goods or service.",
        ),
      );
    }

    // ---------- Monetary calculations ----------

    // Do not calculate misleading totals from invalid numeric inputs.
    if (
      !Number.isFinite(qty) ||
      !Number.isFinite(unitPrice) ||
      !Number.isFinite(taxRate) ||
      !Number.isFinite(discount) ||
      qty <= 0 ||
      unitPrice < 0 ||
      taxRate < 0 ||
      taxRate > 100 ||
      discount < 0 ||
      discount > qty * unitPrice
    ) {
      return;
    }

    const expectedNet = round2(qty * unitPrice - discount);
    const expectedTax = zeroRatedCategory
      ? 0
      : round2(expectedNet * (taxRate / 100));

    if (line.net_amount != null && !approxEqual(Number(line.net_amount), expectedNet)) {
      issues.push(
        warn(
          `${path}.net_amount`,
          "NET_MISMATCH",
          `Stored net (${line.net_amount}) differs from computed (${expectedNet}).`,
        ),
      );
    }

    if (line.tax_amount != null && !approxEqual(Number(line.tax_amount), expectedTax)) {
      issues.push(
        warn(
          `${path}.tax_amount`,
          "TAX_MISMATCH",
          `Stored tax (${line.tax_amount}) differs from computed (${expectedTax}).`,
        ),
      );
    }

    computedSubtotal += expectedNet;
    computedTaxTotal += expectedTax;
  });

  // ---------- Invoice totals ----------

  const subtotal = Number(invoice.subtotal ?? 0);
  const tax = Number(invoice.tax ?? 0);
  const total = Number(invoice.total ?? 0);
  const discountTotal = Number(invoice.discount_total ?? 0);

  if (
    !Number.isFinite(subtotal) ||
    !Number.isFinite(tax) ||
    !Number.isFinite(total) ||
    !Number.isFinite(discountTotal) ||
    subtotal < 0 ||
    tax < 0 ||
    total < 0 ||
    discountTotal < 0
  ) {
    issues.push(
      err(
        "invoice.totals",
        "TOTALS_INVALID",
        "Invoice monetary totals must be valid non-negative numbers.",
      ),
    );
  } else {
    if (!approxEqual(subtotal, round2(computedSubtotal), 0.5)) {
      issues.push(
        warn(
          "invoice.subtotal",
          "SUBTOTAL_MISMATCH",
          `Stored subtotal (${subtotal}) differs from computed (${round2(computedSubtotal)}).`,
        ),
      );
    }

    if (!approxEqual(tax, round2(computedTaxTotal), 0.5)) {
      issues.push(
        warn(
          "invoice.tax",
          "TAX_MISMATCH",
          `Stored tax (${tax}) differs from computed (${round2(computedTaxTotal)}).`,
        ),
      );
    }

    const expectedTotal = round2(
      round2(computedSubtotal) + round2(computedTaxTotal),
    );

    if (!approxEqual(total, expectedTotal, 0.5)) {
      issues.push(
        warn(
          "invoice.total",
          "TOTAL_MISMATCH",
          `Stored total (${total}) differs from computed (${expectedTotal}).`,
        ),
      );
    }

    if (discountTotal > subtotal + 0.01) {
      issues.push(
        err(
          "invoice.discount_total",
          "DISCOUNT_EXCEEDS_SUBTOTAL",
          "Invoice discount cannot exceed subtotal.",
        ),
      );
    }
  }

  return issues;
}
