import { useRef, useState } from 'react';
import {
  ArrowRight,
  Check,
  ClipboardCheck,
  Cpu,
  Expand,
  FileText,
  Fingerprint,
  Send,
  Upload,
  Webhook,
  X,
} from 'lucide-react';
import { Link } from 'react-router-dom';
import nrsOfficialLogo from '@/assets/nrs-official-logo.png.asset.json';

export function ProductFigure({ asset, title, hero = false }: { asset: string; title: string; hero?: boolean }) {
  const dialog = useRef<HTMLDialogElement>(null);

  return (
    <figure className="product-figure">
      <button
        className="screen-open"
        aria-label={'Enlarge ' + title + ' demonstration preview'}
        onClick={() => dialog.current?.showModal()}
      >
        <img
          src={'/images/home/' + asset + '.webp'}
          width="1974"
          height="1389"
          loading={hero ? 'eager' : 'lazy'}
          alt={title + ' in the TS-Flow demo workspace'}
        />
        <span className="enlarge"><Expand size={14} /></span>
      </button>
      <dialog
        ref={dialog}
        onClick={(event) => {
          if (event.target === dialog.current) dialog.current?.close();
        }}
        aria-label={title + ' demonstration preview'}
      >
        <div>
          <strong>{title} · Demonstration</strong>
          <button aria-label="Close enlarged preview" onClick={() => dialog.current?.close()}>
            <X />
          </button>
        </div>
        <img loading="lazy" src={'/images/home/' + asset + '.webp'} alt={title + ' with synthetic example data'} />
      </dialog>
    </figure>
  );
}

const features = [
  {
    id: 'management',
    label: 'Invoice management',
    heading: 'Every invoice, in one place.',
    copy: 'Build an invoice from customer details and line items, then keep its record close at hand as work progresses.',
    points: [
      'Create itemised invoices for your customers',
      'Find and organise invoices by status',
      'Open a record to review amounts and due dates',
    ],
    link: 'Create your workspace',
    href: '/auth/signup',
    screens: [
      ['invoice-management', 'Invoice records'],
      ['invoice-details', 'Invoice details'],
    ],
  },
  {
    id: 'nrs',
    label: 'NRS-Compliant. Hassle-Free',
    heading: 'Transmit Your Invoices to NRS With Ease',
    copy: 'Stay ahead of Nigeria’s regulatory requirements with TS-Flow. Our platform helps businesses seamlessly transmit e-Invoices to the NRS portal — whether you use an ERP system or prefer manual uploads. No complex integrations, no stress.',
    points: [
      'Effortless Invoice Upload (CSV, Excel, PDF)',
      'Instant ERP Integration via Webhook',
      'Automated Transmission to NRS Portal',
      'Real-Time Transmission Status & Logs',
      'Fully Compliant with NRS Guidelines',
    ],
    link: 'Get Started With e-Invoicing',
    href: '/auth/signup',
    screens: [['nrs-workflow', 'NRS transmission workflow']],
  },
  {
    id: 'security',
    label: 'Security & compliance',
    heading: 'The right access. A clear record.',
    copy: 'Keep company records in their own workspace. Authenticated sessions and assigned roles help teams control who can prepare, review and manage invoice work.',
    points: [
      'Manage membership and role-based permissions',
      'Review activity through audit records',
      'Use validation checks within configured workflows',
    ],
    link: 'Read our privacy policy',
    href: '/privacy-policy',
    screens: [
      ['access-controls', 'Team access'],
      ['reporting-audit', 'Audit logs'],
    ],
  },
];

const workflowSteps = [
  { label: 'Create invoice', detail: 'Customer and line items', icon: FileText },
  { label: 'Validate', detail: 'Review required details', icon: ClipboardCheck },
  { label: 'Digital sign', detail: 'Prepare the signed record', icon: Fingerprint },
  { label: 'Submit to NRS', detail: 'Follow the configured process', icon: Send },
  { label: 'Confirmed', detail: 'Review the recorded status', icon: Check },
];

function InvoiceMobileSummary() {
  const rows = [
    { label: 'Signed invoices', status: 'Signed', icon: Check },
    { label: 'Active invoices', status: 'Processing', icon: Cpu },
    { label: 'Invoice drafts', status: 'Draft', icon: FileText },
  ];

  return (
    <aside className="invoice-mobile-preview" aria-label="Compact invoice status overview">
      <div className="invoice-mobile-header">
        <span className="invoice-mobile-brand"><span>TS</span> TS-Flow</span>
        <span className="invoice-mobile-menu" aria-hidden="true">•••</span>
      </div>
      <h3>Invoices</h3>
      <div className="invoice-mobile-rows">
        {rows.map(({ label, status, icon: Icon }) => (
          <div className="invoice-mobile-row" key={label}>
            <span className="invoice-mobile-row-icon"><Icon size={15} /></span>
            <span className="invoice-mobile-row-copy"><small>{label}</small><strong>{status}</strong></span>
          </div>
        ))}
      </div>
    </aside>
  );
}

