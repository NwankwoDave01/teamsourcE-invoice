import { useEffect, useRef, useState } from 'react';
import {
  ArrowRight,
  BarChart3,
  Check,
  Clock,
  Code2,
  Expand,
  FileText,
  Layers,
  Send,
  ShieldCheck,
  TrendingUp,
  UploadCloud,
  X,
  Zap,
} from 'lucide-react';
import { animate, motion, useInView, useReducedMotion } from 'motion/react';
import { Link } from 'react-router-dom';

const NRS_OFFICIAL_LOGO_URL = '/images/nrs-official-logo.png';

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

const managementPointIcons = [Zap, Layers, ShieldCheck];
const nrsPointIcons = [UploadCloud, Code2, Send, BarChart3, ShieldCheck];

const workflowChecklist = [
  'Create Invoice',
  'Validate',
  'Digital Sign',
  'Submit to NRS',
  'Confirmed',
];

const nrsWorkflowStages = [
  { id: 'upload', title: 'Upload / Integrate', detail: 'CSV, Excel, PDF or ERP (API)' },
  { id: 'validate', title: 'Process & Validate', detail: 'Check data, apply NRS rules' },
  { id: 'sign', title: 'Digitally Sign', detail: 'Secure and authenticate' },
  { id: 'transmit', title: 'Transmit to NRS', detail: 'Send to the NRS portal' },
  { id: 'confirm', title: 'Confirmation', detail: 'IRN, QR Code and transmission logs' },
] as const;

function AnimatedCounter({
  target,
  active,
  reducedMotion,
}: {
  target: number;
  active: boolean;
  reducedMotion: boolean;
}) {
  const [value, setValue] = useState(reducedMotion ? target : 0);

  useEffect(() => {
    if (reducedMotion) {
      setValue(target);
      return;
    }
    if (!active) return;

    const controls = animate(0, target, {
      duration: 1.35,
      ease: [0.22, 1, 0.36, 1],
      onUpdate: (latest) => setValue(Math.round(latest)),
    });

    return () => controls.stop();
  }, [active, reducedMotion, target]);

  return <>{value}</>;
}

function InvoiceWorkflowFloatingCard({
  isInView,
  reducedMotion,
}: {
  isInView: boolean;
  reducedMotion: boolean;
}) {
  const [activeStep, setActiveStep] = useState(workflowChecklist.length - 1);

  useEffect(() => {
    if (reducedMotion || !isInView) {
      setActiveStep(workflowChecklist.length - 1);
      return;
    }

    setActiveStep(0);
    const interval = window.setInterval(() => {
      setActiveStep((prev) => (prev + 1) % workflowChecklist.length);
    }, 1500);

    return () => window.clearInterval(interval);
  }, [isInView, reducedMotion]);

  return (
    <motion.aside
      className="invoice-float-workflow"
      aria-label="NRS invoice workflow status"
      initial={reducedMotion ? false : { opacity: 0, x: -18, y: 12 }}
      animate={isInView ? { opacity: 1, x: 0, y: 0 } : undefined}
      transition={{ duration: 0.6, delay: 0.18, ease: [0.22, 1, 0.36, 1] }}
    >
      <motion.div
        className="invoice-float-workflow-inner"
        animate={reducedMotion ? undefined : { y: [0, -5, 0] }}
        transition={reducedMotion ? undefined : { duration: 4.8, delay: 0.35, repeat: Infinity, ease: 'easeInOut' }}
      >
        <div className="invoice-float-workflow-title">NRS Workflow</div>
        <ol className="invoice-float-workflow-list">
          {workflowChecklist.map((step, index) => {
            const isFinal = index === workflowChecklist.length - 1;
            const isCompleted = index <= activeStep;
            const isCurrent = index === activeStep;
            return (
              <li
                className={
                  (isFinal ? 'is-final ' : '') +
                  (isCompleted ? 'is-completed ' : '') +
                  (isCurrent ? 'is-current' : '')
                }
                key={step}
              >
                <motion.span
                  className="invoice-float-check"
                  aria-hidden="true"
                  animate={
                    reducedMotion
                      ? undefined
                      : isCurrent
                        ? { scale: [1, 1.14, 1] }
                        : { scale: 1 }
                  }
                  transition={{ duration: 0.45 }}
                >
                  <Check size={11} strokeWidth={2.8} />
                </motion.span>
                <span>{step}</span>
              </li>
            );
          })}
        </ol>
      </motion.div>
    </motion.aside>
  );
}

