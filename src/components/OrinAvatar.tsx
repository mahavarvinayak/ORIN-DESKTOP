import { forwardRef, useEffect, useId, useImperativeHandle, useRef, useState, type CSSProperties, type Ref } from "react";

import type { MausState } from "@/lib/mascot";

import type { CursorAvatarHandle } from "./CursorAvatar";
import { usePrefersReducedMotion } from "./mascot-clock";

/** The four faces the ORIN mark wears. Everything else folds into one of them. */
export type OrinMood = "calm" | "thinking" | "alert" | "happy";

const HAPPY_STATES = new Set<MausState>([
  "happy",
  "excited",
  "laughing",
  "celebrate",
  "playful",
  "proud",
  "curious",
]);

const ALERT_STATES = new Set<MausState>([
  "alerting",
  "angry",
  "scared",
  "suspicious",
  "surprised",
  "notifying",
]);

const THINKING_STATES = new Set<MausState>([
  "thinking",
  "searching",
  "working",
  "orbit",
  "radar",
  "progress",
  "loading",
  "writing",
  "sending",
  "receiving",
]);

export function orinMood(state: MausState): OrinMood {
  if (ALERT_STATES.has(state)) return "alert";
  if (THINKING_STATES.has(state)) return "thinking";
  if (HAPPY_STATES.has(state)) return "happy";
  return "calm";
}

export interface OrinAvatarProps {
  state?: MausState;
  size?: number | string;
  label?: string | null;
  gradient?: [string, string, string];
  eyeColor?: string;
  gaze?: { x?: number; y?: number };
  glance?: { x?: number; y?: number };
  lookAround?: number;
  trackPointer?: boolean;
  showMouth?: boolean;
  mouthStroke?: number;
  animated?: boolean;
  className?: string;
  style?: CSSProperties;
}

const CENTRE = 120;
const DEFAULT_GRADIENT: [string, string, string] = ["#8fd3ff", "#3f7fe6", "#243b8f"];
const POINTER_RADIUS_PX = 260;

/** Eyes as crisp geometry sized to stay legible from 16px to 160px. */
function eyesGeometry(mood: OrinMood, mouthStroke: number) {
  switch (mood) {
    case "thinking":
      return (
        <>
          <circle cx="101" cy="112" r="6.5" />
          <rect x="132" y="108" width="17" height="6" rx="3" transform="rotate(-12 140 111)" />
        </>
      );
    case "alert":
      return (
        <>
          <path d="M95 104 L107 118 L89 118 Z" />
          <path d="M145 104 L133 118 L151 118 Z" />
        </>
      );
    case "happy":
      return (
        <>
          <path d="M90 116 q10 -14 20 0" fill="none" strokeWidth={mouthStroke + 1} strokeLinecap="round" />
          <path d="M130 116 q10 -14 20 0" fill="none" strokeWidth={mouthStroke + 1} strokeLinecap="round" />
        </>
      );
    default:
      return (
        <>
          <rect x="92" y="107" width="18" height="9" rx="4.5" />
          <rect x="130" y="107" width="18" height="9" rx="4.5" />
        </>
      );
  }
}

/** Mouth as separate layer so eyes carry slightly deeper 3D spherical parallax. */
function mouthGeometry(mood: OrinMood, showMouth: boolean, mouthStroke: number) {
  if (!showMouth) return null;
  switch (mood) {
    case "thinking":
      return <path d="M116 139 q9 6 18 0" fill="none" strokeWidth={mouthStroke} strokeLinecap="round" />;
    case "alert":
      return <path d="M120 132 l8 9 l-8 9 l-8 -9 Z" fill="none" strokeWidth={mouthStroke} strokeLinejoin="round" />;
    case "happy":
      return <path d="M108 134 q12 12 24 0" fill="none" strokeWidth={mouthStroke} strokeLinecap="round" />;
    default:
      return <path d="M110 138 h20" fill="none" strokeWidth={mouthStroke} strokeLinecap="round" />;
  }
}

