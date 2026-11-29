import { MigrationBugError } from "../migration-bug.js";
import type { Span } from "../source/span.js";
import { OPENER, type OpenerKind, type StructureIndex } from "./structure-index.js";
import type { DoubleQuotedPart, WordPart } from "./word-parts.js";

/**
 * The parts of a word that the structure index knows where they end: quotes, expansions,
 * substitutions, array lists and holes. Each is built from its opener's recorded end, so no
 * part scans for its close; double quotes are read into their own parts once.
 */

const BACKSLASH = "\\";
const DOLLAR = "$";
/** Inside double quotes a backslash escapes only these characters (POSIX 2.2.3). */
const DOUBLE_QUOTE_ESCAPES: ReadonlySet<string> = new Set(["$", "`", '"', BACKSLASH, "\n"]);
/** Parameters of one character (POSIX 2.5.2) and positional ones of one digit. */
const SPECIAL_PARAMETERS_RE = /[@*#?$!\-0-9]/;
const NAME_START_RE = /[A-Za-z_]/;
const NAME_CHAR_RE = /\w/;

/** The width of each opener and close, as they are written. */
const WIDTHS: Readonly<Partial<Record<OpenerKind, readonly [number, number]>>> = {
  [OPENER.SUBST]: [2, 1],
  [OPENER.PROCESS_SUBST]: [2, 1],
  [OPENER.ARITH]: [3, 2],
  [OPENER.PARAM]: [2, 1],
  [OPENER.BACKQUOTE]: [1, 1],
  [OPENER.SINGLE_QUOTE]: [1, 1],
  [OPENER.ANSI_C_QUOTE]: [2, 1],
  [OPENER.DOUBLE_QUOTE]: [1, 1],
  [OPENER.ARRAY_LIST]: [1, 1],
};

/** The span and body of the piece that opens at `start`, cut at `limit`. */
function pieceOf(index: StructureIndex, start: number, limit: number) {
  const kind = index.kindAt(start);
  const isClosed = index.isClosedAt(start);
  const end = Math.min(index.endAt(start), limit);
  if (end <= start) {
    throw new MigrationBugError(`the piece at ${start} has no end after it`);
  }
  const [open, close] = WIDTHS[kind] ?? [0, 0];
  // `$"…"` opens with two characters.
  const opening = kind === OPENER.DOUBLE_QUOTE && index.text[start] === DOLLAR ? 2 : open;
  const bodyEnd = Math.max(start + opening, isClosed ? end - close : end);
  return { kind, isClosed, span: { start, end }, body: { start: start + opening, end: bodyEnd } };
}

/** The end of a parameter written without braces at `start` (a `$`), or undefined. */
export function simpleParameterEnd(text: string, start: number, limit: number): number | undefined {
  const first = text[start + 1] ?? "";
  if (start + 1 >= limit) {
    return undefined;
  }
  if (!NAME_START_RE.test(first)) {
    return SPECIAL_PARAMETERS_RE.test(first) ? start + 2 : undefined;
  }
  let end = start + 2;
  while (end < limit && NAME_CHAR_RE.test(text[end] as string)) {
    end++;
  }
  return end;
}

/** The parts inside double quotes, from `body`. */
function doubleQuotedParts(index: StructureIndex, body: Span): WordPart[] {
  const parts: WordPart[] = [];
  let literalStart = body.start;
  let pos = body.start;
  const flush = (end: number) => {
    if (end > literalStart) {
      parts.push({ kind: "literal", span: { start: literalStart, end } });
    }
  };
  while (pos < body.end) {
    const part = quotedPartAt(index, pos, body.end);
    if (part === undefined) {
      pos++;
      continue;
    }
    flush(pos);
    parts.push(part);
    pos = part.span.end;
    literalStart = pos;
  }
  flush(body.end);
  return parts;
}

/** The part at `pos` inside double quotes, or undefined for a plain character. */
function quotedPartAt(index: StructureIndex, pos: number, limit: number): WordPart | undefined {
  const { text } = index;
  if (index.kindAt(pos) !== OPENER.NONE) {
    return nestedPart(index, pos, limit);
  }
  const char = text[pos];
  if (char === BACKSLASH && DOUBLE_QUOTE_ESCAPES.has(text[pos + 1] ?? "") && pos + 1 < limit) {
    return { kind: "escape", span: { start: pos, end: pos + 2 } };
  }
  const end = char === DOLLAR ? simpleParameterEnd(text, pos, limit) : undefined;
  return end === undefined
    ? undefined
    : { kind: "param", span: { start: pos, end }, body: { start: pos + 1, end }, isClosed: true };
}

/** The part that opens at `start`, which the structure index records, cut at `limit`. */
export function nestedPart(index: StructureIndex, start: number, limit: number): WordPart {
  const { kind, isClosed, span, body } = pieceOf(index, start, limit);
  switch (kind) {
    case OPENER.SINGLE_QUOTE:
    case OPENER.ANSI_C_QUOTE:
      return { kind: "single-quoted", span, body, isAnsiC: kind === OPENER.ANSI_C_QUOTE, isClosed };
    case OPENER.DOUBLE_QUOTE:
      return doubleQuoted(index, span, body, isClosed);
    case OPENER.SUBST:
    case OPENER.PROCESS_SUBST:
      return { kind: "subst", span, body, isProcess: kind === OPENER.PROCESS_SUBST, isClosed };
    case OPENER.ARITH:
      return { kind: "arith", span, body, isClosed };
    case OPENER.PARAM:
      return { kind: "param", span, body, isClosed };
    case OPENER.BACKQUOTE:
      return { kind: "backquote", span, body, isClosed };
    case OPENER.ARRAY_LIST:
      return { kind: "array-list", span, body, isClosed };
    case OPENER.HOLE:
      return { kind: "hole", span };
    default:
      throw new MigrationBugError(`no word part opens at ${start}`);
  }
}

const doubleQuoted = (
  index: StructureIndex,
  span: Span,
  body: Span,
  isClosed: boolean,
): DoubleQuotedPart => ({
  kind: "double-quoted",
  span,
  body,
  parts: doubleQuotedParts(index, body),
  isClosed,
});
