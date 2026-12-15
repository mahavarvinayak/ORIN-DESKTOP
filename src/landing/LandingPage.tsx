import { useId, useState } from "react";
import {
  ArrowUpRight,
  Bot,
  Check,
  ChevronDown,
  Columns3,
  Cpu,
  Download,
  Layers,
  Lock,
  ShieldCheck,
} from "lucide-react";

import { RELEASES_URL } from "@/lib/app-links";
import { CountUp, Reveal, useMagnetic, useParallax, useReducedMotion } from "./motion";
import { OrinGlyph, OrinOrbit } from "./OrinMark";
import "./landing.css";

export interface LandingPageProps {
  onNavigate?: (path: string) => void;
}

interface CtaProps {
  onNavigate?: (path: string) => void;
  className?: string;
  variant?: "primary" | "ghost";
}

function CrmCta({ onNavigate, className = "", variant = "ghost" }: CtaProps) {
  const magnet = useMagnetic<HTMLAnchorElement>(7);
  return (
    <a
      ref={magnet.ref}
      href="/crm"
      className={`orin-button orin-button--${variant} orin-magnetic ${className}`.trim()}
      onPointerMove={magnet.onPointerMove}
      onPointerLeave={magnet.onPointerLeave}
      onClick={(event) => {
        if (onNavigate === undefined) return;
        event.preventDefault();
        onNavigate("/crm");
      }}
    >
      See the CRM
      <ArrowUpRight aria-hidden="true" size={17} strokeWidth={1.8} />
    </a>
  );
}

function DownloadCta({ className = "", variant = "primary" }: Omit<CtaProps, "onNavigate">) {
  const magnet = useMagnetic<HTMLAnchorElement>(7);
  return (
    <a
      ref={magnet.ref}
      href={RELEASES_URL}
      className={`orin-button orin-button--${variant} orin-magnetic ${className}`.trim()}
      onPointerMove={magnet.onPointerMove}
      onPointerLeave={magnet.onPointerLeave}
    >
      <Download aria-hidden="true" size={17} strokeWidth={1.8} />
      Download for Windows
    </a>
  );
}

function KineticHeadline({ words }: { words: string[] }) {
  return (
    <>
      {words.map((word, index) => (
        <span
          key={`${word}-${index}`}
          className="orin-word"
          style={{ animationDelay: `${90 + index * 72}ms` }}
        >
          {word}
          {index < words.length - 1 ? "\u00A0" : ""}
        </span>
      ))}
    </>
  );
}

function Marquee({ items, reverse = false }: { items: string[]; reverse?: boolean }) {
  const group = () => (
    <ul className="orin-marquee__group">
      {items.map((item) => (
        <li key={item} className="orin-marquee__item">
          {item}
        </li>
      ))}
    </ul>
  );
  return (
    <div className={`orin-marquee${reverse ? " orin-marquee--reverse" : ""}`} aria-hidden="true">
      <div className="orin-marquee__track">
        {group()}
        {group()}
      </div>
    </div>
  );
}

const HERO_DEALS = [
  { company: "Northwind", stage: "Qualified", value: "$48k" },
  { company: "Lumen Labs", stage: "Replied", value: "$26k" },
  { company: "Atlas Freight", stage: "Won", value: "$72k" },
];

function HeroFrame() {
  return (
    <div className="orin-hero-frame" aria-hidden="true">
      <div className="orin-window orin-window--hero">
        <div className="orin-window__bar">
          <span className="orin-window__dots">
            <i />
            <i />
            <i />
          </span>
          <span className="orin-window__title">ORIN CRM</span>
          <span className="orin-window__tag">Local</span>
        </div>
        <div className="orin-hero-frame__body">
          <div className="orin-hero-frame__head">
            <span>Pipeline</span>
            <span className="orin-chip orin-chip--accent">Live</span>
          </div>
          {HERO_DEALS.map((deal) => (
            <div className="orin-hero-deal" key={deal.company}>
              <span className="orin-avatar">{deal.company.slice(0, 1)}</span>
              <span className="orin-hero-deal__name">
                {deal.company}
                <small>{deal.stage}</small>
              </span>
              <span className="orin-hero-deal__value">{deal.value}</span>
            </div>
          ))}
          <div className="orin-hero-frame__foot">
            <span className="orin-pulse" />
            Chief of Staff routing 3 tasks
          </div>
        </div>
      </div>
      <div className="orin-float-card orin-float-card--replies">
        <span className="orin-float-card__label">Replies</span>
        <strong>128</strong>
        <span className="orin-float-card__delta">+24 today</span>
      </div>
      <div className="orin-float-card orin-float-card--win">
        <span className="orin-float-card__label">Win rate</span>
        <strong>68%</strong>
        <span className="orin-float-card__delta">Trailing 90 days</span>
      </div>
    </div>
  );
}

