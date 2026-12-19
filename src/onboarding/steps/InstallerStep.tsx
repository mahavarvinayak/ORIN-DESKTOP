import { engineDisplayLabel } from "../../../shared/engine-labels";
import { useCallback, useEffect, useMemo, useRef, useState, type MouseEvent } from "react";
import {
  AlertCircle,
  ArrowRight,
  Bot,
  Check,
  ChevronLeft,
  ChevronRight,
  Circle,
  Cpu,
  Database,
  Layers,
  Loader2,
  Mail,
  ShieldCheck,
  Sparkles,
  Terminal,
} from "lucide-react";
import { cn } from "@/lib/cn";
import { serverFetch } from "@/lib/relay-server";

export interface InstallerStepProps {
  onComplete: () => void;
}

interface LayerRow {
  id: string;
  name: string;
  kind: string;
  version: string;
  status: "enabled" | "disabled";
  health: string;
  enabled: boolean;
  installed?: boolean;
  installing?: boolean;
  error?: string | null;
}

interface ShowcaseSlide {
  id: string;
  eyebrow: string;
  title: string;
  subtitle: string;
  metricLabel: string;
  metricValue: string;
  badge: string;
}

const SHOWCASE_SLIDES: ShowcaseSlide[] = [
  {
    id: "roster",
    eyebrow: "01 / AGENT ROSTER",
    title: "Multi-Agent Command Center",
    subtitle:
      "Run 6 specialized starter agents or spin up unlimited custom agents with isolated memory, threads, and live document previews.",
    metricLabel: "ACTIVE WORKSPACE",
    metricValue: "6 Core + ∞ Custom",
    badge: "Local-First Memory",
  },
  {
    id: "models",
    eyebrow: "02 / MULTI-API ROUTING",
    title: "Right Model for Every Agent",
    subtitle:
      "Connect any IDE, CLI, or API across 33+ providers. Pair frontier reasoning models with fast, low-cost models per agent.",
    metricLabel: "PROVIDER DRIVERS",
    metricValue: "33+ APIs & CLIs",
    badge: "Per-Agent Model Split",
  },
  {
    id: "crm",
    eyebrow: "03 / LOCAL CRM",
    title: "Zero-Cloud Pipeline & ICP Scoring",
    subtitle:
      "Every lead, candidate, campaign, and outbox sequence lives on your computer — fast, private, and instantly filterable.",
    metricLabel: "STORAGE ENGINE",
    metricValue: "100% Local Storage",
    badge: "Offline-Ready CRM",
  },
  {
    id: "skills",
    eyebrow: "04 / AUTO-SKILL ROUTER",
    title: "334 Skills Routed Automatically",
    subtitle:
      "ORIN inspects every task and dynamically loads only the exact skills required — from ICP enrichment to cold-email deliverability.",
    metricLabel: "SKILL LIBRARY",
    metricValue: "334 Indexed Skills",
    badge: "Zero Manual Prompting",
  },
  {
    id: "outreach",
    eyebrow: "05 / EMAIL + LINKEDIN CO-PILOT",
    title: "Email-First Outbound Engine",
    subtitle:
      "Verify profiles in read-only mode via LinkedIn Connector, draft manual-copy connection notes, and send from any email inbox via SMTP/IMAP or 1-click sign-in.",
    metricLabel: "OUTBOUND CHANNELS",
    metricValue: "Email + LI Co-Pilot",
    badge: "Deliverability Guard",
  },
];

const FALLBACK_LAYERS: LayerRow[] = [
  { id: "core", name: "ORIN Core Runtime", kind: "runtime", version: "1.0", status: "enabled", health: "unknown", enabled: true },
  { id: "uv", name: "Python Runtime", kind: "runtime", version: "1.0", status: "enabled", health: "unknown", enabled: true },
  { id: "crm-engine", name: "Local CRM Storage", kind: "engine", version: "1.0", status: "enabled", health: "unknown", enabled: true },
  { id: "skill-router", name: "334-Skill Auto-Router", kind: "skills", version: "1.0", status: "enabled", health: "unknown", enabled: true },
  { id: "linkedin-mcp", name: "LinkedIn Connector", kind: "mcp", version: "1.0", status: "enabled", health: "unknown", enabled: true },
  { id: "email-engine", name: "Email Connections", kind: "outreach", version: "1.0", status: "enabled", health: "unknown", enabled: true },
];

const SLIDE_INTERVAL_MS = 6500;
const POLL_INTERVAL_MS = 1200;
const MIN_SHOWCASE_MS = 4200;

/**
 * Custom code-driven parallax preview stage for each ORIN capability.
 * Uses three depth planes (bg, mid, fg) driven by smoothly lerped pointer tilt.
 */
