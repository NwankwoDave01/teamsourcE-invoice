import { useCallback, useEffect, useRef, useState } from "react";
import { AnimatePresence, animate, motion, useInView, useMotionValue, useMotionValueEvent, useReducedMotion, useTransform } from "motion/react";
import { ArrowRight, Check, Pause, Play } from "lucide-react";
import { Link } from "react-router-dom";
import { LOGO_PATHS } from "@/lib/brandLogo";
import { QR_PATH, QR_SIZE } from "./sampleQr";

// The part of the logo drawing that holds "360".
const VIEW = { x: 452, y: 14, w: 452, h: 216 };
// One line through the middle of the 3, the 6 and the 0.
const ROUTE = "M456.5 36.5H590L532 96C566 95 589.5 118 589.5 151A58.5 58.5 0 0 0 706.5 151L705 123A88 88 0 1 1 731 185";

// `at` is how far along the route each step sits.
const steps = [
  { name: "Win the deal", chip: "Deal won", at: 0.065 },
  { name: "Raise the invoice", chip: "INV-00124", at: 0.26 },
  { name: "Check it", chip: "Checked", at: 0.42 },
  { name: "Sign it", chip: "Signed", at: 0.7 },
  { name: "See it in the books", chip: "Posted", at: 1 },
] as const;
const LAST = steps.length - 1;
const HOLD = [2200, 2200, 2200, 2400, 4200];

function StepDetail({ step }: { step: number }) {
  if (step === 0) return <><small>Northern Grains Co.</small><strong>₦4,380,000</strong><span>Moved to Won by sales</span></>;
  if (step === 1) return <><small>Invoice total</small><strong>₦4,708,500</strong><span>₦328,500 VAT worked out</span></>;
  if (step === 2) return <ul>{["Customer and TIN", "Items and totals", "VAT and currency"].map((item) => <li key={item}><Check aria-hidden strokeWidth={3} />{item}</li>)}</ul>;
  if (step === 3) return <><svg className="h360-qr" viewBox={`0 0 ${QR_SIZE} ${QR_SIZE}`} shapeRendering="crispEdges" aria-hidden><path d={QR_PATH} fill="currentColor" /></svg><span>Reference and QR code added</span></>;
  return <dl><div><dt>Receivable</dt><dd>4,708,500</dd></div><div><dt>Sales</dt><dd>4,380,000</dd></div><div><dt>VAT</dt><dd>328,500</dd></div><p>Balanced</p></dl>;
}

