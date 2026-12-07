import { T } from "gt-react";
import { CloudIcon } from "lucide-react";

import { Badge } from "../ui/badge";

export const FRIDAY_CLOUD_PROVIDER_ID = "friday-cloud";

export function FridayCloudCard({ connected }: { readonly connected: boolean }) {
  return (
    <div className="mb-2 rounded-lg border border-border/60 bg-muted/30 px-3 py-2.5">
      <div className="flex items-start gap-3">
        <span className="mt-0.5 flex size-5 shrink-0 items-center justify-center text-muted-foreground">
          <CloudIcon className="size-4" aria-hidden />
        </span>
        <div className="min-w-0 flex-1 space-y-0.5">
          <div className="flex flex-wrap items-center gap-2">
            <span className="text-sm font-medium text-foreground">Friday Cloud</span>
            {connected ? (
              <Badge variant="success" size="sm">
                <T>Connected</T>
              </Badge>
            ) : null}
          </div>
          <p className="text-xs text-muted-foreground">
            <T>
              Included with Friday: Gemini 4 Neon and Gemini 4 Hydrogen, $20 a month for coding.
            </T>
          </p>
          {connected ? null : (
            <p className="pt-0.5 text-xs text-foreground">
              <T>Sign in to Friday to use it.</T>
            </p>
          )}
        </div>
      </div>
    </div>
  );
}