function ParallaxScene({
  slideId,
  tilt,
}: {
  slideId: string;
  tilt: { x: number; y: number };
}) {
  const bgStyle = {
    transform: `translate3d(${tilt.x * -14}px, ${tilt.y * -10}px, 0) scale(1.04)`,
  };
  const midStyle = {
    transform: `perspective(1100px) rotateY(${tilt.x * 5.5}deg) rotateX(${tilt.y * -4.5}deg) translate3d(${tilt.x * 8}px, ${tilt.y * 6}px, 0)`,
  };
  const fgStyle = {
    transform: `translate3d(${tilt.x * 22}px, ${tilt.y * 16}px, 30px)`,
  };

  return (
    <div className="relative h-[340px] w-full overflow-hidden rounded-2xl border border-white/[0.08] bg-[#0B0E14] shadow-[0_28px_80px_rgba(0,0,0,0.55)] select-none">
      {/* Depth Plane 0: Architectural dot grid + soft champagne-emerald ambient field */}
      <div
        className="pointer-events-none absolute -inset-6 transition-transform duration-150 ease-out will-change-transform"
        style={bgStyle}
      >
        <div
          className="absolute inset-0 opacity-35"
          style={{
            backgroundImage:
              "radial-gradient(rgba(226, 232, 240, 0.18) 1px, transparent 1px)",
            backgroundSize: "22px 22px",
          }}
        />
        <div
          className="absolute -top-24 left-1/4 h-72 w-72 rounded-full blur-3xl"
          style={{
            background:
              slideId === "crm"
                ? "radial-gradient(circle, rgba(16,185,129,0.18), transparent 70%)"
                : slideId === "outreach"
                  ? "radial-gradient(circle, rgba(56,189,248,0.18), transparent 70%)"
                  : "radial-gradient(circle, rgba(217,178,110,0.20), transparent 70%)",
          }}
        />
        <div
          className="absolute -bottom-24 right-1/4 h-64 w-64 rounded-full blur-3xl"
          style={{
            background:
              "radial-gradient(circle, rgba(148,163,184,0.12), transparent 70%)",
          }}
        />
      </div>

      {/* Depth Plane 1: Main interactive miniature ORIN UI window */}
      <div className="relative flex h-full w-full items-center justify-center p-6">
        <div
          className="w-full max-w-[540px] rounded-xl border border-white/[0.10] bg-[#111620]/95 shadow-2xl backdrop-blur-md transition-transform duration-150 ease-out will-change-transform"
          style={midStyle}
        >
          {/* Window chrome */}
          <div className="flex items-center justify-between border-b border-white/[0.07] px-3.5 py-2">
            <div className="flex items-center gap-1.5">
              <span className="size-2 rounded-full bg-white/20" />
              <span className="size-2 rounded-full bg-white/15" />
              <span className="size-2 rounded-full bg-white/15" />
              <span className="ms-2 font-mono text-[10px] tracking-[0.12em] text-slate-400 uppercase">
                ORIN Workstation · {slideId}
              </span>
            </div>
            <span className="flex items-center gap-1.5 rounded-full border border-emerald-400/25 bg-emerald-400/10 px-2 py-0.5 font-mono text-[10px] text-emerald-300">
              <span className="size-1.5 animate-pulse rounded-full bg-emerald-400" />
              LIVE
            </span>
          </div>

          {/* Scene-specific bespoke mockup */}
          <div className="p-4">
            {slideId === "roster" ? <RosterPreview /> : null}
            {slideId === "models" ? <ModelsPreview /> : null}
            {slideId === "crm" ? <CrmPreview /> : null}
            {slideId === "skills" ? <SkillsPreview /> : null}
            {slideId === "outreach" ? <OutreachPreview /> : null}
          </div>
        </div>

        {/* Depth Plane 2: Floating parallax telemetry chip */}
        <div
          className="pointer-events-none absolute right-5 bottom-5 rounded-lg border border-amber-200/20 bg-[#151A24]/92 px-3 py-2 shadow-xl backdrop-blur-md transition-transform duration-150 ease-out will-change-transform"
          style={fgStyle}
        >
          <div className="flex items-center gap-2">
            <Sparkles className="size-3.5 text-amber-300" aria-hidden="true" />
            <span className="font-mono text-[10px] tracking-[0.08em] text-amber-100 uppercase">
              {SHOWCASE_SLIDES.find((s) => s.id === slideId)?.badge}
            </span>
          </div>
        </div>
      </div>
    </div>
  );
}

