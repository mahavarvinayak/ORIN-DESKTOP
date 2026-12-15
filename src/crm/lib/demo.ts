/**
 * Development preview: with `?demo` in the URL, an empty API answer falls back
 * to the sample rows in `fixtures.ts` so the pages can be designed offline.
 * Real data always wins.
 */
export function demoRequested(): boolean {
  if (typeof window === "undefined") return false;
  return new URLSearchParams(window.location.search).has("demo");
}

export function withDemoFallback<T>(
  items: readonly T[],
  fallback: readonly T[],
  demo: boolean = demoRequested(),
): readonly T[] {
  return demo && items.length === 0 ? fallback : items;
}
