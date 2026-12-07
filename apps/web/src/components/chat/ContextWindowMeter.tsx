import type { ContextWindowSnapshot } from "@t3tools/client-runtime/state/context-window";
import { useGT } from "gt-react";
import { Minimize2Icon } from "lucide-react";
import { useState } from "react";

import { formatContextWindowTokens } from "../../lib/contextWindow";
import { Button } from "../ui/button";
import { Popover, PopoverPopup, PopoverTrigger } from "../ui/popover";
import { composerFloatingLayerProps } from "./composerEventScope";
import { ThreadDetailsContext } from "./ThreadDetailsUsage";

const RADIUS = 9.75;
const CIRCUMFERENCE = 2 * Math.PI * RADIUS;

/** A ring beside send that fills as the thread's context fills; hover shows tokens against the limit. */
export function ContextWindowMeter(props: {
  usage: ContextWindowSnapshot;
  onCompact: () => void;
  compactDisabled: boolean;
}) {
  const gt = useGT();
  const [open, setOpen] = useState(false);
  const { usage } = props;
  const used =
    usage.maxTokens != null && usage.usedPercentage !== null
      ? Math.max(0, Math.min(100, usage.usedPercentage))
      : null;
  const stroke =
    used !== null && used >= 90
      ? "var(--color-error)"
      : "color-mix(in oklab, var(--color-muted-foreground) 72%, transparent)";
  const usedTokens = formatContextWindowTokens(usage.usedTokens);

  return (
    <Popover open={open} onOpenChange={setOpen}>
      <PopoverTrigger
        openOnHover
        delay={150}
        closeDelay={150}
        render={
          <Button
            size="icon-sm"
            variant="ghost-muted"
            className="size-7"
            aria-label={
              used !== null
                ? gt("Context: {used}% used", { used: Math.round(used) })
                : gt("Context: {usedTokens} tokens used", { usedTokens })
            }
          >
            <svg viewBox="0 0 24 24" className="-rotate-90 size-5" aria-hidden="true">
              <circle
                cx="12"
                cy="12"
                r={RADIUS}
                fill="none"
                className="stroke-muted-foreground/24"
                strokeWidth="3"
              />
              <circle
                cx="12"
                cy="12"
                r={RADIUS}
                fill="none"
                stroke={stroke}
                strokeWidth="3"
                strokeLinecap="round"
                strokeDasharray={CIRCUMFERENCE}
                strokeDashoffset={CIRCUMFERENCE * (1 - (used ?? 0) / 100)}
                className="transition-[stroke-dashoffset,stroke] duration-500 ease-out motion-reduce:transition-none"
              />
            </svg>
          </Button>
        }
      />
      <PopoverPopup
        {...composerFloatingLayerProps}
        side="top"
        align="end"
        padding="none"
        width="sm"
      >
        <div className="flex flex-col gap-2 py-2">
          <ThreadDetailsContext usage={usage} />
          <div className="px-2.5">
            <Button
              size="xs"
              variant="outline"
              className="w-full justify-center"
              disabled={props.compactDisabled}
              onClick={() => {
                setOpen(false);
                props.onCompact();
              }}
            >
              <Minimize2Icon aria-hidden="true" />
              {gt("Compact context")}
            </Button>
          </div>
        </div>
      </PopoverPopup>
    </Popover>
  );
}
