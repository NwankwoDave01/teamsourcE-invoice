import { useEffect, useRef, useState } from "react";
import { motion, useReducedMotion, useScroll, useTransform } from "motion/react";
import { ArrowRight, Menu, Plus, X } from "lucide-react";
import { Link } from "react-router-dom";
import { BrandLogo } from "@/components/shared/BrandLogo";
import { certifications } from "@/data/certifications";
import { companyLogos } from "@/data/companyLogos";
import { LOGO_PATHS } from "@/lib/brandLogo";
import { BrandImageSlot } from "./BrandImageSlot";

const links = [["Product", "#products"], ["Try it", "#try"], ["Modules", "#modules"], ["Security", "#security"], ["Insights", "/insights"], ["Questions", "#resources"]] as const;

export function HomeHeader() {
  const [open, setOpen] = useState(false);
  const [scrolled, setScrolled] = useState(false);
  const toggle = useRef<HTMLButtonElement>(null);
  useEffect(() => {
    const update = () => setScrolled(window.scrollY > 12);
    update();
    window.addEventListener("scroll", update, { passive: true });
    return () => window.removeEventListener("scroll", update);
  }, []);
  const account = <div className="t-account"><Link to="/auth/login">Sign in</Link><Link className="t-btn" to="/auth/signup">Get started</Link></div>;
  return (
    <header className="t-header" data-scrolled={scrolled || open} onKeyDown={(event) => { if (event.key === "Escape" && open) { setOpen(false); toggle.current?.focus(); } }}>
      <div className="t-shell">
        <Link to="/" aria-label="TS360 home"><BrandLogo className="t-logo" /></Link>
        <nav aria-label="Main navigation">{links.map(([name, href]) => <a key={href} href={href}>{name}</a>)}</nav>
        {account}
        <button ref={toggle} type="button" className="t-toggle" aria-label={open ? "Close menu" : "Open menu"} aria-expanded={open} aria-controls="mobile-nav" onClick={() => setOpen(!open)}>{open ? <X aria-hidden /> : <Menu aria-hidden />}</button>
      </div>
      {open && <nav id="mobile-nav" aria-label="Mobile navigation" onClick={() => setOpen(false)}>{links.map(([name, href]) => <a key={href} href={href}>{name}</a>)}{account}</nav>}
    </header>
  );
}

export function TrustedBy() {
  return (
    <section className="trusted" aria-label="Trusted by">
      <div className="t-shell"><p>Trusted by</p>{companyLogos.filter(({ name }) => name !== "Teamsource").map((company) => <BrandImageSlot key={company.name} src={company.image} alt={company.alt} className={company.name === "GIBADI" ? "is-padded" : ""} />)}</div>
    </section>
  );
}

const modules = [
  { id: "crm", name: "Sales and CRM", copy: "Leads, contacts, deals, activities and your own custom fields", live: true },
  { id: "invoicing", name: "E-invoicing", copy: "Create, check and sign invoices, and follow each one", live: true },
  { id: "ledger", name: "Accounting", copy: "Journals, chart of accounts and financial reports", live: true },
  { id: "customers", name: "Customers and products", copy: "One list, shared by sales and finance", live: true },
  { id: "inventory", name: "Inventory", copy: "Stock levels and movement", live: false },
  { id: "banking", name: "Banking", copy: "Accounts and transactions", live: false },
  { id: "human-resources", name: "Human Resources", copy: "People and workforce records", live: false },
];

export function Modules() {
  const list = (live: boolean) => modules.filter((item) => item.live === live).map((item) => <li key={item.id} id={item.id}><h3>{item.name}</h3><p>{item.copy}</p></li>);
  return (
    <section className="modules" id="modules">
      <div className="t-shell">
        <h2>Start with one part. The rest is already connected.</h2>
        <ul>{list(true)}</ul>
        <h2 className="modules-next">Coming next</h2>
        <ul data-next>{list(false)}</ul>
      </div>
    </section>
  );
}