function InvoiceManagementShowcase({ item }: { item: typeof features[number] }) {
  const [tab, setTab] = useState(0);
  const activeScreen = item.screens[tab];
  if (!activeScreen) return null;

  const [asset, title] = activeScreen;

  return (
    <section className="showcase feature-management" id="management">
      <div className="shell feature-grid">
        <div className="feature-copy">
          <p className="eyebrow">{item.label}</p>
          <h2>{item.heading}</h2>
          <p>{item.copy}</p>
          <ul>{item.points.map((point) => <li key={point}><Check size={15} />{point}</li>)}</ul>
          <Link className="text-link" to={item.href}>{item.link}<ArrowRight size={16} /></Link>
        </div>
        <div className="feature-stage invoice-management-stage">
          <div className="screen-tabs" aria-label="Invoice preview screens">
            {item.screens.map(([key, label], index) => (
              <button key={key} aria-pressed={index === tab} onClick={() => setTab(index)}>{label}</button>
            ))}
          </div>
          <div className="invoice-management-board">
            <div className="invoice-device-frame">
              <ProductFigure asset={asset} title={title} />
            </div>
            <div className="invoice-device-base" aria-hidden="true"><span /></div>
            <InvoiceMobileSummary />
            <div className="invoice-workflow-chip">
              <span><Check size={16} /></span>
              <span><strong>Clear invoice workflow</strong><small>Create · Validate · Track</small></span>
            </div>
          </div>
          <div className="visual-caption">{title} · Demo workspace</div>
        </div>
      </div>
    </section>
  );
}

function NrsWorkflowVisual() {
  return (
    <div className="nrs-workflow-visual" role="group" aria-label="Five-stage invoice workflow">
      <div className="nrs-workflow-heading">
        <div><span>THE INVOICE ROUTE</span><strong>From invoice to recorded status</strong></div>
        <span className="nrs-workflow-count">05 STAGES</span>
      </div>
      <ol className="nrs-workflow-steps">
        {workflowSteps.map(({ label, detail, icon: Icon }, index) => (
          <li className={'nrs-workflow-step' + (index === workflowSteps.length - 1 ? ' nrs-step-final' : '')} key={label}>
            <span className="nrs-step-icon"><Icon size={19} strokeWidth={1.8} /></span>
            <span className="nrs-step-number">0{index + 1}</span>
            <span className="nrs-step-copy"><strong>{label}</strong><small>{detail}</small></span>
          </li>
        ))}
      </ol>
      <div className="nrs-workflow-footer">
        <img src={nrsOfficialLogo.url} alt="Nigeria Revenue Service (NRS) official logo" />
        <span className="nrs-workflow-footer-copy"><strong>NRS e-Invoicing</strong><small>Invoice status and records</small></span>
        <span className="nrs-workflow-footer-label">TS-Flow</span>
      </div>
    </div>
  );
}

function NrsWorkflowShowcase({ item }: { item: typeof features[number] }) {
  return (
    <section className="showcase feature-nrs" id="nrs">
      <div className="shell feature-grid">
        <div className="feature-copy">
          <p className="eyebrow">{item.label}</p>
          <h2>{item.heading}</h2>
          <p>{item.copy}</p>
          <ul>{item.points.map((point) => <li key={point}><Check size={15} />{point}</li>)}</ul>
          <div className="nrs-workflow-ctas">
            <Link className="home-btn" to={item.href}>{item.link}<ArrowRight size={16} /></Link>
            <Link className="text-link" to="/api-docs">Learn More <ArrowRight size={16} /></Link>
          </div>
        </div>
        <div className="feature-stage"><NrsWorkflowVisual /></div>
      </div>
    </section>
  );
}

function Showcase({ item }: { item: typeof features[number] }) {
  const [tab, setTab] = useState(0);
  const activeScreen = item.screens[tab];
  if (!activeScreen) return null;

  const [asset, title] = activeScreen;

  return (
    <section className={'showcase feature-' + item.id} id={item.id}>
      <div className="shell feature-grid">
        <div className="feature-copy">
          <p className="eyebrow">{item.label}</p>
          <h2>{item.heading}</h2>
          <p>{item.copy}</p>
          <ul>{item.points.map((point) => <li key={point}><Check size={15} />{point}</li>)}</ul>
          {item.href.startsWith('#')
            ? <a className="text-link" href={item.href}>{item.link}<ArrowRight size={16} /></a>
            : <Link className="text-link" to={item.href}>{item.link}<ArrowRight size={16} /></Link>}
        </div>
        <div className="feature-stage" id={item.id === 'security' ? 'reporting' : undefined}>
          <div className="screen-tabs">
            {item.screens.map(([key, label], index) => (
              <button key={key} aria-pressed={index === tab} onClick={() => setTab(index)}>{label}</button>
            ))}
          </div>
          <ProductFigure asset={asset} title={title} />
          <div className="visual-caption">{title} · Demo workspace</div>
          {item.id === 'security' && <p className="audit-note">Reporting &amp; audit: use reports for revenue and status summaries, and audit logs to review workspace activity.</p>}
        </div>
      </div>
    </section>
  );
}

export function ProductShowcases() {
  return (
    <>
      {features.map((item) => item.id === 'management'
        ? <InvoiceManagementShowcase key={item.id} item={item} />
        : item.id === 'nrs'
          ? <NrsWorkflowShowcase key={item.id} item={item} />
          : <Showcase key={item.id} item={item} />)}
    </>
  );
}