function InvoiceMetricsFloatingCard({
  isInView,
  reducedMotion,
}: {
  isInView: boolean;
  reducedMotion: boolean;
}) {
  const breakdown = [
    { label: 'Confirmed', count: 312, tone: 'confirmed', icon: Check },
    { label: 'Pending', count: 64, tone: 'pending', icon: Clock },
    { label: 'Rejected', count: 61, tone: 'rejected', icon: X },
  ] as const;

  return (
    <motion.aside
      className="invoice-float-metrics"
      aria-label="Invoice status summary"
      initial={reducedMotion ? false : { opacity: 0, x: 18, y: -10 }}
      animate={isInView ? { opacity: 1, x: 0, y: 0 } : undefined}
      transition={{ duration: 0.6, delay: 0.25, ease: [0.22, 1, 0.36, 1] }}
    >
      <motion.div
        className="invoice-float-metrics-inner"
        animate={reducedMotion ? undefined : { y: [0, -6, 0] }}
        transition={reducedMotion ? undefined : { duration: 5.6, delay: 0.75, repeat: Infinity, ease: 'easeInOut' }}
      >
        <div className="invoice-metrics-total">
          <span className="invoice-metrics-total-icon" aria-hidden="true">
            <BarChart3 size={16} />
          </span>
          <div className="invoice-metrics-total-copy">
            <small>Total Invoices</small>
            <div className="invoice-metrics-total-row">
              <strong>
                <AnimatedCounter target={437} active={isInView} reducedMotion={reducedMotion} />
              </strong>
              <span className="invoice-metrics-trend">
                <TrendingUp size={10} /> +12%
              </span>
            </div>
          </div>
        </div>
        <div className="invoice-metrics-breakdown">
          {breakdown.map(({ label, count, tone, icon: Icon }) => (
            <div className={`invoice-metrics-row tone-${tone}`} key={label}>
              <span className="invoice-metrics-dot" aria-hidden="true">
                <Icon size={12} strokeWidth={2.5} />
              </span>
              <div className="invoice-metrics-row-copy">
                <small>{label}</small>
                <strong>
                  <AnimatedCounter target={count} active={isInView} reducedMotion={reducedMotion} />
                </strong>
              </div>
            </div>
          ))}
        </div>
      </motion.div>
    </motion.aside>
  );
}

function NrsIntegratedBadge({
  isInView,
  reducedMotion,
}: {
  isInView: boolean;
  reducedMotion: boolean;
}) {
  return (
    <motion.div
      className="invoice-nrs-badge"
      aria-label="Integrated with Nigeria's NRS E-Invoicing"
      initial={reducedMotion ? false : { opacity: 0, y: 18, scale: 0.94 }}
      animate={isInView ? { opacity: 1, y: 0, scale: 1 } : undefined}
      transition={{ duration: 0.6, delay: 0.34, ease: [0.22, 1, 0.36, 1] }}
    >
      <motion.div
        className="invoice-nrs-badge-inner"
        animate={reducedMotion ? undefined : { y: [0, -4, 0] }}
        transition={reducedMotion ? undefined : { duration: 4.5, delay: 0.2, repeat: Infinity, ease: 'easeInOut' }}
      >
        <motion.span
          className="invoice-nrs-badge-check"
          aria-hidden="true"
          animate={
            reducedMotion
              ? undefined
              : {
                  scale: [1, 1.1, 1],
                  boxShadow: [
                    '0 4px 10px rgba(22, 163, 74, 0.35)',
                    '0 0 0 6px rgba(22, 163, 74, 0.22)',
                    '0 4px 10px rgba(22, 163, 74, 0.35)',
                  ],
                }
          }
          transition={reducedMotion ? undefined : { duration: 2.6, repeat: Infinity, ease: 'easeInOut' }}
        >
          <Check size={13} strokeWidth={3} />
        </motion.span>
        <div className="invoice-nrs-badge-logo">
          <img src={NRS_OFFICIAL_LOGO_URL} alt="Nigeria Revenue Service (NRS) official logo" />
        </div>
        <div className="invoice-nrs-badge-copy">
          <small>Integrated with</small>
          <strong>Nigeria&apos;s NRS</strong>
          <span>(E-Invoicing)</span>
        </div>
      </motion.div>
    </motion.div>
  );
}

