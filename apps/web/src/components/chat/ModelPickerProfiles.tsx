import { AsyncResult } from "effect/reactivity";
import { T, useGT } from "gt-react";
import { CheckIcon } from "lucide-react";
import { useState } from "react";

import { fridayApi } from "../../lib/fridayApi";
import { errorMessage, useFridayRead } from "../settings/friday/fridayShared";
import { toastManager } from "../ui/toast";

const DEFAULT_LANE = "daily-normal";

export function ModelPickerProfiles(props: { onPick: () => void }) {
  const gt = useGT();
  const [picked, setPicked] = useState<string | null>(null);
  const [routing] = useFridayRead("model-picker-profiles", () => fridayApi.getModelRouting());
  const loaded = AsyncResult.isSuccess(routing) ? routing.value : null;
  const builtIn = [
    { id: "daily-normal", label: gt("Daily · Normal") },
    { id: "daily-heavy", label: gt("Daily · Heavy") },
    { id: "geeky-normal", label: gt("Obsessive · Normal") },
    { id: "geeky-heavy", label: gt("Obsessive · Heavy") },
  ];
  const lanes = [
    ...builtIn,
    ...Object.keys(loaded?.profiles ?? {})
      .filter((id) => !builtIn.some((lane) => lane.id === id))
      .map((id) => ({ id, label: id })),
  ];
  const active = picked ?? loaded?.activeProfile ?? DEFAULT_LANE;

  const pick = async (id: string) => {
    setPicked(id);
    try {
      await fridayApi.saveModelRouting({ activeProfile: id });
      props.onPick();
    } catch (error) {
      setPicked(null);
      toastManager.add({
        type: "error",
        title: gt("Could not save the lane"),
        description: errorMessage(error, gt("Save failed.")),
      });
    }
  };

  return (
    <div
      data-model-picker-profiles
      role="radiogroup"
      aria-label={gt("Lanes")}
      className="flex w-screen max-w-128 flex-col gap-0.5 bg-muted/40 p-1.5"
    >
      {lanes.map((lane) => (
        <button
          key={lane.id}
          type="button"
          role="radio"
          aria-checked={lane.id === active}
          onClick={() => void pick(lane.id)}
          className="flex items-center justify-between rounded-md px-2.5 py-2 text-left text-sm text-foreground hover:bg-accent focus-visible:bg-accent focus-visible:outline-none aria-checked:font-medium"
        >
          <span className="truncate">{lane.label}</span>
          {lane.id === active ? <CheckIcon aria-hidden className="size-4 shrink-0" /> : null}
        </button>
      ))}
      <p className="px-2.5 pt-1.5 pb-1 text-xs text-muted-foreground">
        <T>omo picks the model from this lane when a Complex thread starts.</T>
      </p>
    </div>
  );
}
