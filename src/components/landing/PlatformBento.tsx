import { useEffect, useRef, useState, type ReactNode } from "react";
import { Check } from "lucide-react";
import { AnimatePresence, motion, useInView, useReducedMotion } from "motion/react";

/** Moves through `count` states while on screen. People who prefer less motion get the first state only. */
function useLoop(count: number, ms: number) {
  const ref = useRef<HTMLDivElement>(null);
  const inView = useInView(ref, { amount: 0.4 });
  const still = Boolean(useReducedMotion());
  const [tick, setTick] = useState(0);
  useEffect(() => {
    if (!inView || still) return;
    const timer = window.setInterval(() => setTick((value) => (value + 1) % count), ms);
    return () => window.clearInterval(timer);
  }, [inView, still, count, ms]);
  return { ref, tick, still, inView };
}

const states = ["Draft", "Validated", "Signed", "Confirmed"] as const;
function InvoiceFeed() {
  const { ref, tick } = useLoop(4, 1700);
  const rows = [["INV-00124", "Northern Grains Co.", 3], ["INV-00125", "Zenith Foods", 2], ["INV-00126", "Bluewave Telecoms", 1], ["INV-00127", "Delta Marine", 0]] as const;
  return (
    <div className="bento-feed" ref={ref}>
      {rows.map(([number, customer, start]) => {
        const state = Math.min(3, start + tick);
        return <div key={number}><span>{number}</span><strong>{customer}</strong><span className="bento-dots">{states.map((name, i) => <i key={name} className={i <= state ? "on" : ""} />)}</span><em className={state === 3 ? "is-final" : ""}>{states[state]}</em></div>;
      })}
    </div>
  );
}

function SalesBoard() {
  const { ref, tick } = useLoop(4, 1700);
  const stages = ["Qualify", "Propose", "Negotiate", "Won"];
  return (
    <div className="bento-board" ref={ref}>
      {stages.map((name, i) => (
        <div key={name} className={i === tick ? "is-lit" : ""}>
          <p>{name}</p>
          {i === tick && <motion.div layoutId="bento-deal" className="bento-deal is-main" transition={{ type: "spring", stiffness: 150, damping: 21 }}>₦4.38m</motion.div>}
          {i !== 3 && <div className="bento-deal">{["₦960k", "₦2.27m", "₦3.1m"][i]}</div>}
          {i === 0 && <div className="bento-deal">₦1.4m</div>}
        </div>
      ))}
    </div>
  );
}

function LedgerBars() {
  const { ref, inView, still } = useLoop(1, 60_000);
  const months = [[62, 41], [70, 48], [66, 44], [81, 50], [88, 57], [100, 61]];
  return (
    <div className="bento-chart"><p><span>Income</span><span>Expenses</span></p><div className="bento-bars" ref={ref}>
      {months.map(([income, expense], i) => <div key={i}>{[income, expense].map((height, j) => <motion.i key={j} className={j ? "is-expense" : ""} style={{ height: `${height}%` }} initial={still ? false : { scaleY: 0 }} animate={inView || still ? { scaleY: 1 } : undefined} transition={{ duration: 0.7, delay: i * 0.08 + j * 0.06, ease: [0.22, 1, 0.36, 1] }} />)}</div>)}
    </div></div>
  );
}

function CustomerCards() {
  const { ref, tick } = useLoop(3, 2300);
  const people = [["Northern Grains Co.", "6 invoices, 2 open deals"], ["Zenith Foods", "11 invoices, 1 open deal"], ["Kano Textile Mills", "4 invoices, 3 open deals"]];
  return (
    <div className="bento-cards" ref={ref}>
      {people.map(([name, detail], i) => {
        const place = (i - tick + 3) % 3;
        return <motion.div key={name} animate={{ y: place * 16, scale: 1 - place * 0.06 }} style={{ zIndex: 3 - place }} transition={{ type: "spring", stiffness: 170, damping: 22 }}><strong>{name}</strong><span>{detail}</span></motion.div>;
      })}
    </div>
  );
}

function ActivityLog() {
  const { ref, tick, still } = useLoop(4, 2000);
  const events = ["Finance signed INV-00124", "Admin invited a team member", "Sales moved a deal to Won", "Finance posted a journal"];
  return (
    <div className="bento-log" ref={ref}>
      <AnimatePresence initial={false} mode="popLayout">
        {[0, 1, 2].map((offset) => {
          const event = events[(tick - offset + 8) % 4];
          return <motion.div layout={!still} key={event} initial={still ? false : { opacity: 0, y: -18 }} animate={{ opacity: 1, y: 0 }} exit={{ opacity: 0 }} transition={{ duration: 0.35 }}><Check size={14} strokeWidth={3} />{event}</motion.div>;
        })}
      </AnimatePresence>
    </div>
  );
}

function Tile({ id, name, text, wide, children }: { id?: string; name: string; text: string; wide?: boolean; children: ReactNode }) {
  return <article className={`bento-tile${wide ? " is-wide" : ""}`} id={id}><div className="bento-art" aria-hidden="true">{children}</div><h3>{name}</h3><p>{text}</p></article>;
}

const next = [
  { id: "inventory", name: "Inventory", text: "Stock levels and movement" },
  { id: "banking", name: "Banking", text: "Accounts and transactions" },
  { id: "human-resources", name: "Human Resources", text: "People and workforce records" },
];

export function PlatformBento() {
  return (
    <section className="bento" id="products" aria-labelledby="bento-heading">
      <div className="shell">
        <div className="bento-heading"><h2 id="bento-heading">Your whole business, moving together.</h2><p>Every team works in the same place, on the same customers, with the same numbers.</p></div>
        <div className="bento-grid">
          <Tile id="e-invoicing" wide name="E-invoicing" text="Follow every invoice from draft to NRS confirmation, and see which ones need you."><InvoiceFeed /></Tile>
          <Tile id="sales" wide name="Sales and CRM" text="Track leads, contacts and deals, and always know the next step."><SalesBoard /></Tile>
          <Tile id="accounting" name="Accounting" text="Journals, chart of accounts, profit and loss, and balance sheet."><LedgerBars /></Tile>
          <Tile name="Customers and products" text="One record for each customer, shared by sales and finance."><CustomerCards /></Tile>
          <Tile name="Team and audit trail" text="Give people the right access, and see who did what."><ActivityLog /></Tile>
        </div>
        <div className="bento-next"><h3>Coming next</h3><ul>{next.map((item) => <li key={item.id} id={item.id}><strong>{item.name}</strong><span>{item.text}</span></li>)}</ul></div>
      </div>
    </section>
  );
}
