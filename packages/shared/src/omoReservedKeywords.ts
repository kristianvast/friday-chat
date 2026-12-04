// omo's reserved prompt keyword matcher (engine 5.1.92, `findReservedKeywordRuns`), kept identical
// so a painted keyword is one the engine arms: not inside identifiers, paths, URLs, code, quotes,
// block quotes, relayed headers or "do not use ulw" sentences.

const SEGMENT_END = String.raw`(?![-_.]?[A-Za-z0-9])`;
const NOT_AFTER_IDENTIFIER = String.raw`(?<![A-Za-z0-9][-_.]|[/\\])`;
const NOT_BEFORE_PATH = String.raw`(?![-_.]?[A-Za-z0-9]*[/\\])`;
const NOT_INTO_IDENTIFIER = String.raw`(?![-_](?!(?:loop|plan|research|execute|mass)${SEGMENT_END})[A-Za-z0-9]|\.[A-Za-z0-9])`;
const MASS_ULW_ALIAS = String.raw`(?:mass[\s-]*ulw|ulw[\s-]*mass|mulw|meth)`;

const keywordPattern = (body: string) =>
  new RegExp(
    String.raw`${NOT_AFTER_IDENTIFIER}\b${body}\b${NOT_INTO_IDENTIFIER}${NOT_BEFORE_PATH}`,
    "gi",
  );

const RESERVED_KEYWORD_PATTERNS = [
  keywordPattern("(?:ultrawork|ulw)"),
  keywordPattern(MASS_ULW_ALIAS),
  keywordPattern(String.raw`ulw[\s-]*plan`),
  keywordPattern(String.raw`ulw[\s-]*loop`),
  keywordPattern(String.raw`(?:ulw|${MASS_ULW_ALIAS})[\s-]*research`),
];

const RESERVED_KEYWORD_STEM = /ulw|ultrawork|mulw|meth/i;
const INJECTED_BLOCK =
  /<(omo-[a-z0-9-]+-pointer|ultrawork-mode|omo-ultrawork-reminder)>[\s\S]*?<\/\1>/gi;
const INLINE_CODE = /(?<!`)(`+)(?!`)[\s\S]*?(?<!`)\1(?!`)/g;
const RELAY_HEADER =
  /^\s*(?:\[(?:[A-Z][A-Z0-9_-]{2,}|[\w.-]+ -> [\w.-]+)\]|[A-Z][\w.-]{0,30} \([^()\s]{1,40}\)(?:, | to )[\w.-]{1,40}:)/;
const BLOCK_QUOTE_LINE = /^ {0,3}>[^\n]*/gm;
const DOUBLE_QUOTED = /"[^"\n]*"|\u201C[^\u201D\n]*\u201D/g;
const URL_SPAN = /(?<![a-z0-9+.-])[a-z][a-z0-9+.-]*:\/\/[^\s<>"'`]+/gi;
const NEGATED_INVOCATION =
  /\b(?:do\s+not|don['\u2019]t|dont|never)\s+(?:load|use|run|invoke|start|trigger|arm|enable)\b[^.;:!?\n]*?(?=[.;:!?\n]|\s(?:but|then|instead|however)\b|\s[\u2014\u2013-]\s|$)/gi;

const maskRegion = (region: string) => region.replace(/[^\r\n]/g, "\u0000");

function maskQuotedRegions(text: string): string {
  if (RELAY_HEADER.test(text)) return maskRegion(text);
  let visible = text.replace(INJECTED_BLOCK, maskRegion);
  const fenceStart = /^ {0,3}(`{3,}|~{3,})[^\n]*(?:\n|$)/gm;
  for (
    let opening = fenceStart.exec(visible);
    opening !== null;
    opening = fenceStart.exec(visible)
  ) {
    const fence = opening[1] ?? "```";
    const fenceEnd = new RegExp(`^ {0,3}${fence[0]}{${fence.length},}[ \\t]*\\r?$`, "gm");
    fenceEnd.lastIndex = fenceStart.lastIndex;
    const end = fenceEnd.exec(visible) === null ? visible.length : fenceEnd.lastIndex;
    visible =
      visible.slice(0, opening.index) +
      maskRegion(visible.slice(opening.index, end)) +
      visible.slice(end);
    fenceStart.lastIndex = end;
  }
  return visible
    .replace(INLINE_CODE, maskRegion)
    .replace(BLOCK_QUOTE_LINE, maskRegion)
    .replace(DOUBLE_QUOTED, maskRegion)
    .replace(URL_SPAN, maskRegion)
    .replace(NEGATED_INVOCATION, maskRegion);
}

export interface ReservedKeywordRun {
  readonly start: number;
  readonly end: number;
}

/** The merged ranges of `text` that omo arms as reserved keywords (`ulw`, `mass ulw`, `ulw plan`...). */
export function findReservedKeywordRuns(text: string): ReservedKeywordRun[] {
  if (!RESERVED_KEYWORD_STEM.test(text)) return [];
  const visible = maskQuotedRegions(text);
  const spans: Array<{ start: number; end: number }> = [];
  for (const pattern of RESERVED_KEYWORD_PATTERNS) {
    for (const match of visible.matchAll(pattern)) {
      spans.push({ start: match.index, end: match.index + match[0].length });
    }
  }
  spans.sort((left, right) => left.start - right.start || right.end - left.end);
  const runs: Array<{ start: number; end: number }> = [];
  for (const span of spans) {
    const previous = runs.at(-1);
    if (previous !== undefined && span.start <= previous.end) {
      previous.end = Math.max(previous.end, span.end);
    } else runs.push({ ...span });
  }
  return runs;
}
