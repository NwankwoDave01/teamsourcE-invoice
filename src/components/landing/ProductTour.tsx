import { useEffect, useRef, useState, type ComponentType } from "react";
import { useInView, useReducedMotion } from "motion/react";
import { Pause, Play } from "lucide-react";
import { BooksScene, DashboardScene, DealsScene, InvoiceScene, type SceneProps } from "./TourScenes";

interface Item { id: string; title: string; copy: string; alt: string; Scene: ComponentType<SceneProps>; beats: number }

const BEAT_MS = 620;
const screens: Item[] = [
  { id: "sales", Scene: DealsScene, beats: 11, title: "Sales sees every deal.", copy: "Leads, contacts and deals on one board, with the value and next step on each card.", alt: "A deal moves across the board from proposal to negotiation to won, and the totals update" },
  { id: "e-invoicing", Scene: InvoiceScene, beats: 14, title: "Finance sends the invoice.", copy: "VAT is worked out for you. TS360 checks the details, signs the invoice and adds its reference and QR code.", alt: "An invoice is filled in, VAT and the total are worked out, three checks pass and it is signed with a QR code" },
  { id: "accounting", Scene: BooksScene, beats: 14, title: "The books follow.", copy: "Signed invoices post to your ledger. Read the trial balance, profit and loss, and balance sheet whenever you want.", alt: "A signed invoice updates receivables, sales and VAT in the trial balance, and both sides balance" },
  { id: "overview", Scene: DashboardScene, beats: 14, title: "You see what needs you.", copy: "Overdue, rejected and unfinished invoices come first, so the day starts with a short list.", alt: "Overdue, rejected and draft invoices are dealt with one by one until the list is clear" },
];

function Screen({ item, index, still, playing, toggle }: { item: Item; index: number; still: boolean; playing: boolean; toggle: () => void }) {
  const ref = useRef<HTMLDivElement>(null);
  const visible = useInView(ref, { amount: 0.4 });
  const [beat, setBeat] = useState(0);
  useEffect(() => { if (!visible) setBeat(0); }, [visible]);
  useEffect(() => {
    if (still || !playing || !visible) return;
    const timer = window.setInterval(() => setBeat((now) => (now + 1) % item.beats), BEAT_MS);
    return () => window.clearInterval(timer);
  }, [still, playing, visible, item.beats]);
  return (
    <article className="tour-card" id={item.id} data-tone={index} style={{ "--i": index } as React.CSSProperties}>
      <div className="tour-copy">
        <h3>{item.title}</h3><p>{item.copy}</p>
        {!still && <button type="button" onClick={toggle} aria-label={playing ? "Pause the product examples" : "Play the product examples"}>{playing ? <><Pause aria-hidden />Pause</> : <><Play aria-hidden />Play</>}</button>}
      </div>
      <div className="scene" ref={ref} role="img" aria-label={item.alt}><div aria-hidden><item.Scene beat={still ? item.beats - 1 : beat} still={still} /></div></div>
    </article>
  );
}

export function ProductTour() {
  const still = !!useReducedMotion();
  const [playing, setPlaying] = useState(true);
  return (
    <section className="tour" id="products">
      <div className="t-shell">
        <h2>One workspace. Everyone in it.</h2>
        <div className="tour-stack">{screens.map((item, index) => <Screen key={item.id} item={item} index={index} still={still} playing={playing} toggle={() => setPlaying((now) => !now)} />)}</div>
        <p className="t-note">Simplified TS360 screens, shown with sample data.</p>
      </div>
    </section>
  );
}