function InvoiceDocumentPreview({
  isInView,
  reducedMotion,
}: {
  isInView: boolean;
  reducedMotion: boolean;
}) {
  return (
    <motion.article
      className="invoice-hero-doc"
      aria-label="Sample TS-Flow NRS-confirmed invoice preview"
      initial={reducedMotion ? false : { opacity: 0, y: 26, scale: 0.95 }}
      animate={isInView ? { opacity: 1, y: 0, scale: 1 } : undefined}
      transition={{ duration: 0.72, delay: 0.1, ease: [0.22, 1, 0.36, 1] }}
    >
      <motion.div
        className="invoice-hero-doc-inner"
        animate={reducedMotion ? undefined : { y: [0, -7, 0] }}
        transition={reducedMotion ? undefined : { duration: 5.2, repeat: Infinity, ease: 'easeInOut' }}
      >
        <div className="invoice-hero-doc-head">
          <div className="invoice-hero-brand">
            <span className="invoice-hero-brand-mark">TS</span>
            <strong>TS-Flow</strong>
          </div>
          <div className="invoice-hero-doc-meta" aria-hidden="true">
            <span />
            <span className="short" />
          </div>
        </div>

        <div className="invoice-hero-title-row">
          <h3>Invoice</h3>
          <div className="invoice-hero-status-row">
            <span className="invoice-hero-number">INV-2026-00124</span>
            <motion.span
              className="invoice-hero-confirmed"
              animate={reducedMotion ? undefined : { scale: [1, 1.03, 1] }}
              transition={reducedMotion ? undefined : { duration: 2.8, repeat: Infinity, ease: 'easeInOut' }}
            >
              <Check size={10} strokeWidth={3} aria-hidden="true" />
              <span>NRS Confirmed</span>
            </motion.span>
          </div>
        </div>

        <div className="invoice-hero-table" aria-hidden="true">
          <div className="invoice-hero-table-head">
            <span className="col-desc" />
            <span className="col-qty" />
            <span className="col-amt" />
          </div>
          <div className="invoice-hero-table-row">
            <span className="col-desc" />
            <span className="col-qty" />
            <span className="col-amt" />
          </div>
          <div className="invoice-hero-table-row">
            <span className="col-desc wide" />
            <span className="col-qty" />
            <span className="col-amt" />
          </div>
          <div className="invoice-hero-table-row is-total">
            <span className="col-desc short" />
            <span className="col-qty" />
            <span className="col-amt strong" />
          </div>
        </div>

        <div className="invoice-hero-doc-foot">
          <div className="invoice-hero-signature" aria-hidden="true">
            <svg viewBox="0 0 120 38" fill="none" xmlns="http://www.w3.org/2000/svg">
              <path
                d="M8 29C15 16 25 8 29 14C33 20 20 30 27 29C35 28 43 17 48 21C52 24 47 28 54 27C62 25 70 19 80 21C90 23 99 24 112 22"
                stroke="#2563EB"
                strokeWidth="2.4"
                strokeLinecap="round"
                strokeLinejoin="round"
              />
            </svg>
            <span className="invoice-hero-sig-line" />
          </div>
          <div className="invoice-hero-qr" aria-label="Sample invoice verification QR code">
            <svg viewBox="0 0 36 36" fill="none" xmlns="http://www.w3.org/2000/svg" aria-hidden="true">
              <rect x="2" y="2" width="10" height="10" rx="1.5" stroke="#0F172A" strokeWidth="2.2" />
              <rect x="5" y="5" width="4" height="4" fill="#0F172A" />
              <rect x="24" y="2" width="10" height="10" rx="1.5" stroke="#0F172A" strokeWidth="2.2" />
              <rect x="27" y="5" width="4" height="4" fill="#0F172A" />
              <rect x="2" y="24" width="10" height="10" rx="1.5" stroke="#0F172A" strokeWidth="2.2" />
              <rect x="5" y="27" width="4" height="4" fill="#0F172A" />
              <rect x="15" y="3" width="3" height="3" fill="#0F172A" />
              <rect x="19" y="7" width="3" height="3" fill="#0F172A" />
              <rect x="15" y="14" width="6" height="6" rx="1" fill="#0F172A" />
              <rect x="3" y="15" width="4" height="3" fill="#0F172A" />
              <rect x="9" y="17" width="4" height="4" fill="#0F172A" />
              <rect x="24" y="15" width="4" height="4" fill="#0F172A" />
              <rect x="30" y="16" width="4" height="3" fill="#0F172A" />
              <rect x="15" y="24" width="4" height="4" fill="#0F172A" />
              <rect x="21" y="23" width="4" height="3" fill="#0F172A" />
              <rect x="27" y="24" width="7" height="4" fill="#0F172A" />
              <rect x="19" y="29" width="5" height="5" fill="#0F172A" />
              <rect x="28" y="30" width="6" height="4" fill="#0F172A" />
            </svg>
          </div>
        </div>
      </motion.div>
    </motion.article>
  );
}

