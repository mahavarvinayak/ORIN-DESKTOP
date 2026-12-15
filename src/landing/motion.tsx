import {
  useCallback,
  useEffect,
  useRef,
  useState,
  type CSSProperties,
  type PointerEvent as ReactPointerEvent,
  type ReactNode,
  type RefObject,
} from "react";

interface RevealStyle extends CSSProperties {
  "--orin-reveal-distance"?: string;
}

export const REDUCED_MOTION_QUERY = "(prefers-reduced-motion: reduce)";

function mediaQuery(query: string): MediaQueryList | null {
  if (typeof window === "undefined" || typeof window.matchMedia !== "function") return null;
  return window.matchMedia(query);
}

/** True while the person asks their system for reduced motion. */
export function useReducedMotion(): boolean {
  const [reduced, setReduced] = useState(() => mediaQuery(REDUCED_MOTION_QUERY)?.matches ?? false);
  useEffect(() => {
    const query = mediaQuery(REDUCED_MOTION_QUERY);
    if (query === null) return;
    const update = () => setReduced(query.matches);
    update();
    query.addEventListener?.("change", update);
    return () => query.removeEventListener?.("change", update);
  }, []);
  return reduced;
}

/** A one-shot in-view signal: true once the element has entered the viewport. */
export function useInView<T extends Element>(rootMargin = "0px 0px -10% 0px"): {
  ref: RefObject<T | null>;
  inView: boolean;
} {
  const ref = useRef<T | null>(null);
  const [inView, setInView] = useState(false);
  useEffect(() => {
    const node = ref.current;
    if (node === null) return;
    if (typeof IntersectionObserver === "undefined") {
      setInView(true);
      return;
    }
    const observer = new IntersectionObserver(
      (entries) => {
        if (!entries.some((entry) => entry.isIntersecting)) return;
        setInView(true);
        observer.disconnect();
      },
      { rootMargin, threshold: 0.12 },
    );
    observer.observe(node);
    return () => observer.disconnect();
  }, [rootMargin]);
  return { ref, inView };
}

export interface RevealProps {
  children: ReactNode;
  className?: string;
  /** Milliseconds of stagger before this block settles in. */
  delay?: number;
  distance?: number;
}

/** whileInView for one block: fades and lifts once, then stays put. */
export function Reveal({ children, className = "", delay = 0, distance = 18 }: RevealProps) {
  const reduced = useReducedMotion();
  const { ref, inView } = useInView<HTMLDivElement>();
  const shown = reduced || inView;
  const style: RevealStyle | undefined =
    shown && !reduced
      ? { transitionDelay: `${delay}ms`, "--orin-reveal-distance": `${distance}px` }
      : undefined;
  return (
    <div
      ref={ref}
      className={`orin-reveal${shown ? " is-revealed" : ""}${className ? ` ${className}` : ""}`}
      style={style}
    >
      {children}
    </div>
  );
}

export interface CountUpProps {
  value: number;
  format?: (value: number) => string;
  duration?: number;
  className?: string;
}

/** Counts to its value when it scrolls in; shows the value at once under reduced motion. */
export function CountUp({ value, format, duration = 900, className }: CountUpProps) {
  const reduced = useReducedMotion();
  const { ref, inView } = useInView<HTMLSpanElement>();
  const [display, setDisplay] = useState(reduced ? value : 0);
  useEffect(() => {
    if (reduced) {
      setDisplay(value);
      return;
    }
    if (!inView) return;
    let frame = 0;
    const start = performance.now();
    const tick = (now: number) => {
      const progress = Math.min(1, (now - start) / duration);
      const eased = 1 - (1 - progress) ** 3;
      setDisplay(value * eased);
      if (progress < 1) frame = requestAnimationFrame(tick);
    };
    frame = requestAnimationFrame(tick);
    return () => cancelAnimationFrame(frame);
  }, [duration, inView, reduced, value]);
  return (
    <span ref={ref} className={className}>
      {format ? format(display) : Math.round(display).toLocaleString("en-US")}
    </span>
  );
}

/** A pointer-following pull of a few pixels, for buttons that feel alive. */
export function useMagnetic<T extends HTMLElement>(strength = 8) {
  const reduced = useReducedMotion();
  const ref = useRef<T | null>(null);
  const onPointerMove = useCallback(
    (event: ReactPointerEvent<T>) => {
      const node = ref.current;
      if (reduced || node === null) return;
      const rect = node.getBoundingClientRect();
      if (rect.width === 0 || rect.height === 0) return;
      const x = (event.clientX - rect.left - rect.width / 2) / (rect.width / 2);
      const y = (event.clientY - rect.top - rect.height / 2) / (rect.height / 2);
      node.style.setProperty("--magnet-x", `${(x * strength).toFixed(2)}px`);
      node.style.setProperty("--magnet-y", `${(y * strength * 0.6).toFixed(2)}px`);
    },
    [reduced, strength],
  );
  const onPointerLeave = useCallback(() => {
    const node = ref.current;
    if (node === null) return;
    node.style.setProperty("--magnet-x", "0px");
    node.style.setProperty("--magnet-y", "0px");
  }, []);
  return { ref, onPointerMove, onPointerLeave };
}

/** Pointer parallax: writes two CSS variables the child transforms read. */
export function useParallax<T extends HTMLElement>(strength = 14) {
  const reduced = useReducedMotion();
  const ref = useRef<T | null>(null);
  const onPointerMove = useCallback(
    (event: ReactPointerEvent<T>) => {
      const node = ref.current;
      if (reduced || node === null) return;
      const rect = node.getBoundingClientRect();
      if (rect.width === 0 || rect.height === 0) return;
      const x = (event.clientX - rect.left - rect.width / 2) / (rect.width / 2);
      const y = (event.clientY - rect.top - rect.height / 2) / (rect.height / 2);
      node.style.setProperty("--parallax-x", `${(x * strength).toFixed(2)}px`);
      node.style.setProperty("--parallax-y", `${(y * strength).toFixed(2)}px`);
    },
    [reduced, strength],
  );
  const onPointerLeave = useCallback(() => {
    const node = ref.current;
    if (node === null) return;
    node.style.setProperty("--parallax-x", "0px");
    node.style.setProperty("--parallax-y", "0px");
  }, []);
  return { ref, onPointerMove, onPointerLeave };
}
