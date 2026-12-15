/**
 * Shared class recipes for the CRM slice. One place for motion, focus and
 * surface tokens so every CRM screen moves and focuses the same way.
 */

/** The app's spring-like easing for anything that moves rather than fades. */
export const EASE_SPRING = "ease-[cubic-bezier(0.22,1,0.36,1)]";

/** 120ms colour and opacity, the app's hover timing. */
export const MOTION_HOVER = `transition-[background-color,border-color,color,opacity] duration-[120ms] ${EASE_SPRING} motion-reduce:transition-none`;

/** A keyboard ring on a rounded control. */
export const FOCUS_RING =
  "focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-focus";

/** A keyboard ring inside an edge that would clip an outer ring. */
export const FOCUS_RING_INSET =
  "focus-visible:outline-2 focus-visible:outline-offset-[-2px] focus-visible:outline-focus";

/** A flat card: hairline border, no shadow. */
export const SURFACE = "rounded-xl border border-hairline bg-card";

/** A quiet pill for tags and channels. */
export const TAG =
  "inline-flex items-center rounded-full border border-hairline bg-ink/[0.04] px-2 py-0.5 text-[11px] leading-4 text-ink-secondary";

/** Numbers that change in place keep their width. */
export const NUMERIC = "tabular-nums";