function InvoiceManagementShowcase({ item }: { item: typeof features[number] }) {
  const [tab, setTab] = useState(0);
  const sectionRef = useRef<HTMLElement>(null);
  const isInView = useInView(sectionRef, { once: true, amount: 0.2 });
  const shouldReduceMotion = !!useReducedMotion();

  const activeScreen = item.screens[tab];
  if (!activeScreen) return null;

  const [asset, title] = activeScreen;

  return (
    <section className="showcase feature-management" id="management" ref={sectionRef}>
      <div className="shell feature-grid">
        <motion.div
          className="feature-copy"
          initial={shouldReduceMotion ? false : { opacity: 0, y: 20 }}
          animate={isInView ? { opacity: 1, y: 0 } : undefined}
          transition={{ duration: 0.6, ease: [0.22, 1, 0.36, 1] }}
        >
          <p className="eyebrow management-pill">
            <FileText size={13} aria-hidden="true" />
            <span>{item.label}</span>
          </p>
          <h2>{item.heading}</h2>
          <p>{item.copy}</p>
          <ul className="feature-icon-list">
            {item.points.map((point, index) => {
              const Icon = managementPointIcons[index] ?? Check;
              return (
                <li key={point}>
                  <span className="feature-point-icon" aria-hidden="true">
                    <Icon size={16} />
                  </span>
                  <span>{point}</span>
                </li>
              );
            })}
          </ul>
          <Link className="text-link" to={item.href}>{item.link}<ArrowRight size={16} /></Link>
        </motion.div>
        <motion.div
          className="feature-stage invoice-management-stage"
          initial={shouldReduceMotion ? false : { opacity: 0, y: 24 }}
          animate={isInView ? { opacity: 1, y: 0 } : undefined}
          transition={{ duration: 0.65, delay: 0.08, ease: [0.22, 1, 0.36, 1] }}
        >
          <div className="screen-tabs" aria-label="Invoice preview screens">
            {item.screens.map(([key, label], index) => (
              <button key={key} aria-pressed={index === tab} onClick={() => setTab(index)}>{label}</button>
            ))}
          </div>
          <div className="invoice-stage-canvas">
            <div className="invoice-board-orbit" aria-hidden="true" />
            <motion.div
              className="invoice-laptop"
              animate={shouldReduceMotion ? undefined : { y: [0, -6, 0] }}
              transition={shouldReduceMotion ? undefined : { duration: 6.2, repeat: Infinity, ease: 'easeInOut' }}
            >
              <div className="invoice-laptop-perspective">
                <div className="invoice-device-frame">
                  <span className="invoice-laptop-camera" aria-hidden="true" />
                  <ProductFigure asset={asset} title={title} />
                </div>
                <div className="invoice-laptop-deck" aria-hidden="true">
                  <div className="invoice-laptop-keys">
                    <span /><span /><span /><span />
                  </div>
                  <div className="invoice-laptop-trackpad" />
                </div>
                <div className="invoice-device-base" aria-hidden="true"><span /></div>
              </div>
            </motion.div>
            <div className="invoice-foreground-layer">
              <InvoiceDocumentPreview isInView={isInView} reducedMotion={shouldReduceMotion} />
              <InvoiceWorkflowFloatingCard isInView={isInView} reducedMotion={shouldReduceMotion} />
              <InvoiceMetricsFloatingCard isInView={isInView} reducedMotion={shouldReduceMotion} />
              <NrsIntegratedBadge isInView={isInView} reducedMotion={shouldReduceMotion} />
            </div>
          </div>
          <div className="visual-caption">{title} · Demo workspace</div>
        </motion.div>
      </div>
    </section>
  );
}