function Hero({ onNavigate }: { onNavigate?: (path: string) => void }) {
  const parallax = useParallax<HTMLElement>(16);
  return (
    <section
      className="orin-hero orin-container"
      aria-labelledby="orin-hero-title"
      ref={parallax.ref}
      onPointerMove={parallax.onPointerMove}
      onPointerLeave={parallax.onPointerLeave}
    >
      <div className="orin-hero__copy">
        <p className="orin-eyebrow">
          <span className="orin-eyebrow__dot" />
          Local-first client acquisition
        </p>
        <h1 id="orin-hero-title" className="orin-display orin-hero__title">
          <KineticHeadline words={["The", "AI", "workforce", "for", "your", "pipeline."]} />
        </h1>
        <p className="orin-hero__sub">
          ORIN runs on your machine. A chief of staff dispatches agents to research leads, keep the
          CRM honest, and draft outreach that waits for your yes before it sends.
        </p>
        <div className="orin-hero__actions">
          <DownloadCta />
          <CrmCta onNavigate={onNavigate} />
        </div>
        <ul className="orin-hero__trust" aria-label="What ORIN is">
          <li>
            <Check aria-hidden="true" size={14} /> Windows desktop
          </li>
          <li>
            <Check aria-hidden="true" size={14} /> No telemetry
          </li>
          <li>
            <Check aria-hidden="true" size={14} /> Bring your own AI
          </li>
        </ul>
      </div>
      <div className="orin-hero__stage">
        <div className="orin-orbit-wrap">
          <OrinOrbit className="orin-orbit" />
        </div>
        <HeroFrame />
      </div>
    </section>
  );
}

const PIPELINE_COLUMNS = [
  {
    title: "New",
    count: 4,
    tone: "quiet",
    deals: [
      { company: "Juniper AI", person: "Maya Chen", value: "$18k" },
      { company: "Sable Systems", person: "Ravi Patel", value: "$32k" },
      { company: "Fieldnote", person: "Ana Duarte", value: "$12k" },
    ],
  },
  {
    title: "Qualified",
    count: 3,
    tone: "accent",
    deals: [
      { company: "Northwind", person: "Jonas Berg", value: "$48k" },
      { company: "Lumen Labs", person: "Priya Shah", value: "$26k" },
      { company: "Harbor & Co", person: "Eli Ford", value: "$21k" },
    ],
  },
  {
    title: "Won",
    count: 2,
    tone: "ink",
    deals: [
      { company: "Atlas Freight", person: "Noor Haddad", value: "$72k" },
      { company: "Copperline", person: "Sam Reyes", value: "$39k" },
    ],
  },
] as const;

function CrmWindow() {
  return (
    <div className="orin-window orin-crm" aria-hidden="true">
      <div className="orin-window__bar">
        <span className="orin-window__dots">
          <i />
          <i />
          <i />
        </span>
        <span className="orin-window__title">ORIN · Pipeline</span>
        <span className="orin-window__tag">127.0.0.1</span>
      </div>
      <div className="orin-crm__body">
        <aside className="orin-crm__side">
          <span className="orin-crm__brand">
            <OrinGlyph className="orin-crm__glyph" /> ORIN
          </span>
          {["Overview", "Pipeline", "Companies", "People", "Campaigns", "Inbox"].map((item) => (
            <span
              className={`orin-crm__nav${item === "Pipeline" ? " is-active" : ""}`}
              key={item}
            >
              {item}
            </span>
          ))}
          <span className="orin-crm__side-foot">
            <span className="orin-pulse" />
            3 agents working
          </span>
        </aside>
        <div className="orin-crm__main">
          <div className="orin-crm__head">
            <div>
              <span className="orin-crm__crumbs">CRM / Opportunities</span>
              <h3>Pipeline</h3>
            </div>
            <span className="orin-chip orin-chip--accent">Chief on duty</span>
          </div>
          <div className="orin-kpis">
            <div className="orin-kpi">
              <span className="orin-kpi__label">Open pipeline</span>
              <span className="orin-kpi__value">
                <CountUp value={1.4} format={(n) => `$${n.toFixed(1)}M`} />
              </span>
              <span className="orin-kpi__delta">+18% this month</span>
            </div>
            <div className="orin-kpi">
              <span className="orin-kpi__label">Replies</span>
              <span className="orin-kpi__value">
                <CountUp value={128} />
              </span>
              <span className="orin-kpi__delta">12 waiting on you</span>
            </div>
            <div className="orin-kpi">
              <span className="orin-kpi__label">Win rate</span>
              <span className="orin-kpi__value">
                <CountUp value={68} format={(n) => `${Math.round(n)}%`} />
              </span>
              <span className="orin-kpi__delta">Trailing 90 days</span>
            </div>
          </div>
          <div className="orin-board">
            {PIPELINE_COLUMNS.map((column) => (
              <div className="orin-board__column" key={column.title}>
                <div className="orin-board__head">
                  <span>
                    <span className={`orin-dot orin-dot--${column.tone}`} />
                    {column.title}
                  </span>
                  <span className="orin-board__count">{column.count}</span>
                </div>
                {column.deals.map((deal) => (
                  <div className="orin-board__card" key={deal.company}>
                    <span className="orin-board__company">{deal.company}</span>
                    <span className="orin-board__person">{deal.person}</span>
                    <span className="orin-board__value">{deal.value}</span>
                  </div>
                ))}
                <span className="orin-board__add">+ Add deal</span>
              </div>
            ))}
          </div>
        </div>
      </div>
    </div>
  );
}

