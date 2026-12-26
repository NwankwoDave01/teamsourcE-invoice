import { useEffect, useRef, useState } from "react";
import { AnimatePresence, motion, useInView, useMotionValueEvent, useReducedMotion, useScroll, useSpring, useTransform } from "motion/react";
import { Check } from "lucide-react";
import { certifications } from "@/data/certifications";

// The ribbon passes under and over each badge in turn, like the 360 in the logo.
const RIBBON = "M50 0V190A150 150 0 0 0 350 190A150 150 0 0 1 650 190A150 150 0 0 0 950 190A150 150 0 0 1 1250 190V310";
const REACHED_AT = [0.2, 0.42, 0.64, 0.86];

function Certificates() {
  const still = !!useReducedMotion();
  const area = useRef<HTMLDivElement>(null);
  const { scrollYProgress } = useScroll({ target: area, offset: ["start 80%", "center 52%"] });
  const drawn = useSpring(scrollYProgress, { stiffness: 70, damping: 22 });
  const offset = useTransform(drawn, (value) => 1 - Math.min(1, Math.max(0, value)));
  const [reached, setReached] = useState(still ? certifications.length : 0);
  const [picked, setPicked] = useState<number | null>(null);
  useMotionValueEvent(drawn, "change", (value) => {
    const count = REACHED_AT.filter((at) => value >= at).length;
    setReached((now) => Math.max(now, count));
  });
  const shown = picked ?? (still ? 0 : Math.max(0, reached - 1));
  const current = certifications[shown];

  return (
    <div className="certs" ref={area}>
      <div className="certs-art">
        <svg viewBox="0 0 1300 380" aria-hidden>
          <defs>
            <linearGradient id="certs-ribbon" gradientUnits="userSpaceOnUse" x1="50" y1="0" x2="1250" y2="0">
              <stop offset="0" stopColor="#003fca" /><stop offset=".5" stopColor="#0398fe" /><stop offset="1" stopColor="#03dcfe" />
            </linearGradient>
          </defs>
          <path d={RIBBON} fill="none" stroke="#e6eefb" strokeWidth="36" />
          <motion.path d={RIBBON} fill="none" stroke="url(#certs-ribbon)" strokeWidth="36" pathLength={1} strokeDasharray="1 2" style={{ strokeDashoffset: still ? 0 : offset }} />
          {reached === certifications.length && !still && <path className="certs-glint" d={RIBBON} fill="none" stroke="#fff" strokeWidth="36" pathLength={1} />}
        </svg>
        {certifications.map((item, index) => (
          <button key={item.name} type="button" className="cert" aria-pressed={index === shown} aria-label={item.title} style={{ left: `${((200 + index * 300) / 1300) * 100}%` }} onClick={() => setPicked(index)}>
            <motion.span initial={still ? false : { scale: 1.7, opacity: 0, rotate: -16 }} animate={index < reached ? { scale: 1, opacity: 1, rotate: 0 } : undefined} transition={{ type: "spring", stiffness: 300, damping: 17 }}>
              <img src={item.image} alt="" data-badge={item.name} />
            </motion.span>
          </button>
        ))}
      </div>
      <div className="certs-detail" aria-live="polite">
        <AnimatePresence mode="wait" initial={false}>
          <motion.div key={current.name} initial={still ? false : { opacity: 0, y: 18 }} animate={{ opacity: 1, y: 0 }} exit={still ? undefined : { opacity: 0, y: -12 }} transition={{ duration: 0.25 }}>
            <h3>{current.title}</h3>
            <p>{current.detail}</p>
            <p><strong>For you:</strong> {current.benefit}</p>
          </motion.div>
        </AnimatePresence>
      </div>
    </div>
  );
}

const CODE = "482915";
const roles = [["Sales", [true, false, false]], ["Finance", [false, true, true]], ["Viewer", [false, false, false]]] as const;
const log = ["Finance signed INV-00124", "Sales moved a deal to Won", "Admin invited a team member", "Finance posted a journal"];

function Safeguards() {
  const still = !!useReducedMotion();
  const ref = useRef<HTMLDListElement>(null);
  const visible = useInView(ref, { amount: 0.3 });
  const [beat, setBeat] = useState(still ? 7 : 0);
  useEffect(() => {
    if (still || !visible) return;
    const timer = window.setInterval(() => setBeat((now) => now + 1), 420);
    return () => window.clearInterval(timer);
  }, [still, visible]);
  const typed = beat % 14;
  const role = Math.floor(beat / 5) % roles.length;
  const line = Math.floor(beat / 5);

  return (
    <dl className="guards" ref={ref}>
      <div>
        <div className="guard-scene guard-code" data-done={typed >= 7} aria-hidden>
          {[...CODE].map((digit, index) => <span key={index}>{typed > index ? digit : ""}</span>)}
          <b><Check strokeWidth={3.5} /></b>
        </div>
        <dt>Two-step sign-in</dt>
        <dd>Everyone confirms it is really them with an authenticator app.</dd>
      </div>
      <div>
        <div className="guard-scene guard-roles" aria-hidden>
          <p><span />{["Deals", "Invoices", "Books"].map((area) => <span key={area}>{area}</span>)}</p>
          {roles.map(([name, access], index) => <p key={name} data-on={index === role}><span>{name}</span>{access.map((allowed, i) => <i key={i} data-allowed={allowed} />)}</p>)}
        </div>
        <dt>The right access for each role</dt>
        <dd>Choose who can sell, invoice, approve or only look.</dd>
      </div>
      <div>
        <div className="guard-scene guard-log" aria-hidden>
          <AnimatePresence mode="popLayout" initial={false}>
            {[0, 1, 2].map((back) => line + 2 - back).map((entry) => (
              <motion.p key={entry} layout={!still} initial={still ? false : { opacity: 0, y: -24 }} animate={{ opacity: 1, y: 0 }} exit={{ opacity: 0 }} transition={{ duration: 0.35 }}>{log[entry % log.length]}</motion.p>
            ))}
          </AnimatePresence>
        </div>
        <dt>A record of who did what</dt>
        <dd>Changes are kept in an audit log your admin can read.</dd>
      </div>
    </dl>
  );
}

export function Compliance() {
  return (
    <section className="comply" id="security">
      <div className="t-shell">
        <div className="comply-top">
          <h2>Built by Teamsource. Certified to handle your records.</h2>
          <p>Teamsource started with NRS e-invoicing and is accredited, certified and compliant. Choose a badge to see what it means for you.</p>
        </div>
        <img className="comply-maker" src="/images/companies/TEAMSOURCE%20LOGO.svg" alt="Teamsource" />
        <Certificates />
        <h3 className="comply-inside">And inside the product</h3>
        <Safeguards />
      </div>
    </section>
  );
}