const NRS_STAGE_DURATIONS_MS = [2400, 2400, 2400, 2600, 2800, 1800] as const;

function NrsStageGraphic({
  id,
  stageIndex,
  activeStage,
  reducedMotion,
}: {
  id: typeof nrsWorkflowStages[number]['id'];
  stageIndex: number;
  activeStage: number;
  reducedMotion: boolean;
}) {
  const isActive = activeStage === stageIndex;
  const isDone = reducedMotion || activeStage > stageIndex;

  if (id === 'upload') {
    return (
      <div className="nrs-stage-visual-wrap">
        <div className="nrs-stage-graphic nrs-graphic-files" aria-hidden="true">
          <motion.span
            className="nrs-file-chip nrs-file-xls"
            initial={false}
            animate={
              reducedMotion
                ? { opacity: 1, y: 0, scale: 1 }
                : isActive
                  ? { opacity: 1, y: [0, -4, 0], scale: 1 }
                  : { opacity: 1, y: 0, scale: 0.96 }
            }
            transition={
              isActive && !reducedMotion
                ? { duration: 1.8, repeat: Infinity, ease: 'easeInOut' }
                : { duration: 0.35 }
            }
          >
            XLS
          </motion.span>
          <motion.span
            className="nrs-file-chip nrs-file-csv"
            initial={false}
            animate={
              reducedMotion
                ? { opacity: 1, y: 0, scale: 1 }
                : isActive
                  ? { opacity: 1, y: [-1, -5, -1], scale: 1 }
                  : { opacity: 1, y: 0, scale: 0.96 }
            }
            transition={
              isActive && !reducedMotion
                ? { duration: 2.0, delay: 0.25, repeat: Infinity, ease: 'easeInOut' }
                : { duration: 0.35 }
            }
          >
            CSV
          </motion.span>
          <motion.span
            className="nrs-file-chip nrs-file-pdf"
            initial={false}
            animate={
              reducedMotion
                ? { opacity: 1, y: 0, scale: 1 }
                : isActive
                  ? { opacity: 1, y: [0, -3, 0], scale: 1 }
                  : { opacity: 1, y: 0, scale: 0.96 }
            }
            transition={
              isActive && !reducedMotion
                ? { duration: 1.7, delay: 0.45, repeat: Infinity, ease: 'easeInOut' }
                : { duration: 0.35 }
            }
          >
            PDF
          </motion.span>
        </div>
        <div className="nrs-stage-progress" aria-hidden="true">
          <motion.span
            className="nrs-stage-progress-bar"
            initial={false}
            animate={{ scaleX: isDone ? 1 : isActive ? 1 : 0.15 }}
            transition={{ duration: isActive ? 1.9 : 0.3, ease: 'easeOut' }}
          />
        </div>
      </div>
    );
  }

  if (id === 'validate') {
    const showChecks = reducedMotion || isDone || isActive;
    return (
      <div className="nrs-stage-visual-wrap">
        <div className="nrs-stage-graphic nrs-graphic-laptop" aria-hidden="true">
          <div className="nrs-mini-screen">
            <span>TS</span>
            {isActive && !reducedMotion && (
              <motion.span
                className="nrs-scan-line"
                initial={{ y: -12, opacity: 0.9 }}
                animate={{ y: 12, opacity: [0.3, 1, 0.3] }}
                transition={{ duration: 1.2, repeat: Infinity, ease: 'easeInOut' }}
              />
            )}
          </div>
          <div className="nrs-mini-base" />
        </div>
        <div className="nrs-validate-checks" aria-hidden="true">
          {[0, 1].map((idx) => (
            <motion.span
              key={idx}
              className="nrs-validate-pill"
              initial={false}
              animate={{
                scale: showChecks ? 1 : 0.75,
                opacity: showChecks ? 1 : 0.35,
              }}
              transition={{ duration: 0.3, delay: isActive ? 0.55 + idx * 0.45 : 0 }}
            >
              <Check size={9} strokeWidth={3} />
            </motion.span>
          ))}
        </div>
      </div>
    );
  }

  if (id === 'sign') {
    const drawSignature = reducedMotion || isDone || isActive;
    return (
      <div className="nrs-stage-visual-wrap">
        <div className="nrs-stage-graphic nrs-graphic-sign" aria-hidden="true">
          <div className="nrs-mini-doc">
            <span className="nrs-doc-line" />
            <span className="nrs-doc-line short" />
            <svg className="nrs-doc-sig-svg" viewBox="0 0 36 14" fill="none">
              <motion.path
                d="M2 10C6 3 10 2 12 7C14 11 19 4 22 7C25 10 29 5 34 6"
                stroke="#2563EB"
                strokeWidth="2"
                strokeLinecap="round"
                strokeLinejoin="round"
                initial={false}
                animate={{ pathLength: drawSignature ? 1 : 0 }}
                transition={{ duration: isActive && !reducedMotion ? 1.2 : 0.25, ease: 'easeInOut' }}
              />
            </svg>
          </div>
          <motion.span
            className="nrs-sign-shield"
            initial={false}
            animate={
              reducedMotion
                ? { scale: 1 }
                : isActive
                  ? { scale: [0.85, 1.15, 1] }
                  : isDone
                    ? { scale: 1 }
                    : { scale: 0.9 }
            }
            transition={{ duration: 0.5, delay: isActive ? 0.9 : 0 }}
          >
            <ShieldCheck size={14} strokeWidth={2.3} />
          </motion.span>
        </div>
      </div>
    );
  }

  if (id === 'transmit') {
    return (
      <div className="nrs-stage-visual-wrap">
        <div className="nrs-stage-graphic nrs-graphic-cloud" aria-hidden="true">
          <motion.div
            animate={
              isActive && !reducedMotion
                ? { y: [0, -3.5, 0] }
                : { y: 0 }
            }
            transition={
              isActive && !reducedMotion
                ? { duration: 1.3, repeat: Infinity, ease: 'easeInOut' }
                : { duration: 0.3 }
            }
          >
            <UploadCloud size={26} strokeWidth={2} />
          </motion.div>
          <div className="nrs-cloud-nodes">
            {[0, 1, 2].map((node) => (
              <motion.span
                key={node}
                animate={
                  isActive && !reducedMotion
                    ? { opacity: [0.35, 1, 0.35], scale: [0.9, 1.25, 0.9] }
                    : { opacity: isDone ? 1 : 0.45, scale: 1 }
                }
                transition={
                  isActive && !reducedMotion
                    ? { duration: 0.9, delay: node * 0.2, repeat: Infinity }
                    : { duration: 0.25 }
                }
              />
            ))}
          </div>
        </div>
        <div className="nrs-stage-progress" aria-hidden="true">
          <motion.span
            className="nrs-stage-progress-bar"
            initial={false}
            animate={{ scaleX: isDone ? 1 : isActive ? 1 : 0.15 }}
            transition={{ duration: isActive ? 2.1 : 0.3, ease: 'easeInOut' }}
          />
        </div>
      </div>
    );
  }

  const isConfirmed = reducedMotion || activeStage >= 4;
  return (
    <div className="nrs-stage-visual-wrap">
      <div className="nrs-stage-graphic nrs-graphic-confirm" aria-hidden="true">
        <motion.span
          className="nrs-confirm-circle"
          initial={false}
          animate={
            reducedMotion
              ? { scale: 1 }
              : isActive
                ? { scale: [0.78, 1.14, 1] }
                : isConfirmed
                  ? { scale: 1 }
                  : { scale: 0.9 }
          }
          transition={{ duration: 0.55, ease: [0.22, 1, 0.36, 1] }}
        >
          <Check size={22} strokeWidth={3} />
        </motion.span>
      </div>
      <motion.div
        className="nrs-confirm-receipt"
        aria-hidden="true"
        initial={false}
        animate={{ opacity: isConfirmed ? 1 : 0.45, y: isConfirmed ? 0 : 3 }}
        transition={{ duration: 0.4 }}
      >
        <span className="nrs-irn-tag">IRN</span>
        <svg className="nrs-mini-qr" viewBox="0 0 16 16" fill="none">
          <rect x="1" y="1" width="5" height="5" stroke="#15803d" strokeWidth="1.4" />
          <rect x="10" y="1" width="5" height="5" stroke="#15803d" strokeWidth="1.4" />
          <rect x="1" y="10" width="5" height="5" stroke="#15803d" strokeWidth="1.4" />
          <rect x="8" y="8" width="3" height="3" fill="#15803d" />
          <rect x="12" y="11" width="3" height="3" fill="#15803d" />
        </svg>
      </motion.div>
    </div>
  );
}

