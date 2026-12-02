import { T, useGT } from "gt-react";
import { ArrowDownIcon, ArrowUpIcon, PlusIcon, Trash2Icon, XIcon } from "lucide-react";
import { useState } from "react";

import { Button } from "../../ui/button";
import { Input } from "../../ui/input";
import { Select, SelectItem, SelectPopup, SelectTrigger, SelectValue } from "../../ui/select";
import { SettingsRow } from "../settingsLayout";

const NONE_VALUE = "__none__";

function readChain(profile: Readonly<Record<string, unknown>> | undefined): string[] {
  if (!profile) return [];
  const raw = profile["models"];
  return Array.isArray(raw) ? raw.filter((item): item is string => typeof item === "string") : [];
}

export function ModelProfilesRow({
  profiles,
  activeProfile,
  modelOptions,
  onSelectProfile,
  onCreateProfile,
  onDeleteProfile,
  onUpdateChain,
}: {
  readonly profiles: Readonly<Record<string, Readonly<Record<string, unknown>>>>;
  readonly activeProfile: string | null;
  readonly modelOptions: readonly string[];
  readonly onSelectProfile: (name: string | null) => void;
  readonly onCreateProfile: (name: string) => void;
  readonly onDeleteProfile: (name: string) => void;
  readonly onUpdateChain: (profileName: string, nextChain: string[]) => void;
}) {
  const gt = useGT();
  const [newProfileName, setNewProfileName] = useState("");
  const [chainCandidate, setChainCandidate] = useState("");

  const profileNames = Object.keys(profiles).sort((a, b) => a.localeCompare(b));
  const selectedProfile = activeProfile && profiles[activeProfile] ? activeProfile : null;
  const activeChain = selectedProfile ? readChain(profiles[selectedProfile]) : [];

  const moveChainItem = (index: number, delta: -1 | 1) => {
    if (!selectedProfile) return;
    const target = index + delta;
    if (target < 0 || target >= activeChain.length) return;
    const next = [...activeChain];
    const [item] = next.splice(index, 1);
    if (!item) return;
    next.splice(target, 0, item);
    onUpdateChain(selectedProfile, next);
  };

  return (
    <SettingsRow
      title={gt("Model profiles & fallback chain")}
      description={gt("Order fallback models inside named routing profiles.")}
    >
      <div className="mt-2.5 mb-2 space-y-3">
        <div className="flex flex-col gap-2 sm:flex-row sm:items-center">
          <Select
            value={selectedProfile ?? NONE_VALUE}
            onValueChange={(value) =>
              onSelectProfile(!value || value === NONE_VALUE ? null : value)
            }
          >
            <SelectTrigger size="compact" className="sm:w-52" aria-label={gt("Select profile")}>
              <SelectValue>{selectedProfile ?? gt("No profile selected")}</SelectValue>
            </SelectTrigger>
            <SelectPopup>
              <SelectItem value={NONE_VALUE}>
                <T>None</T>
              </SelectItem>
              {profileNames.map((name) => (
                <SelectItem key={name} value={name}>
                  {name}
                </SelectItem>
              ))}
            </SelectPopup>
          </Select>
          {selectedProfile ? (
            <Button
              size="compact"
              variant="ghost-destructive"
              onClick={() => onDeleteProfile(selectedProfile)}
            >
              <Trash2Icon className="size-3.5" aria-hidden />
              <T>Delete profile</T>
            </Button>
          ) : null}
          <div className="flex flex-1 items-center gap-1.5">
            <Input
              size="compact"
              value={newProfileName}
              placeholder={gt("New profile name...")}
              onChange={(event) => setNewProfileName(event.target.value)}
              aria-label={gt("New profile name")}
            />
            <Button
              size="compact"
              variant="outline"
              disabled={newProfileName.trim().length === 0}
              onClick={() => {
                onCreateProfile(newProfileName.trim());
                setNewProfileName("");
              }}
            >
              <PlusIcon className="size-3.5" aria-hidden />
              <T>Create</T>
            </Button>
          </div>
        </div>

        {selectedProfile ? (
          <div className="space-y-2 rounded-lg border border-border/50 bg-background/50 p-2.5">
            {activeChain.length === 0 ? (
              <p className="text-xs text-muted-foreground">
                <T>No models in this fallback chain yet.</T>
              </p>
            ) : (
              <ol className="space-y-1.5">
                {activeChain.map((modelId, index) => {
                  const occurrence = activeChain
                    .slice(0, index)
                    .filter((item) => item === modelId).length;
                  return (
                    <li
                      key={`${modelId}#${occurrence}`}
                      className="flex items-center justify-between gap-2 rounded-md border border-border/40 bg-card/50 px-2.5 py-1.5"
                    >
                      <div className="flex min-w-0 items-center gap-2">
                        <span className="w-5 text-xs text-muted-foreground tabular-nums">
                          {index + 1}.
                        </span>
                        <span className="truncate font-mono text-xs text-foreground">
                          {modelId}
                        </span>
                      </div>
                      <div className="flex shrink-0 items-center gap-1">
                        <Button
                          size="icon-xs"
                          variant="ghost"
                          disabled={index === 0}
                          onClick={() => moveChainItem(index, -1)}
                          aria-label={gt("Move up")}
                        >
                          <ArrowUpIcon className="size-3.5" aria-hidden />
                        </Button>
                        <Button
                          size="icon-xs"
                          variant="ghost"
                          disabled={index === activeChain.length - 1}
                          onClick={() => moveChainItem(index, 1)}
                          aria-label={gt("Move down")}
                        >
                          <ArrowDownIcon className="size-3.5" aria-hidden />
                        </Button>
                        <Button
                          size="icon-xs"
                          variant="ghost-destructive"
                          onClick={() =>
                            onUpdateChain(
                              selectedProfile,
                              activeChain.filter((_, i) => i !== index),
                            )
                          }
                          aria-label={gt("Remove from chain")}
                        >
                          <XIcon className="size-3.5" aria-hidden />
                        </Button>
                      </div>
                    </li>
                  );
                })}
              </ol>
            )}
            <div className="flex flex-col gap-2 pt-1 sm:flex-row sm:items-center">
              <Select
                value={chainCandidate || NONE_VALUE}
                onValueChange={(value) =>
                  setChainCandidate(!value || value === NONE_VALUE ? "" : value)
                }
              >
                <SelectTrigger
                  size="compact"
                  className="sm:flex-1"
                  aria-label={gt("Model to add to fallback chain")}
                >
                  <SelectValue>{chainCandidate || gt("Select model to add...")}</SelectValue>
                </SelectTrigger>
                <SelectPopup>
                  <SelectItem value={NONE_VALUE}>
                    <T>Select model...</T>
                  </SelectItem>
                  {modelOptions.map((option) => (
                    <SelectItem key={option} value={option}>
                      <span className="font-mono text-xs">{option}</span>
                    </SelectItem>
                  ))}
                </SelectPopup>
              </Select>
              <Button
                size="compact"
                variant="outline"
                disabled={!chainCandidate}
                onClick={() => {
                  if (!chainCandidate) return;
                  onUpdateChain(selectedProfile, [...activeChain, chainCandidate]);
                  setChainCandidate("");
                }}
              >
                <PlusIcon className="size-3.5" aria-hidden />
                <T>Add to chain</T>
              </Button>
            </div>
          </div>
        ) : null}
      </div>
    </SettingsRow>
  );
}