const FEATURES = [
  {
    icon: Bot,
    title: "Agents, led by a chief",
    body: "A Chief of Staff routes work to specialists: lead researchers, signal analysts, outreach writers, and CRM operators.",
    tag: "Multi-agent",
  },
  {
    icon: Cpu,
    title: "Bring your own AI",
    body: "Claude, Codex, OpenCode, Antigravity, Freebuff, or a custom CLI and API endpoint. Switch provider per agent.",
    tag: "BYOK",
  },
  {
    icon: Layers,
    title: "Local layers. 334 skills.",
    body: "Python, browser, OSINT, mail, and scraping engines install in isolation and reach agents as scoped MCP tools.",
    tag: "Local engine",
  },
  {
    icon: Columns3,
    title: "A CRM, not a spreadsheet",
    body: "Companies, people, opportunities, campaigns, replies, saved views, and analytics in one place that agents keep current.",
    tag: "Pipeline",
  },
  {
    icon: ShieldCheck,
    title: "Outreach with a human yes",
    body: "Drafts are scored and approved by you, then sent from your own mailbox. Replies and bounces stop the sequence.",
    tag: "Approval",
  },
  {
    icon: Lock,
    title: "Local-first by default",
    body: "No telemetry. The server binds 127.0.0.1. Your leads, drafts, and mail stay in ~/.orin on your machine.",
    tag: "Privacy",
  },
];

const STEPS = [
  {
    title: "Connect your providers",
    body: "Bring your own AI keys or CLIs, then connect your mailbox and LinkedIn session. Nothing leaves your machine.",
  },
  {
    title: "Describe your ICP",
    body: "The chief turns your ideal customer profile into a research plan and dispatches the right specialists.",
  },
  {
    title: "Agents do the legwork",
    body: "Lead discovery, enrichment, CRM hygiene, scored drafts, and follow-ups run in the background.",
  },
  {
    title: "You approve. ORIN sends.",
    body: "Review the outbox, approve what sounds like you, and let replies close the loop automatically.",
  },
];

const CAPABILITIES = [
  "Lead discovery",
  "Signal analysis",
  "CRM hygiene",
  "Outreach drafts",
  "Human approval",
  "Pipeline analytics",
  "Mailbox sync",
  "LinkedIn actions",
  "334 skills",
  "Local layers",
  "Bring your own AI",
  "Offline-first",
];

const LOGOS = [
  "Northwind",
  "Acme Robotics",
  "Lumen Labs",
  "Harbor & Co",
  "Vertex Health",
  "Sable Systems",
  "Fieldnote",
  "Atlas Freight",
  "Juniper AI",
  "Copperline",
];

const FAQ_ITEMS = [
  {
    question: "Does ORIN run in the cloud?",
    answer:
      "No. The server binds 127.0.0.1 and your data lives in ~/.orin on your machine. You choose which AI providers to connect, and only those providers see what you send them.",
  },
  {
    question: "Which AI providers can I use?",
    answer:
      "Claude, Codex, OpenCode, Antigravity, Freebuff, or a custom CLI or API endpoint. You can switch providers per agent, so one bot can research while another writes.",
  },
  {
    question: "What happens to my leads and email?",
    answer:
      "They stay local. Mail credentials are encrypted, and outreach is sent from your own mailbox only after you approve it. Replies and bounces stop sequences automatically.",
  },
  {
    question: "What does the license cover?",
    answer:
      "A perpetual seat bound to one machine, activated once and usable offline. Pricing is a placeholder until launch; there is no subscription needed to keep using the CRM.",
  },
  {
    question: "Can I import my existing CRM?",
    answer:
      "Yes. CSV import and export are built in, and the CRM covers companies, people, opportunities, campaigns, replies, tasks, and analytics out of the box.",
  },
];

