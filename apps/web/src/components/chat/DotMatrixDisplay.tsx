import { memo } from "react";

import { cn } from "~/lib/utils";

const CELL_COLS = 5;
const CELL_ROWS = 7;
const TOTAL_CELLS = 24;
const DOT_SIZE = 2.6;
const DOT_PITCH = 3.5;
const CELL_GAP = 4.5;
const ROW_GAP = 8;

// Standard 5x7 dot-matrix glyphs (5-bit rows, MSB on the left).
const GLYPHS: Readonly<Record<string, readonly number[]>> = {
  " ": [0, 0, 0, 0, 0, 0, 0],
  A: [0b01110, 0b10001, 0b10001, 0b11111, 0b10001, 0b10001, 0b10001],
  B: [0b11110, 0b10001, 0b10001, 0b11110, 0b10001, 0b10001, 0b11110],
  C: [0b01110, 0b10001, 0b10000, 0b10000, 0b10000, 0b10001, 0b01110],
  D: [0b11110, 0b10001, 0b10001, 0b10001, 0b10001, 0b10001, 0b11110],
  E: [0b11111, 0b10000, 0b10000, 0b11110, 0b10000, 0b10000, 0b11111],
  F: [0b11111, 0b10000, 0b10000, 0b11110, 0b10000, 0b10000, 0b10000],
  G: [0b01110, 0b10001, 0b10000, 0b10111, 0b10001, 0b10001, 0b01111],
  H: [0b10001, 0b10001, 0b10001, 0b11111, 0b10001, 0b10001, 0b10001],
  I: [0b01110, 0b00100, 0b00100, 0b00100, 0b00100, 0b00100, 0b01110],
  J: [0b00111, 0b00010, 0b00010, 0b00010, 0b10010, 0b10010, 0b01100],
  K: [0b10001, 0b10010, 0b10100, 0b11000, 0b10100, 0b10010, 0b10001],
  L: [0b10000, 0b10000, 0b10000, 0b10000, 0b10000, 0b10000, 0b11111],
  M: [0b10001, 0b11011, 0b10101, 0b10101, 0b10001, 0b10001, 0b10001],
  N: [0b10001, 0b11001, 0b10101, 0b10011, 0b10001, 0b10001, 0b10001],
  O: [0b01110, 0b10001, 0b10001, 0b10001, 0b10001, 0b10001, 0b01110],
  P: [0b11110, 0b10001, 0b10001, 0b11110, 0b10000, 0b10000, 0b10000],
  Q: [0b01110, 0b10001, 0b10001, 0b10001, 0b10101, 0b10010, 0b01101],
  R: [0b11110, 0b10001, 0b10001, 0b11110, 0b10100, 0b10010, 0b10001],
  S: [0b01111, 0b10000, 0b10000, 0b01110, 0b00001, 0b00001, 0b11110],
  T: [0b11111, 0b00100, 0b00100, 0b00100, 0b00100, 0b00100, 0b00100],
  U: [0b10001, 0b10001, 0b10001, 0b10001, 0b10001, 0b10001, 0b01110],
  V: [0b10001, 0b10001, 0b10001, 0b10001, 0b10001, 0b01010, 0b00100],
  W: [0b10001, 0b10001, 0b10001, 0b10101, 0b10101, 0b11011, 0b10001],
  X: [0b10001, 0b10001, 0b01010, 0b00100, 0b01010, 0b10001, 0b10001],
  Y: [0b10001, 0b10001, 0b01010, 0b00100, 0b00100, 0b00100, 0b00100],
  Z: [0b11111, 0b00001, 0b00010, 0b00100, 0b01000, 0b10000, 0b11111],
  "0": [0b01110, 0b10001, 0b10011, 0b10101, 0b11001, 0b10001, 0b01110],
  "1": [0b00100, 0b01100, 0b00100, 0b00100, 0b00100, 0b00100, 0b01110],
  "2": [0b01110, 0b10001, 0b00001, 0b00110, 0b01000, 0b10000, 0b11111],
  "3": [0b11110, 0b00001, 0b00001, 0b01110, 0b00001, 0b00001, 0b11110],
  "4": [0b00010, 0b00110, 0b01010, 0b10010, 0b11111, 0b00010, 0b00010],
  "5": [0b11111, 0b10000, 0b11110, 0b00001, 0b00001, 0b10001, 0b01110],
  "6": [0b01110, 0b10000, 0b10000, 0b11110, 0b10001, 0b10001, 0b01110],
  "7": [0b11111, 0b00001, 0b00010, 0b00100, 0b01000, 0b01000, 0b01000],
  "8": [0b01110, 0b10001, 0b10001, 0b01110, 0b10001, 0b10001, 0b01110],
  "9": [0b01110, 0b10001, 0b10001, 0b01111, 0b00001, 0b00001, 0b01110],
  ".": [0b00000, 0b00000, 0b00000, 0b00000, 0b00000, 0b01100, 0b01100],
  "-": [0b00000, 0b00000, 0b00000, 0b11111, 0b00000, 0b00000, 0b00000],
  "/": [0b00001, 0b00010, 0b00100, 0b00100, 0b01000, 0b10000, 0b00000],
  ":": [0b00000, 0b00100, 0b00100, 0b00000, 0b00100, 0b00100, 0b00000],
  "·": [0b00000, 0b00000, 0b00000, 0b00100, 0b00000, 0b00000, 0b00000],
  "+": [0b00000, 0b00100, 0b00100, 0b11111, 0b00100, 0b00100, 0b00000],
};

