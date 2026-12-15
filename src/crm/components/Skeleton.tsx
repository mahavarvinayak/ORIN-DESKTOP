import { cn } from "@/lib/cn";

export interface SkeletonProps {
  className?: string;
}

/** A quiet placeholder that holds a row's shape while it loads. */
export function Skeleton({ className }: SkeletonProps) {
  return (
    <span
      aria-hidden="true"
      className={cn(
        "block animate-pulse rounded-md bg-ink/[0.06] motion-reduce:animate-none",
        className,
      )}
    />
  );
}
