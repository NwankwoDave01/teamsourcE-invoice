import { fireEvent, render, screen, within } from "@testing-library/react";
import { describe, expect, it, vi } from "vitest";
import { InvoicePreview } from "@/components/invoices/InvoicePreview";
import { invoiceDocument } from "@/lib/invoiceDocument";

const paper = invoiceDocument({
  invoice: {
    number: "INV-7", customer_name: "Harbour Freight", issue_date: "2026-12-28", due_date: "2027-01-27", subtotal: 1000, tax: 75, total: 1075, status: "Draft",
    lines: [{ description: "Rice", qty: 2, unit_price: 500, tax_rate: 7.5, tax_category: "S" }],
  },
  company: { name: "Teamsource" },
});

describe("InvoicePreview", () => {
  it("shows the whole invoice and downloads it", () => {
    const onDownload = vi.fn();
    render(<InvoicePreview document={paper} open onOpenChange={vi.fn()} onDownload={onDownload} />);
    const sheet = within(screen.getByRole("article", { name: "Invoice INV-7" }));
    for (const text of ["Teamsource", "Harbour Freight", "Rice", "₦1,075.00", "Not signed by NRS yet"]) expect(sheet.getByText(text)).toBeInTheDocument();
    // Print styles hide these, which would drop the company name from the paper.
    expect(screen.getByRole("article").querySelector("header, nav, aside, button")).toBeNull();
    fireEvent.click(screen.getByRole("button", { name: "Download PDF" }));
    expect(onDownload).toHaveBeenCalledOnce();
  });

  it("offers no download before the invoice is saved", () => {
    render(<InvoicePreview document={paper} open onOpenChange={vi.fn()} />);
    expect(screen.queryByRole("button", { name: "Download PDF" })).not.toBeInTheDocument();
  });
});
