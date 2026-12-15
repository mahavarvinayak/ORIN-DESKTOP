import { useId } from "react";

/** The small ORIN mark: a ring, an orbit, one accent star. */
export function OrinGlyph({ className = "" }: { className?: string }) {
  return (
    <svg
      className={className}
      viewBox="0 0 32 32"
      width="32"
      height="32"
      fill="none"
      aria-hidden="true"
      focusable="false"
    >
      <circle cx="16" cy="16" r="12.5" stroke="currentColor" strokeWidth="1.4" />
      <ellipse
        cx="16"
        cy="16"
        rx="13"
        ry="5.4"
        transform="rotate(-28 16 16)"
        stroke="currentColor"
        strokeWidth="1"
        opacity="0.55"
      />
      <circle cx="16" cy="16" r="3.1" fill="currentColor" />
      <circle cx="27.4" cy="9.6" r="1.7" fill="var(--orin-accent, #047857)" />
    </svg>
  );
}

/** The orbital hero mark: three quiet orbits and one accent pass. */
export function OrinOrbit({ className = "" }: { className?: string }) {
  const uid = useId().replace(/[^a-zA-Z0-9_-]/g, "");
  const glow = `orin-glow-${uid}`;
  return (
    <svg
      className={className}
      viewBox="0 0 480 480"
      fill="none"
      aria-hidden="true"
      focusable="false"
    >
      <defs>
        <radialGradient id={glow} cx="0.5" cy="0.5" r="0.5">
          <stop offset="0" stopColor="#047857" stopOpacity="0.16" />
          <stop offset="0.62" stopColor="#047857" stopOpacity="0.04" />
          <stop offset="1" stopColor="#047857" stopOpacity="0" />
        </radialGradient>
      </defs>
      <circle cx="240" cy="240" r="236" fill={`url(#${glow})`} />
      <circle cx="240" cy="240" r="222" stroke="var(--orin-hairline)" strokeWidth="1" strokeDasharray="2 7" />
      <circle cx="240" cy="240" r="170" stroke="var(--orin-hairline)" strokeWidth="1" opacity="0.7" />

      <g className="orin-orbit-spin" style={{ animationDuration: "64s" }}>
        <ellipse cx="240" cy="240" rx="208" ry="92" transform="rotate(-24 240 240)" stroke="var(--orin-hairline-strong)" strokeWidth="1" />
        <circle cx="240" cy="32" r="4" fill="var(--orin-ink)" />
      </g>

      <g className="orin-orbit-spin orin-orbit-spin--reverse" style={{ animationDuration: "88s" }}>
        <ellipse cx="240" cy="240" rx="196" ry="78" transform="rotate(38 240 240)" stroke="var(--orin-hairline-strong)" strokeWidth="1" />
        <circle cx="240" cy="44" r="3" fill="var(--orin-secondary)" />
      </g>

      <g className="orin-orbit-spin" style={{ animationDuration: "52s" }}>
        <ellipse cx="240" cy="240" rx="216" ry="118" transform="rotate(96 240 240)" stroke="var(--orin-accent)" strokeWidth="1" opacity="0.45" />
        <circle cx="240" cy="24" r="5.5" fill="var(--orin-accent)" />
      </g>

      <circle cx="240" cy="240" r="66" fill="var(--orin-ground)" stroke="var(--orin-ink)" strokeWidth="1.2" />
      <circle cx="240" cy="240" r="30" stroke="var(--orin-ink)" strokeWidth="2.4" />
      <circle cx="240" cy="240" r="5" fill="var(--orin-accent)" />
      <path d="M240 174v-14M240 320v-14M174 240h-14M320 240h-14" stroke="var(--orin-hairline-strong)" strokeWidth="1" />
    </svg>
  );
}