export function Hero360() {
  const still = !!useReducedMotion();
  const stage = useRef<HTMLDivElement>(null);
  const route = useRef<SVGPathElement>(null);
  const chip = useRef<HTMLDivElement>(null);
  const visible = useInView(stage, { amount: 0.3 });
  const [step, setStep] = useState(still ? LAST : 0);
  const [playing, setPlaying] = useState(!still);
  const progress = useMotionValue(still ? 1 : 0);

  const place = useCallback((value: number) => {
    const line = route.current;
    if (!line?.getPointAtLength || !chip.current) return;
    const point = line.getPointAtLength(line.getTotalLength() * value);
    chip.current.style.left = `${((point.x - VIEW.x) / VIEW.w) * 100}%`;
    chip.current.style.top = `${((point.y - VIEW.y) / VIEW.h) * 100}%`;
  }, []);
  useMotionValueEvent(progress, "change", place);
  useEffect(() => place(progress.get()), [place, progress]);

  useEffect(() => {
    if (still) { progress.set(steps[step].at); return; }
    const run = animate(progress, steps[step].at, { duration: step === 0 ? 0.9 : 1.3, ease: [0.65, 0, 0.35, 1] });
    return () => run.stop();
  }, [step, still, progress]);

  useEffect(() => {
    if (!playing || !visible || still) return;
    const timer = window.setTimeout(() => setStep((now) => (now === LAST ? 0 : now + 1)), 1300 + HOLD[step]);
    return () => window.clearTimeout(timer);
  }, [playing, visible, still, step]);

  const main = useTransform(progress, (v) => 1 - v);
  const threeFoot = useTransform(progress, [0.32, 0.42], [1, 0]);
  const sixTop = useTransform(progress, [0.32, 0.46], [1, 0]);
  const sixHook = useTransform(progress, [0.42, 0.52], [1, 0]);
  const finish = useTransform(progress, [0.94, 1], [0, 1]);
  const stroke = { fill: "none", stroke: "#fff", strokeWidth: 42, pathLength: 1, strokeDasharray: "1 2" } as const;

  return (
    <section className="h360" id="platform">
      <div className="t-shell">
        <div className="h360-top">
          <h1>Every sale,<br />all the way round.</h1>
          <div>
            <p>TS360 is where Nigerian businesses win the deal, sign the NRS e-invoice and keep the books.</p>
            <div className="t-actions">
              <Link className="t-btn" to="/auth/signup">Create your workspace <ArrowRight aria-hidden /></Link>
              <a className="t-link" href="#try">Try it on this page</a>
            </div>
          </div>
        </div>

        <div className="h360-main">
        <p className="h360-nrs">E-invoicing for<img src="/images/trust/nrs-official-wide.webp" width={542} height={152} alt="Nigeria Revenue Service" /></p>
        <div className="h360-stage" ref={stage}>
          <div className="h360-art">
          <svg viewBox={`${VIEW.x} ${VIEW.y} ${VIEW.w} ${VIEW.h}`} aria-hidden>
            <defs>
              <linearGradient id="h360-ribbon" gradientUnits="userSpaceOnUse" x1="485" y1="205" x2="690" y2="35">
                <stop offset="0" stopColor="#0148d0" /><stop offset=".22" stopColor="#016cee" /><stop offset=".45" stopColor="#0398fe" /><stop offset="1" stopColor="#03dcfe" />
              </linearGradient>
              <mask id="h360-drawn" maskUnits="userSpaceOnUse" x={VIEW.x} y={VIEW.y} width={VIEW.w} height={VIEW.h}>
                <motion.path d={ROUTE} {...stroke} style={{ strokeDashoffset: main }} />
                <motion.rect x={VIEW.x} y={VIEW.y} width={VIEW.w} height={VIEW.h} fill="#fff" style={{ opacity: finish }} />
              </mask>
              <mask id="h360-ribbon-drawn" maskUnits="userSpaceOnUse" x={VIEW.x} y={VIEW.y} width={VIEW.w} height={VIEW.h}>
                <motion.path d="M589.5 143V151A58.5 58.5 0 0 1 472 151V138" {...stroke} style={{ strokeDashoffset: threeFoot }} />
                <motion.path d="M589.5 151C589.5 122 600 110 614 96L712 4" {...stroke} strokeWidth={56} style={{ strokeDashoffset: sixTop }} />
                <motion.path d="M625 100C665 80 700 105 704 136" {...stroke} strokeWidth={70} style={{ strokeDashoffset: sixHook }} />
                <motion.rect x={VIEW.x} y={VIEW.y} width={VIEW.w} height={VIEW.h} fill="#fff" style={{ opacity: finish }} />
              </mask>
            </defs>
            <path className="h360-track" d={LOGO_PATHS.three + LOGO_PATHS.ribbon + LOGO_PATHS.zero} />
            <path mask="url(#h360-drawn)" fill="#003fca" d={LOGO_PATHS.three + LOGO_PATHS.zero} />
            <path mask="url(#h360-ribbon-drawn)" fill="url(#h360-ribbon)" d={LOGO_PATHS.ribbon} />
            <path ref={route} d={ROUTE} fill="none" />
          </svg>
          <div className="h360-chip" ref={chip} aria-hidden>
            <AnimatePresence mode="wait" initial={false}>
              <motion.span key={step} initial={still ? false : { y: "70%", opacity: 0 }} animate={{ y: 0, opacity: 1 }} exit={still ? undefined : { y: "-70%", opacity: 0 }} transition={{ duration: 0.2 }}>{steps[step].chip}</motion.span>
            </AnimatePresence>
          </div>
          </div>
          <div className="h360-detail">
            <AnimatePresence mode="wait" initial={false}>
              <motion.div key={step} initial={still ? false : { opacity: 0, scale: 0.94 }} animate={{ opacity: 1, scale: 1 }} exit={still ? undefined : { opacity: 0 }} transition={{ duration: 0.3, delay: still ? 0 : 0.15 }}><StepDetail step={step} /></motion.div>
            </AnimatePresence>
          </div>
        </div>

        <div className="h360-steps">
          <ol>
            {steps.map((item, index) => (
              <li key={item.name}>
                <button type="button" aria-current={index === step ? "step" : undefined} onClick={() => { setPlaying(false); setStep(index); }}>{item.name}</button>
              </li>
            ))}
          </ol>
          {!still && <button type="button" className="h360-pause" onClick={() => setPlaying((now) => !now)}>{playing ? <Pause aria-hidden /> : <Play aria-hidden />}{playing ? "Pause" : "Play"}</button>}
        </div>
        </div>
        <p className="t-note">Example using sample data.</p>
      </div>
    </section>
  );
}
