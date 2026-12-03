import { isObject, object } from "./fridayFiles.ts";

export interface CodexBarConfigProvider {
  readonly id: string;
  readonly enabled: boolean;
  readonly source?: string;
  readonly accountLabels?: readonly string[];
}

export interface CodexBarRateWindow {
  readonly id: string;
  readonly label: string;
  readonly usedPercent: number;
  readonly windowMinutes?: number;
  readonly resetsAt?: string;
  readonly resetDescription?: string;
  readonly paceSummary?: string;
  readonly willLastToReset?: boolean;
}

export interface CodexBarProviderUsage {
  readonly provider: string;
  readonly source?: string;
  readonly account?: string;
  readonly plan?: string;
  readonly updatedAt?: string;
  readonly windows: readonly CodexBarRateWindow[];
  readonly error?: string;
}

export interface CodexBarOverview {
  readonly installed: boolean;
  readonly binaryPath: string | null;
  readonly configPath: string;
  readonly configExists: boolean;
  readonly providers: readonly CodexBarConfigProvider[];
  readonly usage: readonly CodexBarProviderUsage[];
  readonly usageError: string | null;
  readonly fetchedAt: string;
}

export const nonEmptyText = (value: unknown): string | undefined =>
  typeof value === "string" && value.trim().length > 0 ? value.trim() : undefined;

const finiteNumber = (value: unknown): number | undefined =>
  typeof value === "number" && Number.isFinite(value) ? value : undefined;

export function projectConfigProviders(
  raw: Record<string, unknown>,
): readonly CodexBarConfigProvider[] {
  const list = Array.isArray(raw["providers"]) ? raw["providers"] : [];
  return list.flatMap((entry) => {
    const record = object(entry);
    const id = nonEmptyText(record["id"]);
    if (!id) return [];
    const enabled = record["enabled"] === true;
    const source = nonEmptyText(record["source"]);
    const tokenAccounts = object(record["tokenAccounts"]);
    const rawAccounts = Array.isArray(tokenAccounts["accounts"]) ? tokenAccounts["accounts"] : [];
    const accountLabels = rawAccounts.flatMap((item) => {
      const label = nonEmptyText(object(item)["label"]);
      return label ? [label] : [];
    });
    return [
      {
        id,
        enabled,
        ...(source ? { source } : {}),
        ...(accountLabels.length > 0 ? { accountLabels } : {}),
      },
    ];
  });
}

function projectWindow(
  id: string,
  label: string,
  rawWindow: unknown,
  rawPace?: unknown,
): CodexBarRateWindow | null {
  if (!isObject(rawWindow)) return null;
  const usedPercent = finiteNumber(rawWindow["usedPercent"]);
  if (usedPercent === undefined) return null;
  const windowMinutes = finiteNumber(rawWindow["windowMinutes"]);
  const resetsAt = nonEmptyText(rawWindow["resetsAt"]);
  const resetDescription = nonEmptyText(rawWindow["resetDescription"]);
  const pace = object(rawPace);
  const paceSummary = nonEmptyText(pace["summary"]);
  const willLastToReset =
    typeof pace["willLastToReset"] === "boolean" ? pace["willLastToReset"] : undefined;
  return {
    id,
    label,
    usedPercent,
    ...(windowMinutes !== undefined ? { windowMinutes } : {}),
    ...(resetsAt ? { resetsAt } : {}),
    ...(resetDescription ? { resetDescription } : {}),
    ...(paceSummary ? { paceSummary } : {}),
    ...(willLastToReset !== undefined ? { willLastToReset } : {}),
  };
}

export function projectUsageList(parsed: unknown): readonly CodexBarProviderUsage[] {
  const list = Array.isArray(parsed) ? parsed : [parsed];
  return list.flatMap((raw) => {
    const entry = object(raw);
    const provider = nonEmptyText(entry["provider"]);
    if (!provider) return [];

    const usage = object(entry["usage"]);
    const identity = object(usage["identity"]);
    const planObservation = object(usage["planObservation"]);
    const labels = object(entry["rateWindowLabels"]);
    const pace = object(entry["pace"]);

    const windows: CodexBarRateWindow[] = [];
    const slots = [
      ["primary", nonEmptyText(labels["primary"]) ?? "Session"],
      ["secondary", nonEmptyText(labels["secondary"]) ?? "Weekly"],
      ["tertiary", nonEmptyText(labels["tertiary"]) ?? "Monthly"],
    ] as const;
    for (const [slot, defaultLabel] of slots) {
      const projected = projectWindow(slot, defaultLabel, usage[slot], pace[slot]);
      if (projected) windows.push(projected);
    }

    const extras = Array.isArray(usage["extraRateWindows"]) ? usage["extraRateWindows"] : [];
    for (const extra of extras) {
      const item = object(extra);
      const id = nonEmptyText(item["id"]) ?? `extra-${windows.length}`;
      const title = nonEmptyText(item["title"]) ?? id;
      const projected = projectWindow(id, title, item["window"]);
      if (projected) windows.push(projected);
    }

    const source = nonEmptyText(entry["source"]);
    const account =
      nonEmptyText(entry["account"]) ??
      nonEmptyText(usage["accountEmail"]) ??
      nonEmptyText(identity["accountEmail"]);
    const plan =
      nonEmptyText(usage["loginMethod"]) ??
      nonEmptyText(identity["loginMethod"]) ??
      nonEmptyText(planObservation["rawPlan"]);
    const updatedAt = nonEmptyText(usage["updatedAt"]);
    const rawError = entry["error"];
    const error =
      nonEmptyText(rawError) ??
      (isObject(rawError) ? nonEmptyText(rawError["message"]) : undefined);

    return [
      {
        provider,
        ...(source ? { source } : {}),
        ...(account ? { account } : {}),
        ...(plan ? { plan } : {}),
        ...(updatedAt ? { updatedAt } : {}),
        windows,
        ...(error ? { error } : {}),
      },
    ];
  });
}