function Features() {
  return (
    <section id="features" className="orin-section" aria-labelledby="orin-features-title">
      <div className="orin-container">
        <Reveal className="orin-section__head">
          <p className="orin-eyebrow">
            <span className="orin-eyebrow__dot" />
            What you get
          </p>
          <h2 id="orin-features-title" className="orin-h2">
            Everything a small team would hire for.
          </h2>
          <p className="orin-section__sub">
            Agents, a local engine stack, and a real CRM in one Windows app.
          </p>
        </Reveal>
        <div className="orin-features">
          {FEATURES.map((feature, index) => {
            const Icon = feature.icon;
            return (
              <Reveal key={feature.title} delay={index * 60}>
                <article className="orin-feature">
                  <span className="orin-feature__icon">
                    <Icon aria-hidden="true" size={20} strokeWidth={1.7} />
                  </span>
                  <span className="orin-feature__tag">{feature.tag}</span>
                  <h3>{feature.title}</h3>
                  <p>{feature.body}</p>
                </article>
              </Reveal>
            );
          })}
        </div>
      </div>
    </section>
  );
}

function HowItWorks() {
  return (
    <section id="how-it-works" className="orin-section orin-section--tint" aria-labelledby="orin-how-title">
      <div className="orin-container orin-how">
        <div className="orin-how__intro">
          <Reveal>
            <p className="orin-eyebrow">
              <span className="orin-eyebrow__dot" />
              How it works
            </p>
            <h2 id="orin-how-title" className="orin-h2">
              From ICP to closed-won.
            </h2>
            <p className="orin-section__sub">
              You stay the decision-maker. ORIN handles the busywork between the decisions.
            </p>
          </Reveal>
        </div>
        <ol className="orin-timeline">
          {STEPS.map((step, index) => (
            <li className="orin-timeline__item" key={step.title}>
              <Reveal delay={index * 80}>
                <div className="orin-timeline__row">
                  <span className="orin-timeline__index">{String(index + 1).padStart(2, "0")}</span>
                  <div className="orin-timeline__card">
                    <h3>{step.title}</h3>
                    <p>{step.body}</p>
                  </div>
                </div>
              </Reveal>
            </li>
          ))}
        </ol>
      </div>
    </section>
  );
}

function Capabilities() {
  return (
    <section className="orin-capabilities" aria-labelledby="orin-capabilities-title">
      <h2 id="orin-capabilities-title" className="orin-sr-only">
        Capabilities
      </h2>
      <p className="orin-sr-only">{CAPABILITIES.join(", ")}</p>
      <Marquee items={CAPABILITIES} />
      <Marquee items={[...CAPABILITIES].reverse()} reverse />
    </section>
  );
}

function License({ onNavigate }: { onNavigate?: (path: string) => void }) {
  return (
    <section id="license" className="orin-section" aria-labelledby="orin-license-title">
      <div className="orin-container">
        <Reveal>
          <div className="orin-license">
            <div className="orin-license__copy">
              <p className="orin-eyebrow">
                <span className="orin-eyebrow__dot" />
                License
              </p>
              <h2 id="orin-license-title" className="orin-h2">
                One seat. Yours forever.
              </h2>
              <p className="orin-section__sub">
                A perpetual license bound to your hardware. Activate once, keep working offline,
                and keep your pipeline even if you never renew a thing.
              </p>
              <ul className="orin-license__list">
                {[
                  "Perpetual seat, no subscription to use the CRM",
                  "Hardware-bound activation",
                  "Offline mode included",
                  "Your data stays in ~/.orin",
                ].map((item) => (
                  <li key={item}>
                    <Check aria-hidden="true" size={15} /> {item}
                  </li>
                ))}
              </ul>
              <div className="orin-license__actions">
                <DownloadCta />
                <CrmCta onNavigate={onNavigate} variant="ghost" />
              </div>
            </div>
            <div className="orin-license__card">
              <span className="orin-license__card-label">ORIN desktop · Windows</span>
              <div className="orin-price">
                <span className="orin-price__amount">$---</span>
                <span className="orin-chip">Pricing placeholder</span>
              </div>
              <p className="orin-price__note">
                Final price is announced at launch. One perpetual seat per machine.
              </p>
              <div className="orin-license__meta">
                <span>Perpetual</span>
                <span>Hardware-bound</span>
                <span>Offline-ready</span>
              </div>
            </div>
          </div>
        </Reveal>
      </div>
    </section>
  );
}

