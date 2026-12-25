import { useEffect, useRef, useState, type ReactNode } from "react";
import { ArrowRight, BadgeCheck, Check, Pause, Play } from "lucide-react";
import { AnimatePresence, animate, motion, useInView, useReducedMotion } from "motion/react";
import { Link } from "react-router-dom";

const STEP_MS = 5200;
const EASE = [0.22, 1, 0.36, 1] as const;

// One invented sale is followed through every step, so the figures must agree with each other.
const SALE = { customer: "Northern Grains Co.", number: "INV-2026-00124", net: 4_380_000, vat: 328_500, total: 4_708_500 };
const naira = (value: number) => `₦${Math.round(value).toLocaleString("en-NG")}`;

const steps = [
  { id: "deal", name: "Win the deal", status: "Deal", text: "Your sales team moves the deal to Closed Won in the CRM." },
  { id: "invoice", name: "Raise the invoice", status: "Draft", text: "Add the line items. Tax and totals are worked out for you." },
  { id: "sign", name: "Validate and sign", status: "Signing", text: "Details are checked, then the invoice is digitally signed." },
  { id: "nrs", name: "Get NRS confirmation", status: "Confirmed", text: "The invoice gets its reference number and QR code." },
  { id: "books", name: "See it in your books", status: "Posted", text: "The signed invoice posts to your ledger, with VAT kept separate." },
] as const;

type SceneProps = { still: boolean };

/** Counts up once when it appears. */
function Amount({ value, still, delay = 0 }: { value: number; still: boolean; delay?: number }) {
  const [shown, setShown] = useState(still ? value : 0);
  useEffect(() => {
    if (still) { setShown(value); return; }
    const controls = animate(0, value, { duration: 0.9, delay, ease: EASE, onUpdate: setShown });
    return () => controls.stop();
  }, [value, still, delay]);
  return <>{naira(shown)}</>;
}

function Appear({ still, delay = 0, className, children }: SceneProps & { delay?: number; className?: string; children: ReactNode }) {
  return (
    <motion.div className={className} initial={still ? false : { opacity: 0, y: 10 }} animate={{ opacity: 1, y: 0 }} transition={{ duration: 0.45, delay, ease: EASE }}>
      {children}
    </motion.div>
  );
}

function DealScene({ still }: SceneProps) {
  const [won, setWon] = useState(still);
  useEffect(() => {
    if (still) { setWon(true); return; }
    const timer = window.setTimeout(() => setWon(true), 1300);
    return () => window.clearTimeout(timer);
  }, [still]);
  const card = (
    <motion.div layoutId="hero-deal" className={`flow-deal is-main${won ? " is-won" : ""}`} transition={{ type: "spring", stiffness: 130, damping: 19 }}>
      <strong>{SALE.customer}</strong><span>{naira(SALE.net)}</span>
    </motion.div>
  );
  return (
    <div className="flow-board">
      <div className="flow-column"><p>Proposal</p><div className="flow-deal"><strong>Zenith Foods</strong><span>₦2,275,000</span></div><div className="flow-deal"><strong>Kano Textile Mills</strong><span>₦964,000</span></div></div>
      <div className="flow-column"><p>Negotiation</p>{!won && card}<div className="flow-deal"><strong>Bluewave Telecoms</strong><span>₦3,100,000</span></div><div className="flow-deal"><strong>Lekki Construction</strong><span>₦1,820,000</span></div></div>
      <div className={`flow-column is-target${won ? " is-lit" : ""}`}><p>Closed won</p>{won && card}<div className="flow-deal"><strong>Delta Marine</strong><span>₦1,250,000</span></div></div>
    </div>
  );
}

function InvoiceScene({ still }: SceneProps) {
  const lines = [["Office chairs × 24", 2_040_000], ["Standing desks × 6", 1_440_000], ["Delivery and setup", 900_000]] as const;
  return (
    <div className="flow-paper">
      <div className="flow-paper-head"><div><small>Bill to</small><strong>{SALE.customer}</strong></div><div><small>Invoice</small><strong>{SALE.number}</strong></div></div>
      {lines.map(([name, amount], index) => <Appear key={name} still={still} delay={0.35 + index * 0.45} className="flow-line"><span>{name}</span><span>{naira(amount)}</span></Appear>)}
      <Appear still={still} delay={1.8} className="flow-line is-tax"><span>VAT 7.5%</span><span>{naira(SALE.vat)}</span></Appear>
      <Appear still={still} delay={2.1} className="flow-total"><span>Total</span><strong><Amount value={SALE.total} still={still} delay={2.1} /></strong></Appear>
    </div>
  );
}