function RosterPreview() {
  const agents = [
    { name: "Scout · Prospect Research", model: "Gemini 2.5 Pro", active: true, state: "Enriching 42 SaaS founders" },
    { name: "Closer · Cold Email", model: "Claude Sonnet", active: false, state: "Drafting 3-step sequence" },
    { name: "Linker · LinkedIn Connector", model: "Local Ollama", active: false, state: "Verified 18 founder profiles" },
    { name: "Analyst · ICP Grader", model: "GPT-4o-mini", active: false, state: "Scored 120 leads (avg 84)" },
  ];
  return (
    <div className="grid grid-cols-[155px_1fr] gap-3">
      <div className="space-y-1.5 border-e border-white/[0.06] pe-3">
        <p className="font-mono text-[9px] tracking-[0.14em] text-slate-500 uppercase">Agent Roster</p>
        {agents.map((a) => (
          <div
            key={a.name}
            className={cn(
              "rounded-lg border px-2.5 py-1.5 text-left transition-colors",
              a.active
                ? "border-amber-300/30 bg-amber-300/[0.08] text-slate-100"
                : "border-transparent bg-white/[0.02] text-slate-400",
            )}
          >
            <div className="flex items-center gap-1.5">
              <Bot className="size-3 shrink-0 text-amber-300/90" />
              <span className="truncate text-[11px] font-medium">{a.name.split(" · ")[0]}</span>
            </div>
            <p className="mt-0.5 truncate font-mono text-[9px] text-slate-500">{a.model}</p>
          </div>
        ))}
      </div>
      <div className="flex flex-col justify-between space-y-2.5">
        <div className="rounded-lg border border-white/[0.07] bg-white/[0.02] p-2.5">
          <div className="flex items-center justify-between text-[10px] text-slate-400">
            <span className="font-medium text-slate-200">Scout · Thread #14</span>
            <span className="font-mono text-emerald-300">skill: icp-enricher</span>
          </div>
          <p className="mt-1.5 text-[11px] leading-4 text-slate-300">
            Found 42 Series-A B2B founders in US/UK matching your ICP. Verified work emails and synced 38 qualified records to Local CRM.
          </p>
          <div className="mt-2 flex flex-wrap gap-1.5">
            <span className="rounded border border-white/10 bg-white/[0.04] px-1.5 py-0.5 font-mono text-[9px] text-slate-300">
              founders_q4.csv
            </span>
            <span className="rounded border border-emerald-400/20 bg-emerald-400/10 px-1.5 py-0.5 font-mono text-[9px] text-emerald-300">
              +38 CRM rows
            </span>
          </div>
        </div>
        <div className="flex items-center justify-between rounded-lg border border-white/[0.06] bg-black/30 px-2.5 py-1.5 font-mono text-[10px] text-slate-400">
          <span>+ Create custom agent with dedicated model &amp; tools</span>
          <span className="text-amber-300">⌘N</span>
        </div>
      </div>
    </div>
  );
}

function ModelsPreview() {
  const routes = [
    { agent: "Strategy & Research Agent", tier: "HIGH INTELLIGENCE", model: "Claude Opus / Gemini Pro", cost: "Deep reasoning" },
    { agent: "Bulk Enrichment Agent", tier: "FAST & LOW COST", model: "Ollama Llama / 4o-mini", cost: "$0 local / pennies" },
    { agent: "IDE & CLI Bridge", tier: "LOCAL TOOLING", model: "Codex CLI · Claude Code · MCP", cost: "Direct shell" },
  ];
  return (
    <div className="space-y-2.5">
      <div className="flex items-center justify-between font-mono text-[10px] text-slate-400">
        <span>PER-AGENT MODEL ROUTING MATRIX</span>
        <span className="text-amber-300">MULTI-API ACTIVE</span>
      </div>
      {routes.map((row, idx) => (
        <div
          key={row.agent}
          className="flex items-center justify-between gap-3 rounded-lg border border-white/[0.07] bg-white/[0.025] px-3 py-2"
        >
          <div className="min-w-0">
            <div className="flex items-center gap-2">
              <Cpu className="size-3.5 shrink-0 text-amber-300" />
              <span className="truncate text-[11.5px] font-medium text-slate-100">{row.agent}</span>
            </div>
            <p className="mt-0.5 font-mono text-[9.5px] text-slate-400">{row.model}</p>
          </div>
          <div className="shrink-0 text-right">
            <span
              className={cn(
                "inline-block rounded px-1.5 py-0.5 font-mono text-[9px]",
                idx === 0
                  ? "bg-amber-300/15 text-amber-200"
                  : idx === 1
                    ? "bg-emerald-400/15 text-emerald-300"
                    : "bg-sky-400/15 text-sky-300",
              )}
            >
              {row.tier}
            </span>
            <p className="mt-0.5 font-mono text-[9px] text-slate-500">{row.cost}</p>
          </div>
        </div>
      ))}
    </div>
  );
}