function Faq() {
  const base = useId();
  const [open, setOpen] = useState<number | null>(0);
  return (
    <section id="faq" className="orin-section orin-section--tint" aria-labelledby="orin-faq-title">
      <div className="orin-container orin-faq-wrap">
        <Reveal className="orin-section__head">
          <p className="orin-eyebrow">
            <span className="orin-eyebrow__dot" />
            FAQ
          </p>
          <h2 id="orin-faq-title" className="orin-h2">
            Questions, answered.
          </h2>
        </Reveal>
        <div className="orin-faq">
          {FAQ_ITEMS.map((item, index) => {
            const isOpen = open === index;
            const buttonId = `${base}-q-${index}`;
            const panelId = `${base}-a-${index}`;
            return (
              <div className={`orin-faq__item${isOpen ? " is-open" : ""}`} key={item.question}>
                <h3 className="orin-faq__heading">
                  <button
                    type="button"
                    className="orin-faq__button"
                    aria-expanded={isOpen}
                    aria-controls={panelId}
                    id={buttonId}
                    onClick={() => setOpen(isOpen ? null : index)}
                  >
                    <span>{item.question}</span>
                    <ChevronDown className="orin-faq__chevron" aria-hidden="true" size={18} />
                  </button>
                </h3>
                <div
                  className="orin-faq__panel"
                  id={panelId}
                  role="region"
                  aria-labelledby={buttonId}
                  aria-hidden={!isOpen}
                >
                  <div className="orin-faq__panel-inner">
                    <p>{item.answer}</p>
                  </div>
                </div>
              </div>
            );
          })}
        </div>
      </div>
    </section>
  );
}

function Footer({ onNavigate }: { onNavigate?: (path: string) => void }) {
  return (
    <footer className="orin-footer">
      <div className="orin-container orin-footer__inner">
        <div className="orin-footer__brand">
          <OrinGlyph className="orin-footer__glyph" />
          <div>
            <span className="orin-footer__name">ORIN</span>
            <span className="orin-footer__line">Local-first client acquisition.</span>
          </div>
        </div>
        <nav className="orin-footer__links" aria-label="Footer">
          <a href="#features">Features</a>
          <a href="#how-it-works">How it works</a>
          <a href="#license">License</a>
          <a href="#faq">FAQ</a>
          <a
            href="/crm"
            onClick={(event) => {
              if (onNavigate === undefined) return;
              event.preventDefault();
              onNavigate("/crm");
            }}
          >
            Open the CRM
          </a>
        </nav>
      </div>
      <div className="orin-container orin-footer__fine">
        <span>© 2026 ORIN. Built for Windows.</span>
        <span>Your data stays yours.</span>
      </div>
    </footer>
  );
}

export function LandingPage({ onNavigate }: LandingPageProps) {
  const reduced = useReducedMotion();
  return (
    <div className="orin-landing" id="top" data-motion={reduced ? "reduced" : "full"}>
      <header className="orin-nav">
        <div className="orin-container orin-nav__inner">
          <a className="orin-brand" href="#top" aria-label="ORIN home">
            <OrinGlyph className="orin-brand__glyph" />
            <span>ORIN</span>
          </a>
          <nav className="orin-nav__links" aria-label="Landing">
            <a href="#features">Features</a>
            <a href="#how-it-works">How it works</a>
            <a href="#license">License</a>
            <a href="#faq">FAQ</a>
          </nav>
          <CrmCta onNavigate={onNavigate} className="orin-nav__cta" />
        </div>
      </header>

      <main>
        <Hero onNavigate={onNavigate} />

        <section id="product" className="orin-section" aria-labelledby="orin-product-title">
          <div className="orin-container">
            <Reveal className="orin-section__head">
              <p className="orin-eyebrow">
                <span className="orin-eyebrow__dot" />
                The product
              </p>
              <h2 id="orin-product-title" className="orin-h2">
                A CRM that works while you do.
              </h2>
              <p className="orin-section__sub">
                A pipeline your agents keep current, with counters you can trust and a chief that
                knows what is next.
              </p>
            </Reveal>
            <Reveal delay={80}>
              <CrmWindow />
            </Reveal>
            <div className="orin-logos">
              <p className="orin-logos__label">Pipelines already in motion</p>
              <Marquee items={LOGOS} />
            </div>
          </div>
        </section>

        <Features />
        <HowItWorks />
        <Capabilities />
        <License onNavigate={onNavigate} />
        <Faq />
      </main>

      <Footer onNavigate={onNavigate} />
    </div>
  );
}