const safeguards = [
  ["Two-step sign-in", "Everyone confirms it is really them with an authenticator app."],
  ["Right access for each role", "Choose who can sell, invoice, approve or only look."],
  ["A record of who did what", "Changes are kept in an audit log your admin can read."],
];

export function Security() {
  return (
    <section className="security" id="security">
      <div className="t-shell">
        <h2>Your records stay yours.</h2>
        <dl>{safeguards.map(([name, copy]) => <div key={name}><dt>{name}</dt><dd>{copy}</dd></div>)}</dl>
        <ul aria-label="Accreditations and certifications">
          {certifications.map((item) => <li key={item.name}>{item.image && item.alt && <BrandImageSlot src={item.image} alt={item.alt} />}<span><strong>{item.name}</strong>{item.detail}</span></li>)}
        </ul>
      </div>
    </section>
  );
}

const questions = [
  ["What is TS360?", "Business software for Nigerian companies. It brings sales, NRS e-invoicing and accounting into one workspace. It was called TS-Flow until recently."],
  ["I already use TS-Flow. Do I need to do anything?", "No. Your account, sign-in and records are the same. Only the name and logo have changed."],
  ["Does TS360 support NRS e-invoicing?", "Yes. TS360 checks each invoice, signs it and adds its reference number and QR code. The steps available depend on how your workspace is set up."],
  ["How do I get started?", "Choose Get started to create a workspace. If your company already uses TS360, ask its administrator for an invitation."],
  ["Who can see my company's records?", "Only people your company has invited, and only what their role allows."],
  ["Is there a public API?", "Yes. See the API documentation, linked at the bottom of this page."],
];

export function Questions() {
  return (
    <section className="questions" id="resources" aria-labelledby="questions-title">
      <div className="t-shell">
        <h2 id="questions-title">Questions</h2>
        <div>{questions.map(([question, answer]) => <details key={question}><summary>{question}<Plus aria-hidden /></summary><p>{answer}</p></details>)}</div>
      </div>
    </section>
  );
}

export function ClosingCall() {
  const still = useReducedMotion();
  const ref = useRef<HTMLElement>(null);
  const { scrollYProgress } = useScroll({ target: ref, offset: ["start end", "end end"] });
  const x = useTransform(scrollYProgress, [0, 1], ["18%", "0%"]);
  return (
    <section className="closing" ref={ref}>
      <div className="t-shell">
        <h2>Bring your business round.</h2>
        <Link className="t-btn" to="/auth/signup">Create your workspace <ArrowRight aria-hidden /></Link>
      </div>
      <motion.svg viewBox="452 14 452 150" aria-hidden style={still ? undefined : { x }}><path d={LOGO_PATHS.three + LOGO_PATHS.ribbon + LOGO_PATHS.zero} /></motion.svg>
    </section>
  );
}

const footer = [
  ["Product", [["Sales and CRM", "#sales"], ["E-invoicing", "#e-invoicing"], ["Accounting", "#accounting"], ["Security", "#security"]]],
  ["Resources", [["API documentation", "/api-docs"], ["Service Level Agreement", "/sla"], ["Privacy Policy", "/privacy-policy"], ["Insights", "/insights"]]],
  ["Account", [["Sign in", "/auth/login"], ["Get started", "/auth/signup"], ["Contact support", "mailto:support@teamsource.net"]]],
] as const;

export function HomeFooter() {
  return (
    <footer className="t-footer">
      <div className="t-shell">
        <div><BrandLogo className="t-logo" /><p>Business software by Teamsource.</p></div>
        {footer.map(([title, items]) => <nav key={title} aria-label={title}><h3>{title}</h3>{items.map(([name, href]) => <a key={href} href={href}>{name}</a>)}</nav>)}
        <small>© {new Date().getFullYear()} Teamsource. All rights reserved.</small>
      </div>
    </footer>
  );
}