function SignScene({ still }: SceneProps) {
  const checks = ["Customer and tax details", "Line items and totals", "Invoice type and currency", "Digital signature"];
  return (
    <div className="flow-sign">
      <ul>
        {checks.map((name, index) => (
          <li key={name}>
            <motion.span className="flow-tick" initial={still ? false : { scale: 0 }} animate={{ scale: 1 }} transition={{ type: "spring", stiffness: 380, damping: 18, delay: 0.5 + index * 0.6 }}><Check size={14} strokeWidth={3} /></motion.span>
            {name}
          </li>
        ))}
      </ul>
      <div className="flow-signature">
        <svg viewBox="0 0 240 90" fill="none"><motion.path d="M12 62c20-46 34-50 36-30S30 74 42 70s26-46 34-42-14 40-4 40 20-26 28-26-6 24 4 24 14-22 24-22 0 20 10 20 18-24 28-22-4 20 8 18 28-16 54-20" stroke="currentColor" strokeWidth="3" strokeLinecap="round" initial={still ? false : { pathLength: 0 }} animate={{ pathLength: 1 }} transition={{ duration: 1.5, delay: 2.2, ease: "easeInOut" }} /></svg>
        <small>Signed for Demo Trading Limited</small>
      </div>
    </div>
  );
}

// Decoration that looks like a QR code. It is not a scannable code.
const QR_SIZE = 21;
const qrPath = Array.from({ length: QR_SIZE * QR_SIZE }, (_, i) => {
  const x = i % QR_SIZE, y = Math.floor(i / QR_SIZE), far = QR_SIZE - 7;
  const corner = [[0, 0], [far, 0], [0, far]].find(([cx, cy]) => x >= cx - 1 && x <= cx + 7 && y >= cy - 1 && y <= cy + 7);
  if (corner) {
    const ring = Math.max(Math.abs(x - corner[0] - 3), Math.abs(y - corner[1] - 3));
    return ring === 3 || ring <= 1 ? `M${x} ${y}h1v1h-1z` : "";
  }
  return Math.abs(Math.sin(x * 12.9898 + y * 78.233) * 43758.5453) % 1 < 0.48 ? `M${x} ${y}h1v1h-1z` : "";
}).join("");

function NrsScene({ still }: SceneProps) {
  return (
    <div className="flow-nrs">
      <div className="flow-qr"><motion.svg viewBox={`0 0 ${QR_SIZE} ${QR_SIZE}`} shapeRendering="crispEdges" initial={still ? false : { clipPath: "inset(0 0 100% 0)" }} animate={{ clipPath: "inset(0 0 0% 0)" }} transition={{ duration: 1.1, delay: 0.3, ease: "easeInOut" }}><path d={qrPath} fill="currentColor" /></motion.svg></div>
      <div className="flow-nrs-copy">
        <Appear still={still} delay={0.5}><small>Invoice reference number</small><strong>INV202600124-DEMO-20261225</strong></Appear>
        <Appear still={still} delay={0.8}><small>Total</small><strong>{naira(SALE.total)}</strong></Appear>
        <motion.div className="flow-stamp" initial={still ? false : { opacity: 0, scale: 1.9, rotate: -16 }} animate={{ opacity: 1, scale: 1, rotate: -4 }} transition={{ type: "spring", stiffness: 260, damping: 17, delay: 1.5 }}><BadgeCheck size={20} />Confirmed</motion.div>
      </div>
    </div>
  );
}

function BooksScene({ still }: SceneProps) {
  const rows = [["Accounts receivable", SALE.total, null], ["Sales revenue", null, SALE.net], ["Output VAT", null, SALE.vat]] as const;
  return (
    <div className="flow-ledger">
      <div className="flow-ledger-row is-head"><span>Account</span><span>Debit</span><span>Credit</span></div>
      {rows.map(([name, debit, credit], index) => <Appear key={name} still={still} delay={0.3 + index * 0.45} className="flow-ledger-row"><span>{name}</span><span>{debit !== null && <Amount value={debit} still={still} delay={0.3 + index * 0.45} />}</span><span>{credit !== null && <Amount value={credit} still={still} delay={0.3 + index * 0.45} />}</span></Appear>)}
      <Appear still={still} delay={1.9} className="flow-ledger-row is-total"><span><Check size={15} strokeWidth={3} />Balanced</span><span>{naira(SALE.total)}</span><span>{naira(SALE.total)}</span></Appear>
    </div>
  );
}