function OrinAvatarComponent(
  {
    state = "idle",
    size = 44,
    label,
    gradient = DEFAULT_GRADIENT,
    eyeColor,
    gaze,
    glance,
    lookAround = 0.5,
    trackPointer = true,
    showMouth = true,
    mouthStroke = 5,
    animated = true,
    className,
    style,
  }: OrinAvatarProps,
  ref: Ref<CursorAvatarHandle>,
) {
  const reactId = useId();
  const uid = `orin${reactId.replace(/[^a-zA-Z0-9]/g, "")}`;
  const reduced = usePrefersReducedMotion();
  const live = animated && !reduced;

  const [blink, setBlink] = useState(false);
  const [spinKey, setSpinKey] = useState(0);
  const [override, setOverride] = useState<OrinMood | null>(null);

  const svgRef = useRef<SVGSVGElement | null>(null);
  const bodyShiftRef = useRef<SVGGElement | null>(null);
  const faceShiftRef = useRef<SVGGElement | null>(null);
  const eyeShiftRef = useRef<SVGGElement | null>(null);
  const blinkTimer = useRef<ReturnType<typeof setTimeout> | null>(null);
  const pointerAt = useRef(0);
  const targetLook = useRef<[number, number]>([0, 0]);
  const currentLook = useRef<[number, number]>([0, 0]);
  const rafId = useRef<number | null>(null);

  const triggerBlink = () => {
    setBlink(true);
    if (blinkTimer.current !== null) clearTimeout(blinkTimer.current);
    blinkTimer.current = setTimeout(() => setBlink(false), 135);
  };

  useEffect(() => {
    setOverride(null);
  }, [state]);

  useEffect(() => () => {
    if (blinkTimer.current !== null) clearTimeout(blinkTimer.current);
  }, []);

  useImperativeHandle(ref, () => ({
    blink: triggerBlink,
    spin: () => setSpinKey((key) => key + 1),
    setExpression: (index: number) => {
      const moods: OrinMood[] = ["calm", "thinking", "alert", "happy"];
      setOverride(moods[((index % moods.length) + moods.length) % moods.length] ?? "calm");
    },
  }), []);

  // Natural idle blinking & subtle active glance rhythm when animated.
  useEffect(() => {
    if (!live || typeof window === "undefined") return;
    let cancelled = false;
    let nextBlink: ReturnType<typeof setTimeout> | null = null;
    const scheduleBlink = () => {
      const delay = 2400 + Math.random() * 2800;
      nextBlink = setTimeout(() => {
        if (cancelled) return;
        triggerBlink();
        scheduleBlink();
      }, delay);
    };
    scheduleBlink();
    return () => {
      cancelled = true;
      if (nextBlink !== null) clearTimeout(nextBlink);
    };
  }, [live]);

  // Smooth 60fps pointer tracking + 3D parallax eye/face motion, idling at 0% CPU once settled.
  useEffect(() => {
    if (!live || typeof window === "undefined") {
      currentLook.current = [0, 0];
      targetLook.current = [0, 0];
      bodyShiftRef.current?.removeAttribute("transform");
      faceShiftRef.current?.removeAttribute("transform");
      eyeShiftRef.current?.removeAttribute("transform");
      return;
    }

    const applyTransform = () => {
      const [lx, ly] = currentLook.current;
      bodyShiftRef.current?.setAttribute("transform", `translate(${(lx * 2.5).toFixed(2)} ${(ly * 2).toFixed(2)})`);
      faceShiftRef.current?.setAttribute("transform", `translate(${(lx * 9.5).toFixed(2)} ${(ly * 7.5).toFixed(2)})`);
      eyeShiftRef.current?.setAttribute("transform", `translate(${(lx * 3.5).toFixed(2)} ${(ly * 2.5).toFixed(2)})`);
    };

    const scheduleStep = () => {
      if (rafId.current !== null) return;
      rafId.current = requestAnimationFrame(step);
    };

    const step = () => {
      rafId.current = null;
      const [tx, ty] = targetLook.current;
      const [cx, cy] = currentLook.current;
      const nx = cx + (tx - cx) * 0.18;
      const ny = cy + (ty - cy) * 0.18;
      if (Math.hypot(tx - nx, ty - ny) < 0.004) {
        currentLook.current = [tx, ty];
        applyTransform();
        return;
      }
      currentLook.current = [nx, ny];
      applyTransform();
      scheduleStep();
    };

    const explicitX = gaze?.x ?? glance?.x;
    const explicitY = gaze?.y ?? glance?.y;
    if (explicitX !== undefined || explicitY !== undefined) {
      targetLook.current = [
        Math.max(-1, Math.min(1, explicitX ?? 0)),
        Math.max(-1, Math.min(1, explicitY ?? 0)),
      ];
      scheduleStep();
    }

    const onPointerMove = (event: PointerEvent) => {
      if (!trackPointer || explicitX !== undefined || explicitY !== undefined) return;
      const el = svgRef.current;
      if (!el) return;
      const rect = el.getBoundingClientRect();
      if (!rect.width || !rect.height) return;
      const dx = (event.clientX - (rect.left + rect.width / 2)) / POINTER_RADIUS_PX;
      const dy = (event.clientY - (rect.top + rect.height / 2)) / POINTER_RADIUS_PX;
      const dist = Math.hypot(dx, dy);
      const scale = dist > 1 ? 1 / dist : 1;
      pointerAt.current = Date.now();
      targetLook.current = [dx * scale, dy * scale];
      scheduleStep();
    };

    const onPointerLeave = () => {
      if (!trackPointer || explicitX !== undefined || explicitY !== undefined) return;
      targetLook.current = [0, 0];
      scheduleStep();
    };

    let wanderTimer: ReturnType<typeof setInterval> | null = null;
    if (lookAround > 0 && explicitX === undefined && explicitY === undefined) {
      wanderTimer = setInterval(() => {
        if (Date.now() - pointerAt.current < 2400) return;
        const spread = Math.min(1, lookAround) * 0.65;
        targetLook.current = Math.random() < 0.35
          ? [0, 0]
          : [(Math.random() * 2 - 1) * spread, (Math.random() * 2 - 1) * spread * 0.7];
        scheduleStep();
      }, 2800);
    }

    window.addEventListener("pointermove", onPointerMove, { passive: true });
    document.addEventListener("pointerleave", onPointerLeave);
    return () => {
      if (rafId.current !== null) {
        cancelAnimationFrame(rafId.current);
        rafId.current = null;
      }
      if (wanderTimer !== null) clearInterval(wanderTimer);
      window.removeEventListener("pointermove", onPointerMove);
      document.removeEventListener("pointerleave", onPointerLeave);
    };
  }, [live, trackPointer, lookAround, gaze?.x, gaze?.y, glance?.x, glance?.y]);

  const mood = override ?? orinMood(state);
  const cut = !eyeColor;
  const ink = eyeColor ?? "black";
  const dimension = typeof size === "number" ? `${size}px` : size;
  const face = (
    <g
      ref={faceShiftRef}
      fill={ink}
      stroke={ink}
      strokeWidth={0}
    >
      <g
        ref={eyeShiftRef}
        transform={blink ? "translate(0 112) scale(1 0.08) translate(0 -112)" : undefined}
      >
        {eyesGeometry(mood, mouthStroke)}
      </g>
      {mouthGeometry(mood, showMouth, mouthStroke)}
    </g>
  );

  return (
    <svg
      ref={svgRef}
      viewBox="0 0 240 240"
      width={dimension}
      height={dimension}
      onPointerEnter={live ? triggerBlink : undefined}
      className={className}
      style={{
        transition: live ? "transform 220ms cubic-bezier(.22,1,.36,1)" : undefined,
        ...style,
      }}
      role={label ? "img" : undefined}
      aria-label={label ?? undefined}
      aria-hidden={label ? undefined : true}
      data-orin-mood={mood}
    >
      <defs>
        <linearGradient id={`${uid}-grad`} x1="0.18" y1="0.08" x2="0.86" y2="0.95">
          <stop offset="0%" stopColor={gradient[0]} />
          <stop offset="52%" stopColor={gradient[1]} />
          <stop offset="100%" stopColor={gradient[2]} />
        </linearGradient>
        <radialGradient id={`${uid}-spec`} cx="34%" cy="27%" r="58%">
          <stop offset="0%" stopColor="#ffffff" stopOpacity="0.58" />
          <stop offset="38%" stopColor="#ffffff" stopOpacity="0.16" />
          <stop offset="100%" stopColor="#ffffff" stopOpacity="0" />
        </radialGradient>
        <radialGradient id={`${uid}-shade`} cx="62%" cy="74%" r="65%">
          <stop offset="45%" stopColor="#050810" stopOpacity="0" />
          <stop offset="82%" stopColor="#050810" stopOpacity="0.22" />
          <stop offset="100%" stopColor="#050810" stopOpacity="0.42" />
        </radialGradient>
        <radialGradient id={`${uid}-shadow`} cx="50%" cy="50%" r="50%">
          <stop offset="0%" stopColor="#050810" stopOpacity="0.28" />
          <stop offset="100%" stopColor="#050810" stopOpacity="0" />
        </radialGradient>
        {cut && (
          <mask id={`${uid}-face`} maskUnits="userSpaceOnUse" x="-40" y="-40" width="320" height="320">
            <rect x="-40" y="-40" width="320" height="320" fill="white" />
            {face}
          </mask>
        )}
      </defs>
      <ellipse cx={CENTRE} cy="194" rx="56" ry="12" fill={`url(#${uid}-shadow)`} />
      <g ref={bodyShiftRef} mask={cut ? `url(#${uid}-face)` : undefined}>
        <ellipse
          cx={CENTRE}
          cy={CENTRE}
          rx="104"
          ry="42"
          transform={`rotate(-24 ${CENTRE} ${CENTRE})`}
          fill="none"
          stroke={`url(#${uid}-grad)`}
          strokeWidth="4.5"
          opacity="0.58"
        />
        <circle cx={CENTRE} cy={CENTRE} r="62" fill={`url(#${uid}-grad)`} />
        <circle cx={CENTRE} cy={CENTRE} r="62" fill={`url(#${uid}-shade)`} />
        <circle cx={CENTRE} cy={CENTRE} r="62" fill={`url(#${uid}-spec)`} />
        <ellipse
          cx="96"
          cy="86"
          rx="22"
          ry="10"
          transform="rotate(-30 96 86)"
          fill="#ffffff"
          opacity="0.24"
        />
        <g key={spinKey} className={animated ? "orin-orbit-spin" : undefined}>
          <circle cx="196" cy="74" r="9.5" fill={`url(#${uid}-grad)`} />
          <circle cx="194" cy="71.5" r="3" fill="#ffffff" opacity="0.45" />
          <circle cx="52" cy="170" r="5.5" fill={`url(#${uid}-grad)`} opacity="0.85" />
        </g>
      </g>
      {!cut && face}
    </svg>
  );
}

export const OrinAvatar = forwardRef(OrinAvatarComponent);