function CrmPreview() {
  const leads = [
    { name: "Aarav Mehta", company: "ScaleGrid AI", score: 94, stage: "Replied", tone: "text-emerald-300 bg-emerald-400/15" },
    { name: "Elena Rostova", company: "Northstar Ops", score: 89, stage: "Sequenced", tone: "text-amber-200 bg-amber-300/15" },
    { name: "Marcus Chen", company: "VectorFlow", score: 86, stage: "Enriched", tone: "text-sky-300 bg-sky-400/15" },
  ];
  return (
    <div className="space-y-2.5">
      <div className="grid grid-cols-3 gap-2">
        {[
          { label: "QUALIFIED LEADS", val: "1,284" },
          { label: "OUTBOX QUEUED", val: "148" },
          { label: "REPLY RATE", val: "18.4%" },
        ].map((kpi) => (
          <div key={kpi.label} className="rounded-lg border border-white/[0.07] bg-white/[0.02] px-2.5 py-2">
            <p className="font-mono text-[8.5px] tracking-[0.1em] text-slate-500">{kpi.label}</p>
            <p className="mt-0.5 font-mono text-[15px] font-semibold text-slate-100">{kpi.val}</p>
          </div>
        ))}
      </div>
      <div className="overflow-hidden rounded-lg border border-white/[0.07]">
        <div className="grid grid-cols-[1.2fr_1fr_52px_78px] border-b border-white/[0.06] bg-white/[0.03] px-3 py-1.5 font-mono text-[9px] text-slate-500">
          <span>CONTACT</span>
          <span>COMPANY</span>
          <span>ICP</span>
          <span className="text-right">STAGE</span>
        </div>
        {leads.map((l) => (
          <div
            key={l.name}
            className="grid grid-cols-[1.2fr_1fr_52px_78px] items-center border-b border-white/[0.04] px-3 py-1.5 text-[11px] last:border-b-0"
          >
            <span className="truncate font-medium text-slate-200">{l.name}</span>
            <span className="truncate text-slate-400">{l.company}</span>
            <span className="font-mono text-emerald-300">{l.score}</span>
            <span className={cn("ms-auto rounded px-1.5 py-0.5 font-mono text-[9px]", l.tone)}>
              {l.stage}
            </span>
          </div>
        ))}
      </div>
    </div>
  );
}

function SkillsPreview() {
  const matched = [
    { name: "icp-account-scoring", tag: "Scoring" },
    { name: "linkedin-hook-extractor", tag: "LinkedIn" },
    { name: "cold-email-outreach", tag: "Email" },
    { name: "domain-research", tag: "Research" },
  ];
  return (
    <div className="space-y-3">
      <div className="rounded-lg border border-white/[0.08] bg-black/35 px-3 py-2 font-mono text-[10.5px] text-slate-300">
        <span className="text-amber-300">&gt;</span> &quot;Find 50 SaaS CTOs hiring engineers &amp; draft personalized intro emails&quot;
      </div>
      <div className="flex items-center gap-2 font-mono text-[9.5px] text-slate-400">
        <Database className="size-3 text-amber-300" />
        <span>ORIN automatically matches relevant playbooks from your local skills library</span>
      </div>
      <div className="grid grid-cols-2 gap-2">
        {matched.map((s) => (
          <div
            key={s.name}
            className="flex items-center justify-between rounded-lg border border-amber-300/20 bg-amber-300/[0.06] px-2.5 py-2"
          >
            <span className="truncate font-mono text-[10px] text-amber-100">{s.name}</span>
            <span className="ms-2 font-mono text-[9.5px] text-emerald-300">{s.tag}</span>
          </div>
        ))}
      </div>
    </div>
  );
}

