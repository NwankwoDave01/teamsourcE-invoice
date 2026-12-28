import jsPDF from "jspdf";
import autoTable from "jspdf-autotable";
import type { InvoiceDocument } from "@/lib/invoiceDocument";

type JsPdfWithAutoTable = jsPDF & { lastAutoTable?: { finalY: number } };
type Colour = [number, number, number];

const INK: Colour = [15, 23, 42];
const SOFT: Colour = [71, 85, 105];
const BRAND: Colour = [10, 82, 240];
const LEFT = 14;
const RIGHT = 196;
const PAGE_END = 276;

/** Draws the same document the preview shows. The font is our own because the built-in ones have no ₦. */
export async function generateInvoicePdf(invoice: InvoiceDocument): Promise<jsPDF> {
  const { REGULAR, SEMIBOLD } = await import("@/lib/invoiceFont");
  const doc = new jsPDF({ orientation: "portrait", unit: "mm", format: "a4", compress: true });
  doc.addFileToVFS("Geologica-Regular.ttf", REGULAR);
  doc.addFileToVFS("Geologica-SemiBold.ttf", SEMIBOLD);
  doc.addFont("Geologica-Regular.ttf", "Geologica", "normal");
  doc.addFont("Geologica-SemiBold.ttf", "Geologica", "bold");

  const style = (size: number, weight: "normal" | "bold" = "normal", colour: Colour = INK) => {
    doc.setFont("Geologica", weight);
    doc.setFontSize(size);
    doc.setTextColor(...colour);
  };
  /** Writes wrapped text and returns where the next line goes. */
  const write = (text: string, x: number, y: number, width: number, lineHeight = 4.6, align: "left" | "right" = "left") => {
    const rows: string[] = doc.splitTextToSize(text, width);
    rows.forEach((row, index) => doc.text(row, x, y + index * lineHeight, { align }));
    return y + rows.length * lineHeight;
  };

  // Who it is from, and what it is
  style(15, "bold");
  let left = write(invoice.seller.name, LEFT, 20, 105, 6.4);
  style(9, "normal", SOFT);
  for (const fact of invoice.seller.facts) left = write(fact, LEFT, left, 105);
  style(17, "bold", BRAND);
  let right = write(invoice.title, RIGHT, 20, 70, 7, "right");
  style(10, "bold");
  right = write(invoice.number, RIGHT, right, 70, 5, "right");
  if (invoice.mark) {
    style(8.5, "bold", SOFT);
    right = write(invoice.mark, RIGHT, right, 70, 4.6, "right");
  }
  let y = Math.max(left, right) + 1;
  doc.setDrawColor(...BRAND);
  doc.setLineWidth(0.6);
  doc.line(LEFT, y, RIGHT, y);
  y += 8;

  // Who it is for, and the dates
  style(9, "normal", SOFT);
  doc.text("To", LEFT, y);
  style(11, "bold");
  let buyer = write(invoice.buyer.name, LEFT, y + 5.4, 95, 5.2);
  style(9, "normal", SOFT);
  for (const fact of invoice.buyer.facts) buyer = write(fact, LEFT, buyer, 95);
  let facts = y;
  for (const { label, value } of invoice.facts) {
    style(9, "normal", SOFT);
    doc.text(label, 122, facts);
    style(9, "bold");
    facts = write(value, RIGHT, facts, 42, 5, "right");
  }

  autoTable(doc, {
    startY: Math.max(buyer, facts) + 4,
    head: [["Item", "Quantity", "Price", "VAT", "Amount"]],
    body: invoice.lines.length
      ? invoice.lines.map((line) => [[line.description, line.discount].filter(Boolean).join("\n"), line.quantity, line.price, line.vat, line.amount])
      : [["No items yet.", "", "", "", ""]],
    theme: "plain",
    styles: { font: "Geologica", fontSize: 9, textColor: INK, cellPadding: { top: 2.4, bottom: 2.4, left: 3, right: 3 }, lineColor: [226, 232, 240], overflow: "linebreak" },
    headStyles: { fillColor: [241, 245, 249], fontStyle: "bold" },
    bodyStyles: { lineWidth: { bottom: 0.2 } },
    columnStyles: { 0: { cellWidth: "auto" }, 1: { halign: "right", cellWidth: 26 }, 2: { halign: "right", cellWidth: 36 }, 3: { halign: "right", cellWidth: 24 }, 4: { halign: "right", cellWidth: 38 } },
    didParseCell: ({ section, column, cell }) => { if (section === "head" && column.index > 0) cell.styles.halign = "right"; },
    margin: { left: LEFT, right: LEFT, bottom: 22 },
  });

  // Keep the totals and the NRS code together, on a new page if they don't fit.
  y = ((doc as JsPdfWithAutoTable).lastAutoTable?.finalY ?? y) + 8;
  if (y + 32 > PAGE_END) { doc.addPage(); y = 20; }
  const top = y;
  for (const [label, value] of [["Before VAT", invoice.subtotal], ["VAT", invoice.tax]]) {
    style(9, "normal", SOFT);
    doc.text(label, 120, y);
    style(9);
    doc.text(value, RIGHT - 3, y, { align: "right" });
    y += 6;
  }
  doc.setDrawColor(203, 213, 225);
  doc.setLineWidth(0.3);
  doc.line(120, y - 2.5, RIGHT - 3, y - 2.5);
  style(12, "bold");
  doc.text("Total", 120, y + 3.5);
  doc.text(invoice.total, RIGHT - 3, y + 3.5, { align: "right" });
  y += 10;

  let nrs = top;
  if (invoice.qr) {
    try {
      doc.addImage(invoice.qr, "PNG", LEFT, top - 3, 28, 28);
      nrs = top + 26;
    } catch {
      // An old QR image may be damaged. The invoice is still worth having.
    }
  }
  if (invoice.irn) {
    const x = nrs > top ? LEFT + 32 : LEFT;
    style(8.5, "normal", SOFT);
    doc.text("NRS reference (IRN)", x, top);
    style(8.5, "bold");
    nrs = Math.max(nrs, write(invoice.irn, x, top + 4.6, 62, 4.2));
  }

  if (invoice.notes) {
    y = Math.max(y, nrs) + 8;
    style(9, "normal", SOFT);
    for (const row of doc.splitTextToSize(invoice.notes, RIGHT - LEFT) as string[]) {
      if (y > PAGE_END) { doc.addPage(); y = 20; style(9, "normal", SOFT); }
      doc.text(row, LEFT, y);
      y += 4.6;
    }
  }

  const pages = doc.getNumberOfPages();
  for (let page = 1; page <= pages; page++) {
    doc.setPage(page);
    style(8, "normal", SOFT);
    doc.text(`${invoice.title} ${invoice.number} · Page ${page} of ${pages}`, 105, 287, { align: "center" });
  }
  return doc;
}

export async function downloadInvoicePdf(invoice: InvoiceDocument): Promise<void> {
  const doc = await generateInvoicePdf(invoice);
  doc.save(`invoice-${invoice.number.replace(/[^a-zA-Z0-9_-]/g, "_")}.pdf`);
}