type CellTone = "bright" | "soft" | "unlit";

interface MatrixCell {
  readonly char: string;
  readonly tone: CellTone;
}

function normalizeText(value: string): string {
  return value.trim().toUpperCase();
}

function buildTopRow(modelText: string): readonly MatrixCell[] {
  const chars = Array.from(normalizeText(modelText)).slice(0, TOTAL_CELLS);
  const row: MatrixCell[] = [];
  for (let index = 0; index < TOTAL_CELLS; index += 1) {
    const char = chars[index] ?? " ";
    row.push({ char, tone: char === " " ? "unlit" : "bright" });
  }
  return row;
}

function buildBottomRow(effortText: string, laneText: string): readonly MatrixCell[] {
  const left = Array.from(normalizeText(effortText));
  const right = Array.from(normalizeText(laneText));
  const row: MatrixCell[] = Array.from({ length: TOTAL_CELLS }, () => ({
    char: " ",
    tone: "unlit",
  }));

  const maxLeft = Math.min(left.length, TOTAL_CELLS);
  for (let index = 0; index < maxLeft; index += 1) {
    const char = left[index] ?? " ";
    row[index] = { char, tone: char === " " ? "unlit" : "bright" };
  }

  const minRightStart = maxLeft > 0 ? Math.min(TOTAL_CELLS, maxLeft + 1) : 0;
  const availableRight = TOTAL_CELLS - minRightStart;
  const clippedRight = right.slice(0, availableRight);
  const rightStart = TOTAL_CELLS - clippedRight.length;
  for (let offset = 0; offset < clippedRight.length; offset += 1) {
    const char = clippedRight[offset] ?? " ";
    row[rightStart + offset] = { char, tone: char === " " ? "unlit" : "soft" };
  }
  return row;
}

const CELL_WIDTH = (CELL_COLS - 1) * DOT_PITCH + DOT_SIZE;
const CELL_HEIGHT = (CELL_ROWS - 1) * DOT_PITCH + DOT_SIZE;
const VIEWBOX_WIDTH = TOTAL_CELLS * CELL_WIDTH + (TOTAL_CELLS - 1) * CELL_GAP;
const VIEWBOX_HEIGHT = CELL_HEIGHT * 2 + ROW_GAP;

export const DotMatrixDisplay = memo(function DotMatrixDisplay(props: {
  readonly model: string;
  readonly effort: string;
  readonly lane: string;
  readonly className?: string;
}) {
  const rows: readonly (readonly MatrixCell[])[] = [
    buildTopRow(props.model),
    buildBottomRow(props.effort, props.lane),
  ];

  const unlitRects: string[] = [];
  const brightRects: string[] = [];
  const softRects: string[] = [];

  for (let rowIndex = 0; rowIndex < rows.length; rowIndex += 1) {
    const cells = rows[rowIndex];
    if (!cells) continue;
    const baseY = rowIndex * (CELL_HEIGHT + ROW_GAP);
    for (let cellIndex = 0; cellIndex < cells.length; cellIndex += 1) {
      const cell = cells[cellIndex];
      if (!cell) continue;
      const baseX = cellIndex * (CELL_WIDTH + CELL_GAP);
      const bitmap = GLYPHS[cell.char] ?? GLYPHS[" "];
      for (let py = 0; py < CELL_ROWS; py += 1) {
        const bits = bitmap?.[py] ?? 0;
        const y = baseY + py * DOT_PITCH;
        for (let px = 0; px < CELL_COLS; px += 1) {
          const lit = ((bits >> (CELL_COLS - 1 - px)) & 1) === 1;
          const x = baseX + px * DOT_PITCH;
          const rect = `M${x} ${y}h${DOT_SIZE}v${DOT_SIZE}h-${DOT_SIZE}z`;
          if (lit && cell.tone === "bright") {
            brightRects.push(rect);
          } else if (lit && cell.tone === "soft") {
            softRects.push(rect);
          } else {
            unlitRects.push(rect);
          }
        }
      }
    }
  }

  return (
    <div
      data-dot-matrix-display="true"
      className={cn(
        "rounded-xl border border-border/80 bg-muted/70 px-3.5 py-3 shadow-inner dark:bg-background/95",
        props.className,
      )}
    >
      <svg
        viewBox={`0 0 ${VIEWBOX_WIDTH} ${VIEWBOX_HEIGHT}`}
        className="block h-auto w-full"
        aria-hidden="true"
        shapeRendering="crispEdges"
      >
        <path d={unlitRects.join("")} fill="currentColor" className="text-foreground/10" />
        {softRects.length > 0 ? (
          <path d={softRects.join("")} fill="currentColor" className="text-primary/50" />
        ) : null}
        {brightRects.length > 0 ? (
          <path d={brightRects.join("")} fill="currentColor" className="text-primary" />
        ) : null}
      </svg>
    </div>
  );
});
