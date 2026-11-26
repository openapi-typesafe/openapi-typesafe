import { urlSecretRanges } from "./free-text-urls.js";
import { ScannedText } from "./scanned-text.js";
import { HIDDEN } from "./url-syntax.js";

/**
 * A YAML parse error (js-yaml's `YAMLException`) shows a code excerpt: the lines around the
 * error, each cut to a window around its column, with ` ... ` where the cut is. A cut can drop
 * the scheme of a URL (` ... aaaa:SECRET@h/y`), so the excerpt can not be read as free text.
 * Each excerpt line is hidden instead where the whole source line holds a URL secret: the window
 * is worked out again as the parser cuts it, and a line that does not come out the same is
 * hidden whole, so a change in the parser's layout can only hide more.
 */

/** Where the parser was: the parsed text, the offset and the line (from 0), and the excerpt. */
export interface ExcerptMark {
  readonly buffer: string;
  readonly position: number;
  readonly line: number;
  readonly snippet: string;
}

/** The parser's layout: the width of an excerpt line, and its indent before the line number. */
const EXCERPT_WIDTH = 79;
const EXCERPT_INDENT = 1;
const LINE_NUMBER_SEPARATOR = " | ";
const LINES_AFTER = 2;
const CUT_START = " ... ";
const CUT_END = " ...";
const SHOWN_TAB = "→";
const TAB = /\t/g;
const LINE_BREAK = /\r?\n|\r|\0/g;
const EXCERPT_LINE = /^( *)(\d+) \| (.*)$/;

/** A source line as the parser splits the text. */
interface SourceLine {
  readonly start: number;
  readonly end: number;
}

/** Whether `value` is a parser mark with a code excerpt. */
export function isExcerptMark(value: unknown): value is ExcerptMark {
  if (typeof value !== "object" || value === null) {
    return false;
  }
  const mark = value as Partial<Record<keyof ExcerptMark, unknown>>;
  return (
    typeof mark.buffer === "string" &&
    typeof mark.position === "number" &&
    typeof mark.line === "number" &&
    typeof mark.snippet === "string"
  );
}

function sourceLinesOf(text: string): SourceLine[] {
  const lines: SourceLine[] = [];
  let start = 0;
  for (const lineBreak of text.matchAll(LINE_BREAK)) {
    lines.push({ start, end: lineBreak.index });
    start = lineBreak.index + lineBreak[0].length;
  }
  lines.push({ start, end: text.length });
  return lines;
}

/** The text of one excerpt line with the parts that hide a URL secret shown as `***`. */
function hiddenWindow(mark: ExcerptMark, line: SourceLine, window: SourceLine): string {
  const lineText = mark.buffer.slice(line.start, line.end);
  let shown = "";
  let shownUpTo = window.start;
  // The ranges are in order and apart, so each one starts at or after the last one shown.
  for (const range of urlSecretRanges(new ScannedText(lineText))) {
    const start = Math.max(line.start + range.start, window.start);
    const end = Math.min(line.start + range.end, window.end);
    if (start <= end) {
      shown += `${mark.buffer.slice(shownUpTo, start)}${HIDDEN}`;
      shownUpTo = end;
    }
  }
  return `${shown}${mark.buffer.slice(shownUpTo, window.end)}`.replace(TAB, SHOWN_TAB);
}

/** The mark and its parsed text split into lines, which every excerpt line reads. */
interface SplitMark {
  readonly mark: ExcerptMark;
  readonly lines: readonly SourceLine[];
}

/** One excerpt line as the parser cuts it, with its secrets hidden, or `***` if it differs. */
function hiddenExcerptLine(split: SplitMark, lineNumber: number, shownText: string): string {
  const { mark, lines } = split;
  const line = lines[lineNumber];
  const markLine = lines[mark.line];
  if (line === undefined || markLine === undefined) {
    return HIDDEN;
  }
  const numberWidth = String(Math.min(mark.line + LINES_AFTER, lines.length - 1)).length;
  const width = EXCERPT_WIDTH - (EXCERPT_INDENT + numberWidth + LINE_NUMBER_SEPARATOR.length);
  const half = Math.floor(width / 2) - 1;
  const position = mark.position - (markLine.start - line.start);
  const isCutAtStart = position - line.start > half;
  const isCutAtEnd = line.end - position > half;
  const window = {
    start: isCutAtStart ? position - half + CUT_START.length : line.start,
    end: isCutAtEnd ? position + half - CUT_END.length : line.end,
  };
  const head = isCutAtStart ? CUT_START : "";
  const tail = isCutAtEnd ? CUT_END : "";
  const text = mark.buffer.slice(window.start, window.end).replace(TAB, SHOWN_TAB);
  if (`${head}${text}${tail}` !== shownText) {
    return HIDDEN;
  }
  return `${head}${hiddenWindow(mark, line, window)}${tail}`;
}

/** The excerpt of the mark with the URL secrets of its lines hidden. */
export function hideExcerptSecrets(mark: ExcerptMark): string {
  const split = { mark, lines: sourceLinesOf(mark.buffer) };
  return mark.snippet
    .split("\n")
    .map((excerptLine) => {
      const match = EXCERPT_LINE.exec(excerptLine);
      if (match === null) {
        return excerptLine;
      }
      const [, indent = "", lineNumber = "", text = ""] = match;
      const shown = hiddenExcerptLine(split, Number(lineNumber) - 1, text);
      return `${indent}${lineNumber}${LINE_NUMBER_SEPARATOR}${shown}`;
    })
    .join("\n");
}
