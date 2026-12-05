import { referenceCloses } from "../make-reference-closes.js";
import type { EmbeddedScriptBuilder, SourceHole } from "../source/embedded-script.js";
import type { Span } from "../source/span.js";

/**
 * Make text as GNU make expands it (ADR-048 layer 3): a list of literal text, `$$` (one `$`
 * that make writes), references (`$(NAME)`, `${NAME}`, `$N`) and function calls (`$(shell …)`).
 * A reference or a call is a Hole of the text that a shell reads after make: make fills it
 * before the shell runs, so it is a part of a shell word, never a mask. Each close is found in
 * one pass over the text (make-reference-closes.ts), so the work is linear.
 */

const DOLLAR = "$";
const LINE_BREAK = "\n";
const CARRIAGE_RETURN = "\r";
const OPENERS: ReadonlySet<string> = new Set(["(", "{"]);
/** The kind of every hole that make fills. */
const MAKE_HOLE = "make-reference";

/**
 * A text that make expands: the text itself, where each reference ends, and the spans that an
 * earlier expansion already filled (`opaque`, in order), which make does not read again.
 */
export interface MakeText {
  readonly text: string;
  readonly holes: readonly SourceHole[];
  /** The hole that starts at each offset, for the walk over a range. */
  readonly holeAt: ReadonlyMap<number, SourceHole>;
  /** Where the reference that each opener starts closes, by the opener's offset. */
  readonly closes: ReadonlyMap<number, number>;
}

/** The end of the reference whose `$` is at `at`, or undefined when it is no reference. */
function referenceEnd(
  text: string,
  at: number,
  closes: ReadonlyMap<number, number>,
): number | undefined {
  const next = text[at + 1];
  if (next === undefined || next === LINE_BREAK || next === CARRIAGE_RETURN) {
    return undefined;
  }
  return OPENERS.has(next) ? closes.get(at + 1) : at + 2;
}

/**
 * The make text of `text`: its references and calls, outermost only, read from the start, so
 * each `$$` pairs as make pairs it. A span of `opaque` is a hole as it is, and nothing inside it
 * is read. An opener that nothing closes on its logical line is no reference: make stops there.
 */
export function makeText(text: string, opaque: readonly SourceHole[] = []): MakeText {
  const closes = referenceCloses(text);
  const holes: SourceHole[] = [];
  let next = 0;
  let at = text.indexOf(DOLLAR);
  while (at !== -1) {
    while (next < opaque.length && (opaque[next] as SourceHole).span.end <= at) {
      next++;
    }
    const filled = opaque[next];
    if (filled !== undefined && filled.span.start <= at) {
      holes.push(filled);
      at = text.indexOf(DOLLAR, filled.span.end);
      next++;
      continue;
    }
    const end = text[at + 1] === DOLLAR ? undefined : referenceEnd(text, at, closes);
    if (end !== undefined) {
      holes.push({ kind: MAKE_HOLE, span: { start: at, end } });
    }
    at = text.indexOf(DOLLAR, end ?? (text[at + 1] === DOLLAR ? at + 2 : at + 1));
  }
  return { text, holes, holeAt: holesByStart(holes), closes };
}

const holesByStart = (holes: readonly SourceHole[]): Map<number, SourceHole> =>
  new Map(holes.map((hole) => [hole.span.start, hole]));

/**
 * The first `$` from `from` before `end`, or -1. The search stops at `end`: an `indexOf` would
 * scan on to the next `$` of the whole text, which may be far away, at every range.
 */
function dollarIn(text: string, from: number, end: number): number {
  for (let at = from; at < end; at++) {
    if (text[at] === DOLLAR) {
      return at;
    }
  }
  return -1;
}

/** The references of one range of a make text, outermost from its start, ending in it. */
function rangeHoles(make: MakeText, range: Span): SourceHole[] {
  const { text, closes } = make;
  const holes: SourceHole[] = [];
  let at = dollarIn(text, range.start, range.end);
  while (at !== -1 && at < range.end) {
    const isEscape = text[at + 1] === DOLLAR;
    const end = isEscape ? undefined : referenceEnd(text, at, closes);
    if (end !== undefined && end <= range.end) {
      holes.push({ kind: MAKE_HOLE, span: { start: at, end } });
    }
    at = dollarIn(text, end ?? (isEscape ? at + 2 : at + 1), range.end);
  }
  return holes;
}

/**
 * The make text of some ranges of `make`, each read from its own start: a range inside a call
 * (an argument of `$(if …)`, the command of `$(shell …)`) has the references in it as holes of
 * its own, which the whole text hides inside the call's hole. The ranges must not overlap.
 */
export function rangesMakeText(make: MakeText, ranges: readonly Span[]): MakeText {
  const holes = ranges
    .flatMap((range) => rangeHoles(make, range))
    .sort((left, right) => left.span.start - right.span.start);
  return { text: make.text, holes, holeAt: holesByStart(holes), closes: make.closes };
}

/**
 * Appends `range` of a make text to `builder` as make gives it to the shell: each `$$` is one
 * `$` that the Source writes in two characters, and each reference is copied with its hole.
 * The builder must hold the holes of `make` (`new EmbeddedScriptBuilder(text, …, make.holes)`).
 */
export function appendMakeText(builder: EmbeddedScriptBuilder, make: MakeText, range: Span): void {
  const { text, holeAt } = make;
  let at = range.start;
  while (at < range.end) {
    const dollar = dollarIn(text, at, range.end);
    if (dollar === -1 || dollar >= range.end) {
      builder.copy(at, range.end);
      return;
    }
    builder.copy(at, dollar);
    const hole = holeAt.get(dollar);
    if (hole !== undefined && hole.span.end <= range.end) {
      builder.copy(dollar, hole.span.end);
      at = hole.span.end;
    } else if (text[dollar + 1] === DOLLAR && dollar + 2 <= range.end) {
      builder.write(DOLLAR, dollar, 2);
      at = dollar + 2;
    } else {
      builder.copy(dollar, dollar + 1);
      at = dollar + 1;
    }
  }
}
