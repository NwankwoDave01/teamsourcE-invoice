import { useEffect, useRef, type ReactNode } from "react";
import { animate, motion } from "motion/react";
import { ArrowRight, CalendarClock, Check, CircleX, FileText, MousePointer2 } from "lucide-react";
import { QR_PATH, QR_SIZE } from "./sampleQr";

/** `beat` is the current frame. `still` shows the finished frame with no movement. */
export interface SceneProps { beat: number; still: boolean }

const EASE = [0.22, 1, 0.36, 1] as const;
const naira = (value: number) => "₦" + Math.round(value).toLocaleString("en-NG");
const plain = (value: number) => Math.round(value).toLocaleString("en-NG");

/** Rolls from the previous figure to the new one. */
function Count({ value, still, format = naira }: { value: number; still: boolean; format?: (value: number) => string }) {
  const ref = useRef<HTMLSpanElement>(null);
  const shown = useRef(value);
  useEffect(() => {
    const paint = (now: number) => { shown.current = now; if (ref.current) ref.current.textContent = format(now); };
    if (still) { paint(value); return; }
    const run = animate(shown.current, value, { duration: 0.6, ease: "easeOut", onUpdate: paint });
    return () => run.stop();
  }, [value, still, format]);
  return <span ref={ref}>{format(shown.current)}</span>;
}

function Frame({ title, children }: { title: string; children: ReactNode }) {
  return <><header className="scene-bar"><strong>{title}</strong><span>Search records</span><b>DA</b></header><div className="scene-body">{children}</div></>;
}

const columns = ["Qualification", "Proposal", "Negotiation", "Won"];
const deals = [
  { name: "Office chairs", company: "Adeola Ventures", value: 1500000, column: 0 },
  { name: "Generator service", company: "Harbour Freight", value: 2300000, column: 0 },
  { name: "A4 paper cartons", company: "Okonkwo & Sons", value: 2230000, column: 1 },
  { name: "Consulting hours", company: "Northern Grains Co.", value: 2960000, column: 2 },
  { name: "Network install", company: "Zenith Foods", value: 3690000, column: 3 },
];
const moving = { name: "Solar panels", company: "Bluewave Telecoms", value: 4200000 };

export function DealsScene({ beat, still }: SceneProps) {
  const at = beat < 2 ? 1 : beat < 5 ? 2 : 3;
  const held = !still && (beat === 1 || beat === 2 || beat === 4 || beat === 5);
  const won = beat >= 6;
  const total = (column: number) => deals.filter((deal) => deal.column === column).reduce((sum, deal) => sum + deal.value, column === at ? moving.value : 0);
  const spot = (column: number, row: number) => ({ x: `${column * 100}%`, y: `${row * 7.1}em` });
  return (
    <Frame title="Deals">
      <p className="scene-totals"><span>Open <b><Count still={still} value={total(0) + total(1) + total(2)} /></b></span><span>Won <b data-good={won}><Count still={still} value={total(3)} /></b></span></p>
      <div className="deals" data-at={at}>
        {columns.map((name, column) => <div className="deals-column" key={name} data-target={held && column === at}><strong>{name}</strong><small><Count still={still} value={total(column)} /></small></div>)}
        <div className="deals-cards">
          {deals.map((deal) => {
            const row = deals.filter((other) => other.column === deal.column).indexOf(deal) + (deal.column === at ? 1 : 0);
            return <motion.div className="deal" key={deal.name} initial={false} animate={spot(deal.column, row)} transition={{ duration: still ? 0 : 0.4, ease: EASE }}><div><strong>{deal.name}</strong><small>{deal.company}</small><b>{naira(deal.value)}</b></div></motion.div>;
          })}
          <motion.div className="deal" data-moving data-held={held} data-won={won} initial={false} animate={{ ...spot(at, 0), rotate: held ? 3 : 0, scale: held ? 1.05 : 1 }} transition={{ duration: still ? 0 : 0.6, ease: EASE }}>
            <div><strong>{moving.name}</strong><small>{moving.company}</small><b>{naira(moving.value)}</b><i><Check strokeWidth={4} /></i></div>
            <MousePointer2 className="deal-pointer" fill="currentColor" />
          </motion.div>
        </div>
      </div>
    </Frame>
  );
}

const lines = [["Office chair", 4, 85000], ["Standing desk", 2, 240000], ["Laser printer", 1, 310000]] as const;
const checks = ["Customer TIN", "Items and totals", "VAT at 7.5%"];

export function InvoiceScene({ beat, still }: SceneProps) {
  const shown = lines.slice(0, Math.max(0, beat - 1));
  const net = shown.reduce((sum, [, quantity, price]) => sum + quantity * price, 0);
  const signed = beat >= 8;
  return (
    <Frame title="Invoice INV-2026-01048">
      <div className="bill">
        <div className="bill-form">
          <small>Customer</small>
          <p className="bill-field" data-on={beat >= 1}><motion.span initial={false} animate={{ clipPath: beat >= 1 ? "inset(0 0% 0 0)" : "inset(0 100% 0 0)" }} transition={{ duration: still || beat === 0 ? 0 : 0.5, ease: "linear" }}>Adeola Ventures</motion.span></p>
          <small>Items</small>
          {lines.map(([name, quantity, price], index) => {
            const on = beat >= index + 2;
            return <p className="bill-line" key={name}><motion.span initial={false} animate={on ? { opacity: 1, x: 0 } : { opacity: 0, x: -24 }} transition={{ duration: still || beat === 0 ? 0 : 0.45, ease: EASE }}><span>{name}</span><em>× {quantity}</em><b>{naira(quantity * price)}</b></motion.span></p>;
          })}
        </div>
        <div className="bill-side">
          <p><span>Subtotal</span><Count still={still} value={net} /></p>
          <p><span>VAT</span><Count still={still} value={net * 0.075} /></p>
          <p className="bill-total"><span>Total</span><Count still={still} value={net * 1.075} /></p>
          <div className="bill-proof">
            <motion.ul initial={false} animate={{ opacity: signed ? 0 : 1 }} transition={{ duration: still ? 0 : 0.25 }}>{checks.map((name, index) => <li key={name} data-done={beat >= index + 5}><i><Check strokeWidth={4} /></i>{name}</li>)}</motion.ul>
            <motion.div className="bill-signed" initial={false} animate={{ clipPath: signed ? "inset(0 0 0% 0)" : "inset(0 0 100% 0)" }} transition={{ duration: still || !signed ? 0 : 0.6, delay: still || !signed ? 0 : 0.15 }}>
              <svg viewBox={`0 0 ${QR_SIZE} ${QR_SIZE}`} shapeRendering="crispEdges"><path d={QR_PATH} fill="currentColor" /></svg><span><b>Signed</b>Reference and QR code added</span>
            </motion.div>
          </div>
        </div>
      </div>
    </Frame>
  );
}

