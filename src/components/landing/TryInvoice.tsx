import { useEffect, useState } from "react";
import { AnimatePresence, motion, useReducedMotion } from "motion/react";
import { Check, Minus, Plus, RotateCcw } from "lucide-react";
import { Link } from "react-router-dom";
import { QR_PATH, QR_SIZE } from "./sampleQr";

const VAT = 0.075;
const customers = ["Northern Grains Co.", "Zenith Foods", "Bluewave Telecoms"];
const items = [{ name: "Office chair", price: 85000 }, { name: "Standing desk", price: 240000 }, { name: "Laser printer", price: 310000 }];
const checks = ["Customer details", "Items and totals", "VAT at 7.5%"];
const naira = (value: number) => "₦" + value.toLocaleString("en-NG", { maximumFractionDigits: 2 });

/** A sample invoice visitors can fill in and sign. Nothing leaves the page. */
export function TryInvoice() {
  const still = !!useReducedMotion();
  const [customer, setCustomer] = useState(customers[0]);
  const [quantities, setQuantities] = useState([4, 1, 0]);
  // 0 = editing, 1 to 3 = checks passing, 4 = signed and posted
  const [stage, setStage] = useState(0);
  const net = items.reduce((sum, item, index) => sum + item.price * quantities[index], 0);
  const vat = net * VAT;
  const signed = stage === 4;

  useEffect(() => {
    if (stage === 0 || stage === 4) return;
    const timer = window.setTimeout(() => setStage((now) => now + 1), 480);
    return () => window.clearTimeout(timer);
  }, [stage]);

  const change = (index: number, by: number) => setQuantities((now) => now.map((quantity, i) => (i === index ? Math.min(99, Math.max(0, quantity + by)) : quantity)));

  return (
    <section className="try" id="try">
      <div className="t-shell try-grid">
        <div className="try-copy">
          <h2>Go on, raise an invoice.</h2>
          <p>Change the items, then sign it. This is a demo, so nothing is saved or sent to NRS.</p>
          <ol className="try-checks" aria-label="Invoice checks">
            {checks.map((name, index) => <li key={name} data-done={stage > index}><span aria-hidden>{stage > index && <Check strokeWidth={3.5} />}</span>{name}</li>)}
          </ol>
          <div role="status">
            <AnimatePresence>
              {signed && (
                <motion.div className="try-books" initial={still ? false : { opacity: 0, y: 24 }} animate={{ opacity: 1, y: 0 }} transition={{ delay: still ? 0 : 0.7, duration: 0.45, ease: [0.22, 1, 0.36, 1] }}>
                  <h3>And in your books</h3>
                  <table>
                    <thead><tr><th scope="col">Account</th><th scope="col">Debit</th><th scope="col">Credit</th></tr></thead>
                    <tbody>
                      <tr><td>Accounts receivable</td><td>{naira(net + vat)}</td><td /></tr>
                      <tr><td>Sales revenue</td><td /><td>{naira(net)}</td></tr>
                      <tr><td>Output VAT</td><td /><td>{naira(vat)}</td></tr>
                    </tbody>
                  </table>
                  <Link className="t-btn" to="/auth/signup">Do this with a real customer</Link>
                </motion.div>
              )}
            </AnimatePresence>
          </div>
        </div>

        <div className="paper">
          <header><strong>Invoice</strong><span>INV-DEMO-001</span></header>
          <label>Bill to<select value={customer} disabled={stage > 0} onChange={(event) => setCustomer(event.target.value)}>{customers.map((name) => <option key={name}>{name}</option>)}</select></label>
          <ul>
            {items.map((item, index) => (
              <li key={item.name} data-empty={quantities[index] === 0}>
                <span>{item.name}<small>{naira(item.price)} each</small></span>
                <span className="paper-qty">
                  <button type="button" aria-label={`Remove one ${item.name}`} disabled={stage > 0 || quantities[index] === 0} onClick={() => change(index, -1)}><Minus aria-hidden /></button>
                  <b aria-label={`${quantities[index]} of ${item.name}`}>{quantities[index]}</b>
                  <button type="button" aria-label={`Add one ${item.name}`} disabled={stage > 0} onClick={() => change(index, 1)}><Plus aria-hidden /></button>
                </span>
                <span>{naira(item.price * quantities[index])}</span>
              </li>
            ))}
          </ul>
          <dl>
            <div><dt>Subtotal</dt><dd>{naira(net)}</dd></div>
            <div><dt>VAT 7.5%</dt><dd>{naira(vat)}</dd></div>
            <div className="paper-total"><dt>Total</dt><dd><motion.span key={net} initial={still ? false : { y: -10, opacity: 0.2 }} animate={{ y: 0, opacity: 1 }}>{naira(net + vat)}</motion.span></dd></div>
          </dl>
          <footer>
            {signed ? (
              <>
                <motion.svg className="paper-qr" viewBox={`0 0 ${QR_SIZE} ${QR_SIZE}`} shapeRendering="crispEdges" aria-hidden initial={still ? false : { clipPath: "inset(0 0 100% 0)" }} animate={{ clipPath: "inset(0 0 0% 0)" }} transition={{ duration: 0.7 }}><path d={QR_PATH} fill="currentColor" /></motion.svg>
                <motion.span className="paper-stamp" initial={still ? { rotate: -7 } : { scale: 2.2, opacity: 0, rotate: 8 }} animate={{ scale: 1, opacity: 1, rotate: -7 }} transition={{ type: "spring", stiffness: 420, damping: 20, delay: still ? 0 : 0.35 }}>Signed</motion.span>
                <button type="button" className="paper-again" onClick={() => setStage(0)}><RotateCcw aria-hidden />Start again</button>
              </>
            ) : (
              <button type="button" className="t-btn" disabled={net === 0 || stage > 0} onClick={() => setStage(still ? 4 : 1)}>{stage ? "Checking…" : "Sign invoice"}</button>
            )}
          </footer>
        </div>
      </div>
    </section>
  );
}
