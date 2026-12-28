import type { InvoiceDocument } from "@/lib/invoiceDocument";

/** One invoice as the customer sees it. Always black on white, like the paper it stands for. */
export function InvoiceSheet({ document: doc }: { document: InvoiceDocument }) {
  return (
    <article aria-label={`${doc.title} ${doc.number}`} className="bg-white p-10 text-sm text-slate-900 print:p-0">
      {/* Not a <header>: the print styles hide those with the rest of the app. */}
      <div className="flex items-start justify-between gap-8 border-b-2 border-primary pb-6">
        <div className="min-w-0">
          <p className="break-words text-xl font-semibold">{doc.seller.name}</p>
          {doc.seller.facts.map((fact) => <p key={fact} className="break-words text-slate-600">{fact}</p>)}
        </div>
        <div className="shrink-0 text-right">
          <p className="text-2xl font-semibold text-primary">{doc.title}</p>
          <p className="font-medium">{doc.number}</p>
          {doc.mark && <p className="mt-1 inline-block rounded border border-slate-400 px-2 py-0.5 text-xs font-medium text-slate-700">{doc.mark}</p>}
        </div>
      </div>

      <section className="grid grid-cols-2 gap-8 py-6">
        <div className="min-w-0">
          <p className="text-slate-600">To</p>
          <p className="break-words font-semibold">{doc.buyer.name}</p>
          {doc.buyer.facts.map((fact) => <p key={fact} className="break-words text-slate-600">{fact}</p>)}
        </div>
        <dl className="ml-auto grid w-full max-w-xs grid-cols-[auto_1fr] gap-x-6 self-start">
          {doc.facts.map(({ label, value }) => <div key={label} className="contents"><dt className="text-slate-600">{label}</dt><dd className="break-words text-right font-medium">{value}</dd></div>)}
        </dl>
      </section>

      <table className="w-full border-collapse">
        <thead>
          <tr className="bg-slate-100 text-left">
            <th className="px-3 py-2 font-medium">Item</th><th className="px-3 py-2 text-right font-medium">Quantity</th><th className="px-3 py-2 text-right font-medium">Price</th>
            <th className="px-3 py-2 text-right font-medium">VAT</th><th className="px-3 py-2 text-right font-medium">Amount</th>
          </tr>
        </thead>
        <tbody>
          {doc.lines.map((line, index) => (
            <tr key={index} className="border-b border-slate-200 align-top">
              <td className="break-words px-3 py-2.5 font-medium">{line.description || "Item"}{line.discount && <span className="block font-normal text-slate-600">{line.discount}</span>}</td>
              <td className="px-3 py-2.5 text-right tabular-nums">{line.quantity}</td>
              <td className="whitespace-nowrap px-3 py-2.5 text-right tabular-nums">{line.price}</td>
              <td className="whitespace-nowrap px-3 py-2.5 text-right tabular-nums">{line.vat}</td>
              <td className="whitespace-nowrap px-3 py-2.5 text-right font-medium tabular-nums">{line.amount}</td>
            </tr>
          ))}
          {!doc.lines.length && <tr><td colSpan={5} className="px-3 py-4 text-slate-600">No items yet.</td></tr>}
        </tbody>
      </table>

      <section className="grid grid-cols-[1.3fr_1fr] items-start gap-6 pt-5">
        <div className="flex min-w-0 items-start gap-3">
          {doc.qr && <img src={doc.qr} alt="NRS QR code" className="h-24 w-24 shrink-0 object-contain" />}
          {doc.irn && <div className="min-w-0"><p className="text-slate-600">NRS reference (IRN)</p><p className="break-all text-xs font-medium">{doc.irn}</p></div>}
        </div>
        <dl className="space-y-1.5 px-3">
          <div className="flex justify-between gap-4"><dt className="text-slate-600">Before VAT</dt><dd className="tabular-nums">{doc.subtotal}</dd></div>
          <div className="flex justify-between gap-4"><dt className="text-slate-600">VAT</dt><dd className="tabular-nums">{doc.tax}</dd></div>
          <div className="flex justify-between gap-4 border-t border-slate-300 pt-2 text-lg font-semibold"><dt>Total</dt><dd className="tabular-nums">{doc.total}</dd></div>
        </dl>
      </section>
      {doc.notes && <p className="mt-6 whitespace-pre-line break-words border-t border-slate-200 pt-4 text-slate-700">{doc.notes}</p>}
    </article>
  );
}

export function PrintableInvoice({ documents }: { documents: InvoiceDocument[] }) {
  return (
    <div className="printable-container print:w-full">
      {documents.map((document, index) => <div key={index} className="printable-invoice-page"><InvoiceSheet document={document} /></div>)}
    </div>
  );
}
