import { useId } from "react";

import { cn } from "../../lib/utils";

export interface FridayBrandMarkProps {
  readonly showWordmark?: boolean;
  readonly onBackdrop?: boolean;
  readonly size?: "sm" | "md";
  readonly className?: string;
}

export function FridayBrandMark({
  showWordmark = false,
  onBackdrop = false,
  size = "md",
  className,
}: FridayBrandMarkProps) {
  const glowId = useId();
  const dimensions = size === "sm" ? "h-4.5 w-6" : "h-5 w-7";

  return (
    <span className={cn("inline-flex min-w-0 items-center gap-2", className)}>
      <svg
        viewBox="0 0 28 20"
        fill="none"
        aria-hidden="true"
        className={cn(dimensions, "shrink-0")}
      >
        <defs>
          <filter id={glowId} x="-45%" y="-45%" width="190%" height="190%">
            <feGaussianBlur stdDeviation="1.15" result="blur" />
            <feMerge>
              <feMergeNode in="blur" />
              <feMergeNode in="SourceGraphic" />
            </feMerge>
          </filter>
        </defs>
        <rect
          x="0.75"
          y="0.75"
          width="26.5"
          height="18.5"
          rx="6.25"
          className={
            onBackdrop
              ? "fill-black/75 stroke-white/25"
              : "fill-foreground stroke-primary/35 dark:fill-background dark:stroke-primary/45"
          }
          strokeWidth="1.25"
        />
        <g filter={`url(#${glowId})`} className="text-primary">
          <rect x="8.2" y="5.7" width="4.1" height="8.6" rx="2.05" fill="currentColor" />
          <rect x="15.7" y="4.9" width="4.1" height="8.2" rx="2.05" fill="currentColor" />
        </g>
      </svg>
      {showWordmark ? (
        <span
          className={cn(
            "truncate text-sm font-semibold tracking-tight",
            onBackdrop ? "text-white" : "text-foreground",
          )}
        >
          {/* oxlint-disable-next-line t3code/no-untranslated-copy -- product wordmark */}
          {"Friday"}
        </span>
      ) : null}
    </span>
  );
}
