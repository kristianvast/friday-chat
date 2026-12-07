import { useId } from "react";

import { cn } from "../../lib/utils";

const EYES = [
  "............####...",
  "...........######..",
  "..####.....###...#.",
  ".######....###...#.",
  ".####..#..####...##",
  ".###...#..#####..##",
  "####...#...########",
  "#####..##..########",
  ".########..########",
  ".########...#######",
  ".########...######.",
  ".########....####..",
  "..######...........",
  "...#####...........",
  ".....#.............",
];

const DOTS = EYES.flatMap((row, y) =>
  [...row].flatMap((cell, x) => (cell === "#" ? [{ x: x + 0.5, y: y + 0.5 }] : [])),
);

export interface FridayBrandMarkProps {
  readonly showWordmark?: boolean;
  readonly size?: "sm" | "md";
  readonly className?: string;
}

export function FridayBrandMark({
  showWordmark = false,
  size = "md",
  className,
}: FridayBrandMarkProps) {
  const glowId = useId();
  const dimensions = size === "sm" ? "h-4.5 w-6" : "h-5 w-7";

  return (
    <span className={cn("inline-flex min-w-0 items-center gap-2", className)}>
      <svg
        viewBox="-1 -1 21 17"
        fill="none"
        aria-hidden="true"
        className={cn(dimensions, "shrink-0")}
      >
        <defs>
          <filter id={glowId} x="-30%" y="-30%" width="160%" height="160%">
            <feGaussianBlur stdDeviation="0.6" result="blur" />
            <feMerge>
              <feMergeNode in="blur" />
              <feMergeNode in="SourceGraphic" />
            </feMerge>
          </filter>
        </defs>
        <g filter={`url(#${glowId})`} className="text-primary" fill="currentColor">
          {DOTS.map(({ x, y }) => (
            <circle key={`${x}-${y}`} cx={x} cy={y} r="0.42" />
          ))}
        </g>
      </svg>
      {showWordmark ? (
        <span className="truncate text-sm font-semibold tracking-tight text-foreground">
          {"Friday"}
        </span>
      ) : null}
    </span>
  );
}