function NrsWorkflowVisual({
  isInView,
  reducedMotion,
}: {
  isInView: boolean;
  reducedMotion: boolean;
}) {
  const [activeStage, setActiveStage] = useState(reducedMotion ? 5 : 0);

  useEffect(() => {
    if (reducedMotion) {
      setActiveStage(5);
      return;
    }
    if (!isInView) return;

    const duration = NRS_STAGE_DURATIONS_MS[activeStage] ?? 2400;
    const timer = window.setTimeout(() => {
      setActiveStage((prev) => (prev + 1) % NRS_STAGE_DURATIONS_MS.length);
    }, duration);

    return () => window.clearTimeout(timer);
  }, [activeStage, isInView, reducedMotion]);

  const isCompletedCycle = reducedMotion || activeStage >= 4;

  return (
    <div className="nrs-workflow-visual" role="group" aria-label="Five-stage NRS e-Invoicing workflow illustration">
      <div className="nrs-workflow-banner-wrap">
        <span className="nrs-workflow-banner-arc" aria-hidden="true" />
        <div className="nrs-workflow-banner">TS-Flow e-Invoicing Workflow</div>
      </div>

      <ol className="nrs-workflow-steps">
        {nrsWorkflowStages.map((stage, index) => {
          const isFinal = index === nrsWorkflowStages.length - 1;
          const isActive = !reducedMotion && activeStage === index;
          const isDone = reducedMotion || activeStage > index;
          const isFlowingOut = !reducedMotion && (activeStage === index || activeStage === index + 1);

          return (
            <motion.li
              className={
                'nrs-workflow-step' +
                (isFinal ? ' nrs-step-final' : '') +
                (isActive ? ' is-active' : '') +
                (isDone ? ' is-done' : '')
              }
              key={stage.id}
              animate={
                reducedMotion
                  ? undefined
                  : isActive
                    ? { y: -4 }
                    : { y: 0 }
              }
              transition={{ duration: 0.35, ease: [0.22, 1, 0.36, 1] }}
            >
              <NrsStageGraphic
                id={stage.id}
                stageIndex={index}
                activeStage={activeStage}
                reducedMotion={reducedMotion}
              />
              <div className="nrs-step-copy">
                <strong>{stage.title}</strong>
                <small>{stage.detail}</small>
              </div>
              {!isFinal && (
                <span
                  className={'nrs-step-connector' + (isFlowingOut ? ' is-flowing' : '')}
                  aria-hidden="true"
                >
                  <span className="nrs-connector-track">
                    {isFlowingOut && !reducedMotion && (
                      <motion.span
                        className="nrs-connector-packet"
                        initial={{ x: -8, opacity: 0 }}
                        animate={{ x: 10, opacity: [0, 1, 0] }}
                        transition={{ duration: 1.05, repeat: Infinity, ease: 'easeInOut' }}
                      />
                    )}
                  </span>
                  <ArrowRight size={13} strokeWidth={2.5} />
                </span>
              )}
            </motion.li>
          );
        })}
      </ol>

      <div className="nrs-workflow-bottom">
        <div className={'nrs-bottom-bracket nrs-bracket-left' + (activeStage >= 0 ? ' is-lit' : '')} aria-hidden="true"><span /></div>
        <motion.div
          className="nrs-workflow-footer"
          animate={
            reducedMotion
              ? undefined
              : isCompletedCycle
                ? { y: -2 }
                : { y: 0 }
          }
          transition={{ duration: 0.45, ease: 'easeOut' }}
        >
          <img src={NRS_OFFICIAL_LOGO_URL} alt="Nigeria Revenue Service (NRS) official logo" />
          <div className="nrs-workflow-footer-copy">
            <strong>NRS</strong>
            <small>E-Invoicing</small>
          </div>
          <motion.span
            className="nrs-compliant-pill"
            animate={
              reducedMotion
                ? undefined
                : isCompletedCycle
                  ? { scale: [1, 1.05, 1] }
                  : { scale: 1 }
            }
            transition={{ duration: 0.8 }}
          >
            <Check size={12} strokeWidth={3} aria-hidden="true" />
            <span>Compliant</span>
          </motion.span>
        </motion.div>
        <div className={'nrs-bottom-bracket nrs-bracket-right' + (isCompletedCycle ? ' is-lit' : '')} aria-hidden="true"><span /></div>
      </div>
    </div>
  );
}