function OutreachPreview() {
  return (
    <div className="grid grid-cols-2 gap-3">
      <div className="rounded-lg border border-sky-400/20 bg-sky-400/[0.05] p-3">
        <div className="flex items-center justify-between">
          <span className="font-mono text-[10px] font-semibold text-sky-200">LINKEDIN CONNECTOR</span>
          <span className="size-2 rounded-full bg-emerald-400" />
        </div>
        <p className="mt-1.5 text-[11px] leading-4 text-slate-300">
          Read-only profile lookup and smart connection notes you can review and send yourself.
        </p>
        <div className="mt-2.5 space-y-1 font-mono text-[9.5px] text-slate-400">
          <div className="flex justify-between"><span>Daily cap guard</span><span className="text-emerald-300">ON</span></div>
          <div className="flex justify-between"><span>Session token</span><span className="text-slate-200">Local encrypted</span></div>
        </div>
      </div>
      <div className="rounded-lg border border-amber-300/20 bg-amber-300/[0.05] p-3">
        <div className="flex items-center justify-between">
          <span className="flex items-center gap-1.5 font-mono text-[10px] font-semibold text-amber-200">
            <Mail className="size-3" /> UNIVERSAL EMAIL
          </span>
          <span className="size-2 rounded-full bg-emerald-400" />
        </div>
        <p className="mt-1.5 text-[11px] leading-4 text-slate-300">
          Connect any provider via SMTP/IMAP app password or 1-click OAuth sign-in.
        </p>
        <div className="mt-2.5 space-y-1 font-mono text-[9.5px] text-slate-400">
          <div className="flex justify-between"><span>Gmail / Outlook</span><span className="text-amber-200">1-Click OAuth</span></div>
          <div className="flex justify-between"><span>Custom SMTP</span><span className="text-emerald-300">Ready</span></div>
        </div>
      </div>
    </div>
  );
}

