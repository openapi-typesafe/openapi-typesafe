import { MigrationBugError } from "../migration-bug.js";
import type { Span } from "../source/span.js";
import { BACKSLASH, DOLLAR, DOUBLE_QUOTE_ESCAPES, simpleParameterEnd } from "./shell-syntax.js";
import { OPENER, type OpenerKind, type StructureIndex } from "./structure-index.js";
import type { DoubleQuotedPart, HolePart, WordPart } from "./word-parts.js";

/**
 * The parts of a word that the structure index knows where they end: quotes, expansions,
 * substitutions, array lists and holes. Each is built from its opener's recorded end, so no
 * part scans for its close; double quotes are read into their own parts once.
 */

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
  // `$"…"` opens with one more character than `"`, the arithmetic command `((` with one less
  // than `$((`.
  const isDollar = index.text[start] === DOLLAR;
  const opening =
    open +
    (kind === OPENER.DOUBLE_QUOTE && isDollar ? 1 : 0) -
    (kind === OPENER.ARITH && !isDollar ? 1 : 0);
  const bodyEnd = Math.max(start + opening, isClosed ? end - close : end);
  return { kind, isClosed, span: { start, end }, body: { start: start + opening, end: bodyEnd } };
}

/**
 * The parts inside double quotes, or of an unquoted here-document body, from `body`: a backslash
 * escapes only the characters of `escapes`.
 */
export function quotedParts(
  index: StructureIndex,
  body: Span,
  escapes: ReadonlySet<string> = DOUBLE_QUOTE_ESCAPES,
): WordPart[] {
  const parts: WordPart[] = [];
  let literalStart = body.start;
  let pos = body.start;
  const flush = (end: number) => {
    if (end > literalStart) {
      parts.push({ kind: "literal", span: { start: literalStart, end } });
    }
  };
  while (pos < body.end) {
    const part = quotedPartAt(index, pos, body.end, escapes);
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

/**
 * `end`, or the start of the first hole after `pos` before it: an escape or a parameter never
 * reaches into a hole, which make or just fill before the shell reads the text around it.
 * Callers pass the farthest end the step could reach, so each step reads only its own width.
 */
export function beforeHole(index: StructureIndex, pos: number, end: number): number {
  for (let at = pos + 1; at < end; at++) {
    if (index.kindAt(at) === OPENER.HOLE) {
      return at;
    }
  }
  return end;
}

/** The widest escape: a backslash, a carriage return and a line break. */
export const MAX_ESCAPE_WIDTH = 3;

/** Where an escape at `pos` may end: before `limit` and before a hole. */
export const escapeCut = (index: StructureIndex, pos: number, limit: number): number =>
  beforeHole(index, pos, Math.min(limit, pos + MAX_ESCAPE_WIDTH));

/** The end of the parameter without braces at `pos` (`$x`, `$1`), cut before a hole. */
export function parameterEnd(
  index: StructureIndex,
  pos: number,
  limit: number,
): number | undefined {
  const whole = simpleParameterEnd(index.text, pos, limit);
  return whole === undefined
    ? undefined
    : simpleParameterEnd(index.text, pos, beforeHole(index, pos, whole));
}

/** The part at `pos` inside double quotes, or undefined for a plain character. */
function quotedPartAt(
  index: StructureIndex,
  pos: number,
  limit: number,
  escapes: ReadonlySet<string>,
): WordPart | undefined {
  const { text } = index;
  if (index.kindAt(pos) !== OPENER.NONE) {
    return nestedPart(index, pos, limit, true);
  }
  const char = text[pos];
  const cut = escapeCut(index, pos, limit);
  if (char === BACKSLASH && escapes.has(text[pos + 1] ?? "") && pos + 1 < cut) {
    return { kind: "escape", span: { start: pos, end: pos + 2 } };
  }
  const end = char === DOLLAR ? parameterEnd(index, pos, limit) : undefined;
  return end === undefined
    ? undefined
    : { kind: "param", span: { start: pos, end }, body: { start: pos + 1, end }, isClosed: true };
}

/** The part that opens at `start`, which the structure index records, cut at `limit`. */
export function nestedPart(
  index: StructureIndex,
  start: number,
  limit: number,
  isInDoubleQuotes = false,
): WordPart {
  const { kind, isClosed, span, body } = pieceOf(index, start, limit);
  switch (kind) {
    case OPENER.SINGLE_QUOTE:
    case OPENER.ANSI_C_QUOTE: {
      const isAnsiC = kind === OPENER.ANSI_C_QUOTE;
      return { kind: "single-quoted", span, body, isAnsiC, isClosed, holes: holesIn(index, body) };
    }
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
      return { kind: "backquote", span, body, isClosed, isInDoubleQuotes };
    case OPENER.ARRAY_LIST:
      return { kind: "array-list", span, body, isClosed, holes: holesIn(index, body) };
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
  parts: quotedParts(index, body),
  isClosed,
});

/** The holes in `body`, found by the index and jumped over whole, so the read stays linear. */
export function holesIn(index: StructureIndex, body: Span): HolePart[] {
  const holes: HolePart[] = [];
  let after = body.start;
  for (const start of index.holeStartsIn(body.start, body.end)) {
    // A hole is jumped over whole: one inside it is part of it.
    if (start >= after && index.kindAt(start) === OPENER.HOLE) {
      after = index.endAt(start);
      holes.push({ kind: "hole", span: { start, end: after } });
    }
  }
  return holes;
}
