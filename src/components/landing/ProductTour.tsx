import { useRef } from "react";
import { motion, useReducedMotion, useScroll, useTransform } from "motion/react";

const screens = [
  { id: "sales", image: "deals", title: "Sales sees every deal.", copy: "Leads, contacts and deals on one board, with the value and next step on each card.", alt: "Deals board with columns for qualification, proposal, negotiation and won" },
  { id: "e-invoicing", image: "invoice", title: "Finance sends the invoice.", copy: "VAT is worked out for you. TS360 checks the details, signs the invoice and adds its reference and QR code.", alt: "An invoice form with customer, dates, VAT, total and a list of checks" },
  { id: "accounting", image: "reports", title: "The books follow.", copy: "Signed invoices post to your ledger. Read the trial balance, profit and loss, and balance sheet whenever you want.", alt: "Trial balance listing each account with debits, credits and balance" },
  { id: "overview", image: "dashboard", title: "You see what needs you.", copy: "Overdue, rejected and unfinished invoices come first, so the day starts with a short list.", alt: "Dashboard listing overdue, rejected and draft invoices that need attention" },
] as const;

function Screen({ item, index }: { item: (typeof screens)[number]; index: number }) {
  const still = useReducedMotion();
  const ref = useRef<HTMLElement>(null);
  const { scrollYProgress } = useScroll({ target: ref, offset: ["start end", "start start"] });
  const y = useTransform(scrollYProgress, [0, 1], [90, 0]);
  return (
    <article className="tour-card" id={item.id} ref={ref} data-tone={index} style={{ "--i": index } as React.CSSProperties}>
      <div><h3>{item.title}</h3><p>{item.copy}</p></div>
      <motion.img src={`/images/home/ts360-${item.image}.webp`} width={2046} height={1600} loading="lazy" alt={item.alt} style={still ? undefined : { y }} />
    </article>
  );
}

export function ProductTour() {
  return (
    <section className="tour" id="products">
      <div className="t-shell">
        <h2>One workspace. Everyone in it.</h2>
        <div className="tour-stack">{screens.map((item, index) => <Screen key={item.id} item={item} index={index} />)}</div>
        <p className="t-note">Real TS360 screens, shown with sample data.</p>
      </div>
    </section>
  );
}
