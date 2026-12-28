import { useEffect, useLayoutEffect, useRef, useState } from "react";
import { Download, ZoomIn, ZoomOut } from "lucide-react";
import { InvoiceSheet } from "@/components/shared/PrintableInvoice";
import { Button } from "@/components/ui/button";
import { Dialog, DialogContent, DialogDescription, DialogTitle } from "@/components/ui/dialog";
import type { InvoiceDocument } from "@/lib/invoiceDocument";

const SHEET_WIDTH = 760;

/** Shows the whole invoice at once, sized to the screen, with full size one press away. */
function FittedSheet({ document, fullSize, onFits }: { document: InvoiceDocument; fullSize: boolean; onFits: (fits: boolean) => void }) {
  const frame = useRef<HTMLDivElement>(null);
  const sheet = useRef<HTMLDivElement>(null);
  const [size, setSize] = useState({ scale: 1, height: 0 });

  useLayoutEffect(() => {
    const measure = () => {
      if (!frame.current || !sheet.current) return;
      const height = sheet.current.offsetHeight;
      const room = window.innerHeight - 130;
      const fit = Math.min(1, frame.current.clientWidth / SHEET_WIDTH, height ? room / height : 1);
      onFits(fit > 0.95);
      setSize({ scale: fullSize ? 1 : fit, height });
    };
    measure();
    window.addEventListener("resize", measure);
    const watch = typeof ResizeObserver === "undefined" ? null : new ResizeObserver(measure);
    if (sheet.current) watch?.observe(sheet.current);
    return () => { window.removeEventListener("resize", measure); watch?.disconnect(); };
  }, [fullSize, onFits, document]);

  return (
    <div ref={frame} tabIndex={0} role="region" aria-label="Invoice preview" className="max-h-[calc(100dvh-7rem)] overflow-auto rounded-lg focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring">
      <div className="mx-auto overflow-hidden rounded-lg border border-slate-200" style={{ width: SHEET_WIDTH * size.scale, height: size.height ? size.height * size.scale : undefined }}>
        <div ref={sheet} style={{ width: SHEET_WIDTH, transform: `scale(${size.scale})`, transformOrigin: "top left" }}><InvoiceSheet document={document} /></div>
      </div>
    </div>
  );
}

export function InvoicePreview({ document, open, onOpenChange, onDownload }: {
  document: InvoiceDocument; open: boolean; onOpenChange: (open: boolean) => void; onDownload?: () => void;
}) {
  const [fullSize, setFullSize] = useState(false);
  const [fits, setFits] = useState(true);
  useEffect(() => { if (open) setFullSize(false); }, [open]);
  return (
    <Dialog open={open} onOpenChange={onOpenChange}>
      <DialogContent className="max-h-[calc(100dvh-1rem)] w-[calc(100vw-1rem)] max-w-[52rem] gap-3 rounded-xl bg-muted p-4 pt-3 print:hidden">
        <div className="flex min-h-9 flex-wrap items-center gap-2 pr-8">
          <DialogTitle className="mr-auto text-base">Preview</DialogTitle>
          <DialogDescription className="sr-only">This is what your customer receives.</DialogDescription>
          {!fits && <Button variant="outline" size="sm" className="gap-1.5" onClick={() => setFullSize(!fullSize)}>{fullSize ? <ZoomOut className="h-4 w-4" /> : <ZoomIn className="h-4 w-4" />}<span className="sr-only sm:not-sr-only">{fullSize ? "Fit to screen" : "Full size"}</span></Button>}
          {onDownload && <Button size="sm" className="gap-1.5" onClick={onDownload}><Download className="h-4 w-4" />Download PDF</Button>}
        </div>
        <FittedSheet document={document} fullSize={fullSize} onFits={setFits} />
      </DialogContent>
    </Dialog>
  );
}
