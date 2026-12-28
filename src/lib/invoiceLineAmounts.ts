interface LineAmountInput {
  qty: number;
  unit_price: number;
  tax_rate: number;
  tax_category?: string | null;
  discount_amount?: number | null;
}

/** Amounts for one line, calculated the same way as when the invoice is saved. */
export function invoiceLineAmounts(line: LineAmountInput) {
  const net = line.qty * line.unit_price - (line.discount_amount ?? 0);
  const untaxed = ["Z", "E", "O"].includes(line.tax_category ?? "S");
  const tax = untaxed ? 0 : net * (line.tax_rate / 100);
  return { net, tax, total: net + tax };
}