const scenes = { deal: DealScene, invoice: InvoiceScene, sign: SignScene, nrs: NrsScene, books: BooksScene };

export function FlowHero() {
  const still = Boolean(useReducedMotion());
  const stage = useRef<HTMLDivElement>(null);
  const inView = useInView(stage, { amount: 0.3 });
  const [index, setIndex] = useState(0);
  const [paused, setPaused] = useState(false);
  const playing = !still && !paused && inView;
  const step = steps[index];
  const Scene = scenes[step.id];

  useEffect(() => {
    if (!playing) return;
    const timer = window.setTimeout(() => setIndex((current) => (current + 1) % steps.length), STEP_MS);
    return () => window.clearTimeout(timer);
  }, [playing, index]);

  // Someone who picks a step wants to look at it, so the tour stops there.
  const choose = (next: number) => { setIndex(next); setPaused(true); };

  return (
    <section className="flow-hero" id="platform">
      <svg className="flow-lines" viewBox="0 0 1440 800" preserveAspectRatio="xMidYMid slice" fill="none" aria-hidden="true">
        {["M560 40C800 40 900 330 1480 250", "M560 90C820 90 920 400 1480 330", "M560 140C840 140 940 470 1480 410"].map((d) => <g key={d}><path d={d} /><path d={d} pathLength={100} className="flow-pulse" /></g>)}
      </svg>
      <div className="shell flow-hero-grid">
        <div className="flow-hero-copy">
          <h1>From first deal to&nbsp;final ledger.</h1>
          <p>TS-Flow brings your sales, NRS e-invoicing and accounting into one workspace, made for Nigerian businesses.</p>
          <div className="flow-actions"><Link to="/auth/signup" className="flow-cta">Create your workspace <ArrowRight size={18} /></Link><a href="#products" className="flow-cta is-quiet">See what’s inside</a></div>
        </div>
        <div className="flow-stage" ref={stage}>
          <div className="flow-window" aria-hidden="true">
            <div className="flow-window-bar">
              <div><strong>{SALE.customer}</strong><span>{step.name}</span></div>
              <AnimatePresence mode="wait" initial={false}><motion.span key={step.id} className={`flow-status is-${step.id}`} initial={still ? false : { opacity: 0, y: 8 }} animate={{ opacity: 1, y: 0 }} exit={still ? undefined : { opacity: 0, y: -8 }} transition={{ duration: 0.2 }}>{step.status}</motion.span></AnimatePresence>
            </div>
            <div className="flow-scene">
              <AnimatePresence mode="wait" initial={false}>
                <motion.div key={step.id} className="flow-scene-inner" initial={still ? false : { opacity: 0, x: 36 }} animate={{ opacity: 1, x: 0 }} exit={still ? undefined : { opacity: 0, x: -36 }} transition={{ duration: 0.32, ease: EASE }}><Scene still={still} /></motion.div>
              </AnimatePresence>
            </div>
          </div>
        </div>
      </div>
      <div className="shell flow-rail">
        <ol aria-label="How a sale moves through TS-Flow">
          {steps.map((item, i) => (
            <li key={item.id} className={i === index ? "is-active" : i < index ? "is-done" : ""}>
              <button type="button" aria-current={i === index ? "step" : undefined} onClick={() => choose(i)}>
                <span className="flow-rail-bar" aria-hidden="true"><i key={`${index}-${playing}`} style={{ animationDuration: `${STEP_MS}ms` }} className={i === index && playing ? "is-running" : ""} /></span>
                <strong>{item.name}</strong><span className="flow-rail-text">{item.text}</span>
              </button>
            </li>
          ))}
        </ol>
        <div className="flow-rail-foot">
          <span>Example using sample data</span>
          {!still && <button type="button" onClick={() => setPaused(!paused)}>{paused ? <Play size={14} /> : <Pause size={14} />}{paused ? "Play the tour" : "Pause the tour"}</button>}
        </div>
      </div>
    </section>
  );
}