const accounts = [
  { name: "Cash at bank", debit: 18450000, credit: 0, adds: 0 },
  { name: "Accounts receivable", debit: 4200000, credit: 0, adds: 1214750 },
  { name: "Sales revenue", debit: 0, credit: 11800000, adds: 1130000 },
  { name: "VAT payable", debit: 0, credit: 885000, adds: 84750 },
  { name: "Share capital", debit: 0, credit: 9965000, adds: 0 },
];

export function BooksScene({ beat, still }: SceneProps) {
  const rows = accounts.map((row, index) => {
    const added = beat >= index + 5 ? row.adds : 0;
    return { ...row, debit: row.debit && row.debit + added, credit: row.credit && row.credit + added, now: !still && row.adds > 0 && beat === index + 5 };
  });
  const sum = (side: "debit" | "credit") => rows.reduce((all, row) => all + row[side], 0);
  const balanced = beat >= 9;
  return (
    <Frame title="Trial balance">
      <div className="books-in"><motion.p initial={false} animate={beat >= 5 ? { opacity: 1, y: 0 } : { opacity: 0, y: -30 }} transition={still || beat === 0 ? { duration: 0 } : { type: "spring", stiffness: 320, damping: 20 }}><i><Check strokeWidth={4} /></i><span>INV-2026-01048 signed</span><b>{naira(1214750)}</b></motion.p></div>
      <div className="books">
        <p className="books-head"><span>Account</span><span>Debit</span><span>Credit</span></p>
        {rows.map((row, index) => (
          <motion.p key={row.name} data-now={row.now} initial={false} animate={beat >= index ? { opacity: 1, x: 0 } : { opacity: 0, x: 40 }} transition={{ duration: still ? 0 : 0.45, ease: EASE }}>
            <span>{row.name}</span><span>{row.debit > 0 && <Count still={still} format={plain} value={row.debit} />}</span><span>{row.credit > 0 && <Count still={still} format={plain} value={row.credit} />}</span>
          </motion.p>
        ))}
        <motion.p className="books-sum" initial={false} animate={{ opacity: balanced ? 1 : 0, y: balanced ? 0 : 14 }} transition={{ duration: still || !balanced ? 0 : 0.4 }}><span>Balanced<i><Check strokeWidth={4} /></i></span><span>{plain(sum("debit"))}</span><span>{plain(sum("credit"))}</span></motion.p>
      </div>
    </Frame>
  );
}

const tasks = [
  { icon: CalendarClock, count: 3, name: "Overdue invoices", note: "Oldest is 12 days past due", action: "Review" },
  { icon: CircleX, count: 1, name: "Rejected invoice", note: "Find out why and resolve it", action: "Resolve" },
  { icon: FileText, count: 2, name: "Draft invoices", note: "Finish preparing these", action: "Finish" },
];

export function DashboardScene({ beat, still }: SceneProps) {
  const cleared = tasks.filter((_, index) => beat >= index * 2 + 5);
  const left = tasks.reduce((sum, task) => sum + task.count, 0) - cleared.reduce((sum, task) => sum + task.count, 0);
  return (
    <Frame title="Dashboard">
      <div className="tasks">
        <p className="tasks-head"><strong>Needs attention</strong><span data-clear={left === 0}>{left === 0 ? <>All clear <Check strokeWidth={4} /></> : <>{left} to do</>}</span></p>
        {tasks.map(({ icon: Icon, ...task }, index) => {
          const done = beat >= index * 2 + 5;
          return (
            <motion.div key={task.name} data-tone={index} data-done={done} data-now={!still && beat === index * 2 + 4} initial={false} animate={beat >= index + 1 ? { opacity: 1, y: 0 } : { opacity: 0, y: 26 }} transition={{ duration: still || beat === 0 ? 0 : 0.45, ease: EASE }}>
              <i>{done ? <Check strokeWidth={3.5} /> : <Icon />}</i><b><Count still={still} format={plain} value={done ? 0 : task.count} /></b><p><strong>{task.name}</strong><small>{task.note}</small></p><em>{done ? "Done" : <>{task.action}<ArrowRight /></>}</em>
            </motion.div>
          );
        })}
      </div>
      <div className="figures">
        <p><small>Confirmed invoice value</small><b><Count still={still} value={beat >= 2 ? 12882048 : 0} /></b></p>
        <p><small>Invoices this month</small><b><Count still={still} format={plain} value={beat >= 2 ? 16 : 0} /></b></p>
      </div>
    </Frame>
  );
}
