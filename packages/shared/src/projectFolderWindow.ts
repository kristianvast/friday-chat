// @effect-diagnostics globalDate:off -- Folder windows are calendar days in the viewer's zone, counted from wall-clock "now".
const FOLDER_WINDOW_DAYS = [0, 0, 2, 4, 7, 30] as const;
const FOLDER_TODAY_PREVIEW_COUNT = 10;

export type FolderNextWindowDays = 0 | 2 | 4 | 7 | 30 | "all";

function folderWindowStart(step: number, nowMs: number): number | null {
  const days = FOLDER_WINDOW_DAYS[step];
  if (days === undefined) return null;
  const start = new Date(nowMs);
  start.setHours(0, 0, 0, 0);
  if (days > 0) start.setDate(start.getDate() - (days - 1));
  return start.getTime();
}

export interface ProjectFolderWindowResult<T> {
  readonly visible: ReadonlyArray<T>;
  readonly hiddenCount: number;
  readonly nextStep: number;
  readonly nextWindowDays: FolderNextWindowDays | null;
  readonly canShowLess: boolean;
}

export function applyProjectFolderWindow<T>(
  items: ReadonlyArray<T>,
  options: {
    readonly requestedStep: number;
    readonly nowMs: number;
    readonly getUpdatedAtMs: (item: T) => number;
    readonly getKey: (item: T) => string;
    readonly alwaysIncludeKey?: string | null;
  },
): ProjectFolderWindowResult<T> {
  const requested = Math.max(0, options.requestedStep);
  const since = folderWindowStart(requested, options.nowMs);
  const inDays = (item: T) => since === null || options.getUpdatedAtMs(item) >= since;
  const today = items.filter(inDays);
  const step = requested === 0 && today.length <= FOLDER_TODAY_PREVIEW_COUNT ? 1 : requested;
  const preview =
    step === 0
      ? new Set(
          [...today]
            .sort((a, b) => options.getUpdatedAtMs(b) - options.getUpdatedAtMs(a))
            .slice(0, FOLDER_TODAY_PREVIEW_COUNT)
            .map(options.getKey),
        )
      : null;
  const inWindow = (item: T) =>
    inDays(item) && (preview === null || preview.has(options.getKey(item)));
  const visible: T[] = [];
  let hiddenCount = 0;
  for (const item of items) {
    if (
      inWindow(item) ||
      (options.alwaysIncludeKey != null && options.getKey(item) === options.alwaysIncludeKey)
    ) {
      visible.push(item);
    } else {
      hiddenCount += 1;
    }
  }
  return {
    visible,
    hiddenCount,
    nextStep: step + 1,
    nextWindowDays: hiddenCount === 0 ? null : (FOLDER_WINDOW_DAYS[step + 1] ?? "all"),
    canShowLess: requested > 0,
  };
}