export function InstallerStep({ onComplete }: InstallerStepProps) {
  const [layers, setLayers] = useState<LayerRow[]>([]);
  const [slideIndex, setSlideIndex] = useState(0);
  const [paused, setPaused] = useState(false);
  const [elapsedMs, setElapsedMs] = useState(0);
  const [showLayerDetails, setShowLayerDetails] = useState(false);
  const [loadError, setLoadError] = useState<string | null>(null);
  const [pollNonce, setPollNonce] = useState(0);
  const startedRef = useRef(false);
  const doneRef = useRef(false);

  // Smoothly lerped pointer parallax state (runs only while damping to target)
  const targetTilt = useRef({ x: 0, y: 0 });
  const currentTilt = useRef({ x: 0, y: 0 });
  const rafRef = useRef(0);
  const tickRef = useRef<() => void>(() => {});
  const [tilt, setTilt] = useState({ x: 0, y: 0 });

  useEffect(() => {
    const tick = () => {
      const dx = targetTilt.current.x - currentTilt.current.x;
      const dy = targetTilt.current.y - currentTilt.current.y;
      if (Math.abs(dx) > 0.0008 || Math.abs(dy) > 0.0008) {
        currentTilt.current.x += dx * 0.1;
        currentTilt.current.y += dy * 0.1;
        setTilt({ x: currentTilt.current.x, y: currentTilt.current.y });
        rafRef.current = window.requestAnimationFrame(tick);
      } else {
        currentTilt.current.x = targetTilt.current.x;
        currentTilt.current.y = targetTilt.current.y;
        setTilt({ x: currentTilt.current.x, y: currentTilt.current.y });
        rafRef.current = 0;
      }
    };
    tickRef.current = tick;
    return () => {
      window.cancelAnimationFrame(rafRef.current);
      rafRef.current = 0;
    };
  }, []);

  const kickParallax = useCallback(() => {
    if (!rafRef.current) {
      rafRef.current = window.requestAnimationFrame(tickRef.current);
    }
  }, []);

  // Track elapsed time until showcase floor and fallback threshold are reached
  useEffect(() => {
    const started = Date.now();
    const stopAfter = Math.max(MIN_SHOWCASE_MS, 30_000) + 1_000;
    const timer = window.setInterval(() => {
      const next = Date.now() - started;
      setElapsedMs(next);
      if (next >= stopAfter) window.clearInterval(timer);
    }, 250);
    return () => window.clearInterval(timer);
  }, []);

  // Poll real backend /api/layers status with overlap guard and failure surfacing
  useEffect(() => {
    let cancelled = false;
    let inFlight = false;
    let failCount = 0;
    let id = 0;
    const controller = new AbortController();
    const recordFailure = (message: string, fatal = false) => {
      if (cancelled) return;
      failCount += 1;
      if (fatal || failCount >= 3) setLoadError(message);
      if (fatal || failCount >= 5) window.clearInterval(id);
    };
    const poll = async () => {
      if (cancelled || inFlight) return;
      if (doneRef.current) {
        window.clearInterval(id);
        return;
      }
      inFlight = true;
      try {
        const res = await serverFetch("/api/layers", { signal: controller.signal });
        if (!res.ok) {
          recordFailure(`Couldn't load installer status (HTTP ${res.status}).`, res.status >= 400 && res.status < 500);
          return;
        }
        const data = (await res.json()) as unknown;
        if (!cancelled && Array.isArray(data)) {
          failCount = 0;
          setLoadError(null);
          setLayers(data as LayerRow[]);
        }
      } catch (cause) {
        if (cancelled || (cause instanceof Error && cause.name === "AbortError")) return;
        recordFailure("Couldn't reach the local ORIN service while installing tools.");
      } finally {
        inFlight = false;
      }
    };
    if (!startedRef.current) {
      startedRef.current = true;
      void serverFetch("/api/layers/start", { method: "POST" }).catch(() => {});
    }
    void poll();
    id = window.setInterval(() => void poll(), POLL_INTERVAL_MS);
    return () => {
      cancelled = true;
      controller.abort();
      window.clearInterval(id);
    };
  }, [pollNonce]);

  // Auto-advance parallax showcase slides
  useEffect(() => {
    if (paused) return;
    const id = window.setInterval(() => {
      setSlideIndex((prev) => (prev + 1) % SHOWCASE_SLIDES.length);
    }, SLIDE_INTERVAL_MS);
    return () => window.clearInterval(id);
  }, [paused]);

  const handlePointerMove = useCallback((event: MouseEvent<HTMLDivElement>) => {
    const rect = event.currentTarget.getBoundingClientRect();
    const nx = ((event.clientX - rect.left) / rect.width - 0.5) * 2;
    const ny = ((event.clientY - rect.top) / rect.height - 0.5) * 2;
    targetTilt.current = { x: Math.max(-1, Math.min(1, nx)), y: Math.max(-1, Math.min(1, ny)) };
    kickParallax();
  }, [kickParallax]);

  const handlePointerLeave = useCallback(() => {
    targetTilt.current = { x: 0, y: 0 };
    kickParallax();
    setPaused(false);
  }, [kickParallax]);

  const displayLayers = layers.length > 0 ? layers : FALLBACK_LAYERS;
  // Opt-in layers (Helper Runtime/Go, Google Maps Finder) start disabled and are
  // never provisioned during setup, so progress counts enabled layers only.
  const countedLayers = layers.length > 0 ? layers.filter((l) => l.enabled !== false) : displayLayers;
  const totalLayers = countedLayers.length;

  const isLayerReady = (l: LayerRow) =>
    l.installed === true || l.health === "ready" || l.health === "ok" || l.health === "healthy";

  const readyCount = useMemo(() => {
    if (layers.length === 0) return 0;
    return layers.filter((l) => l.enabled !== false && isLayerReady(l)).length;
  }, [layers]);

  const failedLayers = useMemo(
    () => layers.filter((l) => l.enabled !== false && Boolean(l.error) && !isLayerReady(l)),
    [layers],
  );
  const installingLayers = useMemo(
    () => layers.filter((l) => l.enabled !== false && l.installing === true),
    [layers],
  );

  const retrySetup = useCallback(() => {
    setLoadError(null);
    startedRef.current = false;
    doneRef.current = false;
    setPollNonce((n) => n + 1);
  }, []);

  const retryFailed = useCallback(async () => {
    setLoadError(null);
    doneRef.current = false;
    for (const layer of failedLayers) {
      try {
        await serverFetch(`/api/layers/${encodeURIComponent(layer.id)}/provision`, { method: "POST" });
      } catch {
        // Continue retrying remaining layers
      }
    }
    setPollNonce((n) => n + 1);
  }, [failedLayers]);

  const progressPct = totalLayers > 0 ? Math.round((readyCount / totalLayers) * 100) : 0;
  const installComplete = layers.length > 0 && totalLayers > 0 && readyCount >= totalLayers && elapsedMs >= MIN_SHOWCASE_MS;
  const settledWithErrors =
    layers.length > 0 && installingLayers.length === 0 && failedLayers.length > 0 && readyCount + failedLayers.length >= totalLayers;
  doneRef.current = installComplete || settledWithErrors;

  useEffect(() => {
    if (settledWithErrors) setShowLayerDetails(true);
  }, [settledWithErrors]);
  const currentSlide = SHOWCASE_SLIDES[slideIndex];
  const activeLayerName =
    installingLayers[0]?.name ??
    displayLayers.find((l) => !isLayerReady(l))?.name ??
    "required tools";

  return (
    <section
      aria-labelledby="orin-installer-title"
      className="flex min-h-full w-full flex-col justify-between bg-[#080A0F] text-slate-100"
      onMouseMove={handlePointerMove}
      onMouseEnter={() => setPaused(true)}
      onMouseLeave={handlePointerLeave}
    >
      {/* Top Bar */}
      <header className="flex items-center justify-between border-b border-white/15 px-6 py-4 sm:px-10">
        <div className="flex items-center gap-3">
          <div className="flex size-8 items-center justify-center rounded-lg border border-amber-300/30 bg-amber-300/10">
            <Layers className="size-4 text-amber-300" aria-hidden="true" />
          </div>
          <div>
            <h1 id="orin-installer-title" tabIndex={-1} className="text-[14px] font-semibold tracking-tight text-white outline-none">
              Setting up ORIN
            </h1>
            <p className="text-[12px] text-slate-400">
              {installComplete
                ? "All tools verified and ready"
                : settledWithErrors
                  ? "Some tools failed to install. Retry below to finish setup."
                  : `Installing ${totalLayers} tools on this computer…`}
            </p>
          </div>
        </div>

        <div className="flex items-center gap-2 rounded-full border border-emerald-400/25 bg-emerald-400/10 px-3 py-1 font-mono text-[11px] text-emerald-300">
          <ShieldCheck className="size-3.5" aria-hidden="true" />
          License Activated
        </div>
      </header>

      {/* Center: Editorial Copy + Interactive 3D Parallax Showcase */}
      <div className="mx-auto grid w-full max-w-[1060px] flex-1 grid-cols-1 items-center gap-8 px-6 py-8 sm:px-10 lg:grid-cols-[1fr_1.35fr]">
        {/* Left: Editorial Feature Story */}
        <div className="space-y-5">
          <p className="font-mono text-[11px] tracking-[0.16em] text-amber-300/90 uppercase">
            {currentSlide.eyebrow}
          </p>
          <h2 className="text-[28px] font-semibold leading-[1.15] tracking-[-0.02em] text-white sm:text-[32px]">
            {currentSlide.title}
          </h2>
          <p className="max-w-[400px] text-[14px] leading-[22px] text-slate-300">
            {currentSlide.subtitle}
          </p>

          <div className="inline-flex items-center gap-3 rounded-xl border border-white/[0.08] bg-white/[0.03] px-4 py-2.5">
            <div>
              <p className="font-mono text-[9.5px] tracking-[0.14em] text-slate-500 uppercase">
                {currentSlide.metricLabel}
              </p>
              <p className="mt-0.5 font-mono text-[14px] font-medium text-amber-200">
                {currentSlide.metricValue}
              </p>
            </div>
          </div>

          {/* Slide controls */}
          <div className="flex items-center gap-3 pt-2">
            <button
              type="button"
              onClick={() => setSlideIndex((i) => (i - 1 + SHOWCASE_SLIDES.length) % SHOWCASE_SLIDES.length)}
              aria-label="Previous preview"
              className="flex size-8 items-center justify-center rounded-lg border border-white/10 bg-white/[0.03] text-slate-300 transition hover:border-white/25 hover:text-white"
            >
              <ChevronLeft className="size-4" />
            </button>
            <div className="flex items-center gap-1.5">
              {SHOWCASE_SLIDES.map((s, idx) => (
                <button
                  key={s.id}
                  type="button"
                  onClick={() => setSlideIndex(idx)}
                  aria-label={`View ${s.title}`}
                  className={cn(
                    "h-1.5 rounded-full transition-[width,background-color] duration-300",
                    idx === slideIndex ? "w-7 bg-amber-300" : "w-1.5 bg-white/20 hover:bg-white/40",
                  )}
                />
              ))}
            </div>
            <button
              type="button"
              onClick={() => setSlideIndex((i) => (i + 1) % SHOWCASE_SLIDES.length)}
              aria-label="Next preview"
              className="flex size-8 items-center justify-center rounded-lg border border-white/10 bg-white/[0.03] text-slate-300 transition hover:border-white/25 hover:text-white"
            >
              <ChevronRight className="size-4" />
            </button>
          </div>
        </div>

        {/* Right: Multi-Depth Mouse-Reactive Parallax Preview */}
        <ParallaxScene slideId={currentSlide.id} tilt={tilt} />
      </div>

      {/* Bottom: Real-Time 16-Layer Installer Progress Dock */}
      <footer className="border-t border-white/15 bg-[#0B0E15] px-6 py-4 sm:px-10">
        <div className="mx-auto max-w-[1060px] space-y-3">
          <div className="flex flex-wrap items-center justify-between gap-3">
            <div className="flex items-center gap-2.5 text-[13px]">
              {installComplete ? (
                <span className="flex size-5 items-center justify-center rounded-full bg-emerald-400/20 text-emerald-300">
                  <Check className="size-3.5" />
                </span>
              ) : settledWithErrors || loadError !== null ? (
                <AlertCircle className="size-4 text-rose-400" aria-hidden="true" />
              ) : (
                <Loader2 className="size-4 animate-spin text-amber-300" aria-hidden="true" />
              )}
              <span className="font-medium text-white">
                {installComplete
                  ? `All ${totalLayers} tools installed and ready`
                  : loadError !== null
                    ? loadError
                    : settledWithErrors
                      ? `${readyCount}/${totalLayers} ready (${failedLayers.length} need retry)`
                      : `Installing ${activeLayerName}…`}
              </span>
              <span className="font-mono text-[12px] text-slate-400">
                ({readyCount}/{totalLayers} · {progressPct}%)
              </span>
            </div>

            <div className="flex items-center gap-2.5">
              <button
                type="button"
                onClick={() => setShowLayerDetails((v) => !v)}
                className="inline-flex items-center gap-1.5 rounded-lg border border-white/10 bg-white/[0.03] px-3 py-1.5 font-mono text-[11px] text-slate-300 transition hover:border-white/20 hover:text-white"
              >
                <Terminal className="size-3.5" />
                {showLayerDetails ? "Hide details" : "View details"}
              </button>

              {loadError !== null ? (
                <button
                  type="button"
                  onClick={retrySetup}
                  className="inline-flex items-center gap-1.5 rounded-lg border border-amber-300/35 bg-amber-300/10 px-3 py-1.5 text-[12px] font-medium text-amber-200 transition hover:bg-amber-300/20"
                >
                  Retry
                </button>
              ) : null}

              {failedLayers.length > 0 ? (
                <button
                  type="button"
                  onClick={() => void retryFailed()}
                  className="inline-flex items-center gap-1.5 rounded-lg border border-amber-300/35 bg-amber-300/10 px-3 py-1.5 text-[12px] font-medium text-amber-200 transition hover:bg-amber-300/20"
                >
                  Retry {failedLayers.length} failed
                </button>
              ) : null}

              {!installComplete && (settledWithErrors || loadError !== null || (elapsedMs >= 30_000 && layers.length === 0)) ? (
                <button
                  type="button"
                  onClick={onComplete}
                  className="inline-flex items-center gap-1.5 rounded-lg border border-white/15 bg-white/[0.04] px-3 py-1.5 text-[12px] font-medium text-slate-200 transition hover:border-white/30 hover:text-white"
                >
                  Continue anyway
                </button>
              ) : null}

              {installComplete ? (
                <button
                  type="button"
                  onClick={onComplete}
                  className="inline-flex items-center gap-2 rounded-lg bg-amber-300 px-4 py-2 text-[13px] font-semibold text-slate-950 transition-colors hover:bg-amber-200"
                >
                  Continue
                  <ArrowRight className="size-4" />
                </button>
              ) : null}
            </div>
          </div>

          {/* Progress Bar */}
          <div className="h-1.5 w-full overflow-hidden rounded-full bg-white/[0.08]">
            <div
              className={cn(
                "h-full rounded-full transition-[width,background-color] duration-500 ease-out",
                installComplete ? "bg-emerald-400" : settledWithErrors || loadError !== null ? "bg-rose-400" : "bg-amber-300",
              )}
              style={{ width: `${Math.max(4, progressPct)}%` }}
            />
          </div>

          {/* Expandable live 16-layer checklist */}
          {showLayerDetails ? (
            <div className="grid max-h-40 grid-cols-2 gap-1.5 overflow-y-auto pt-1 sm:grid-cols-4">
              {displayLayers.map((layer) => {
                const done = isLayerReady(layer);
                const err = !done && layer.error;
                return (
                  <div
                    key={layer.id}
                    title={err ? `${engineDisplayLabel(layer.id, layer.name)}: ${layer.error}` : engineDisplayLabel(layer.id, layer.name)}
                    className={cn(
                      "flex items-center gap-1.5 rounded-md border px-2 py-1 font-mono text-[10.5px]",
                      err
                        ? "border-rose-400/40 bg-rose-500/10"
                        : done
                          ? "border-emerald-400/30 bg-emerald-500/[0.06]"
                          : "border-white/15 bg-white/[0.02]",
                      layer.enabled === false && "opacity-45",
                    )}
                  >
                    {done ? (
                      <Check className="size-3 shrink-0 text-emerald-400" />
                    ) : err ? (
                      <AlertCircle className="size-3 shrink-0 text-rose-400" />
                    ) : layer.installing ? (
                      <Loader2 className="size-3 shrink-0 animate-spin text-amber-300" />
                    ) : (
                      <Circle className="size-2.5 shrink-0 text-slate-600" />
                    )}
                    <span className={cn("truncate", done ? "text-slate-200" : err ? "text-rose-200" : "text-slate-400")}>
                      {engineDisplayLabel(layer.id, layer.name)}
                    </span>
                  </div>
                );
              })}
            </div>
          ) : null}
        </div>
      </footer>
    </section>
  );
}