function NrsWorkflowShowcase({ item }: { item: typeof features[number] }) {
  const headingParts = item.heading.split('NRS');
  const sectionRef = useRef<HTMLElement>(null);
  const isInView = useInView(sectionRef, { once: true, amount: 0.2 });
  const shouldReduceMotion = !!useReducedMotion();

  return (
    <section className="showcase feature-nrs" id="nrs" ref={sectionRef}>
      <div className="shell feature-grid">
        <motion.div
          className="feature-copy"
          initial={shouldReduceMotion ? false : { opacity: 0, y: 20 }}
          animate={isInView ? { opacity: 1, y: 0 } : undefined}
          transition={{ duration: 0.6, ease: [0.22, 1, 0.36, 1] }}
        >
          <p className="eyebrow nrs-pill">
            <Layers size={13} aria-hidden="true" />
            <span>{item.label}</span>
          </p>
          <h2>
            {headingParts.length === 2 ? (
              <>
                {headingParts[0]}
                <span className="nrs-heading-accent">NRS</span>
                {headingParts[1]}
              </>
            ) : (
              item.heading
            )}
          </h2>
          <p>{item.copy}</p>
          <ul className="feature-icon-list">
            {item.points.map((point, index) => {
              const Icon = nrsPointIcons[index] ?? Check;
              return (
                <li key={point}>
                  <span className="feature-point-icon" aria-hidden="true">
                    <Icon size={16} />
                  </span>
                  <span>{point}</span>
                </li>
              );
            })}
          </ul>
          <div className="nrs-workflow-ctas">
            <Link className="home-btn" to={item.href}>{item.link}<ArrowRight size={16} /></Link>
            <Link className="home-btn secondary" to="/api-docs">Learn More <ArrowRight size={16} /></Link>
          </div>
        </motion.div>
        <motion.div
          className="feature-stage"
          initial={shouldReduceMotion ? false : { opacity: 0, y: 24 }}
          animate={isInView ? { opacity: 1, y: 0 } : undefined}
          transition={{ duration: 0.65, delay: 0.1, ease: [0.22, 1, 0.36, 1] }}
        >
          <NrsWorkflowVisual isInView={isInView} reducedMotion={shouldReduceMotion} />
        </motion.div>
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