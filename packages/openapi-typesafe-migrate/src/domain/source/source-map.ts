import { appendAll } from "../list-append.js";
import { MigrationBugError } from "../migration-bug.js";
import { type Span, spanLength } from "./span.js";

/**
 * A map from a derived text to the Source it was made from (ADR-048): the text a shell reads
 * after quote removal, the recipe make gives the shell after `$$` becomes `$`, eval text after
 * expansion, a YAML block without its indent. It is stored as runs of characters that are
 * contiguous in both texts, so its size grows with the number of cuts, not of characters, and
 * maps compose: a text derived from a derived text maps to the Source through both.
 */

/**
 * `length` characters at `derived` of the derived text, copied from `source` of the Source; or
 * one character that a tool decodes from a wider piece of the Source (`\x74`, `$'\t'`, a folded
 * YAML line break), whose piece is `sourceLength` long. A step names that piece whole and an edit
 * replaces it whole, never a part of it.
 */
export interface MapRun {
  readonly derived: number;
  readonly source: number;
  readonly length: number;
  readonly sourceLength?: number;
}

/** How long the Source of a run is: as the run, unless it is one decoded character. */
const sourceLengthOf = (run: MapRun): number => run.sourceLength ?? run.length;

/** The Source offset where `done` characters of a run end. */
const sourceAfter = (run: MapRun, done: number): number =>
  done >= run.length ? run.source + sourceLengthOf(run) : run.source + done;

/** The runs of a derived text of `length` characters, in order, covering it without gaps. */
export interface SourceMap {
  readonly runs: readonly MapRun[];
  readonly length: number;
}

/** A derived text and its map to the Source. */
export interface DerivedText {
  readonly text: string;
  readonly map: SourceMap;
}

/** The map of a text that is the Source at `span`, unchanged; an empty one keeps its place. */
export const identityMap = (span: Span): SourceMap => ({
  runs: [{ derived: 0, source: span.start, length: spanLength(span) }],
  length: spanLength(span),
});

/**
 * Builds a derived text from pieces of a Source, merging pieces that are contiguous there. An
 * empty text keeps the place `start` it was made at, so an edit or a report can still point there.
 */
export class DerivedTextBuilder {
  private readonly source: string;
  private readonly start: number;
  private text = "";
  private readonly runs: MapRun[] = [];

  constructor(source: string, start: number) {
    this.source = source;
    this.start = start;
  }

  /** Appends the Source from `start` to `end`. */
  copy(start: number, end: number): void {
    if (end <= start) {
      return;
    }
    const last = this.runs.at(-1);
    if (last !== undefined && last.source + last.length === start) {
      this.runs[this.runs.length - 1] = { ...last, length: last.length + end - start };
    } else {
      this.runs.push({ derived: this.text.length, source: start, length: end - start });
    }
    this.text += this.source.slice(start, end);
  }

  /**
   * Appends one space that the shell writes itself (eval joins its arguments with spaces),
   * placed at `at`: the first character of the blank between the words it joins.
   */
  space(at: number): void {
    this.write(" ", at);
  }

  /**
   * Appends one character that a tool decodes or writes itself (the line break of printf's
   * `\n`, the `t` of YAML's `\x74`), placed at `at`, where the Source writes it in `width`
   * characters; a character the tool adds on its own (a space eval joins with) has width 1.
   */
  write(char: string, at: number, width = 1): void {
    const run = { derived: this.text.length, source: at, length: 1 };
    this.runs.push(width === 1 ? run : { ...run, sourceLength: width });
    this.text += char;
  }

  /** The length of the text built so far: where the next copy starts in it. */
  get length(): number {
    return this.text.length;
  }

  /** The text built so far and its map. */
  build(): DerivedText {
    const runs =
      this.runs.length === 0 ? [{ derived: 0, source: this.start, length: 0 }] : this.runs;
    return { text: this.text, map: { runs: [...runs], length: this.text.length } };
  }
}

/** The index of the run that holds derived offset `offset` (the last run for the end). */
function runIndexAt(map: SourceMap, offset: number): number {
  if (offset < 0 || offset > map.length || map.runs.length === 0) {
    throw new MigrationBugError(`offset ${offset} is outside a derived text of ${map.length}`);
  }
  let low = 0;
  let high = map.runs.length - 1;
  while (low < high) {
    const middle = (low + high + 1) >> 1;
    if ((map.runs[middle] as MapRun).derived <= offset) {
      low = middle;
    } else {
      high = middle - 1;
    }
  }
  return low;
}

/** The Source offset of derived offset `offset`; the end of the text maps after its last run. */
export function sourceOffset(map: SourceMap, offset: number): number {
  const run = map.runs[runIndexAt(map, offset)] as MapRun;
  return sourceAfter(run, offset - run.derived);
}

/**
 * Where the Source of the derived characters before `offset` ends: after the whole piece that
 * writes the last of them (`\x74`, not its `\`). The empty start maps where the text starts.
 */
export function sourceEnd(map: SourceMap, offset: number): number {
  if (offset === 0) {
    return sourceOffset(map, 0);
  }
  const run = map.runs[runIndexAt(map, offset - 1)] as MapRun;
  return sourceAfter(run, offset - run.derived);
}

/**
 * Where a derived span is in the Source: in one piece (`sourceSpan`), else from its first
 * character to after the piece that writes its last one, so a step names it as written.
 */
export function sourceRange(map: SourceMap, derived: Span): Span {
  const placed = sourceSpan(map, derived);
  if (placed !== undefined) {
    return placed;
  }
  const start = sourceOffset(map, derived.start);
  return { start, end: Math.max(start, sourceEnd(map, derived.end)) };
}

/**
 * The Source span of a derived span, or undefined when its characters are not in one piece of
 * the Source (`open"api"-typescript` after quote removal): such a span has no single place to
 * edit, so it is reported instead.
 */
export function sourceSpan(map: SourceMap, derived: Span): Span | undefined {
  if (derived.start === derived.end) {
    const at = sourceOffset(map, derived.start);
    return { start: at, end: at };
  }
  let index = runIndexAt(map, derived.start);
  let run = map.runs[index] as MapRun;
  const start = run.source + derived.start - run.derived;
  while (run.derived + run.length < derived.end) {
    const next = map.runs[index + 1];
    if (next === undefined || next.source !== run.source + sourceLengthOf(run)) {
      return undefined;
    }
    index += 1;
    run = next;
  }
  return { start, end: sourceAfter(run, derived.end - run.derived) };
}

/**
 * The map of a text derived from a derived text: `inner` maps it to the text that `outer` maps
 * to the Source. Each run of `inner` is cut where the runs of `outer` it reads are cut.
 */
export function composeMaps(outer: SourceMap, inner: SourceMap): SourceMap {
  const runs: MapRun[] = [];
  for (const run of inner.runs) {
    if (run.length === 0) {
      // The run of an empty text keeps its place (DerivedTextBuilder), so it keeps it here too.
      runs.push({ derived: run.derived, source: sourceOffset(outer, run.source), length: 0 });
    } else if (run.sourceLength !== undefined) {
      runs.push(decodedRun(outer, run));
    } else {
      appendAll(runs, copiedRuns(outer, run));
    }
  }
  return { runs, length: inner.length };
}

/** A decoded character of an inner text: its piece of the outer text, placed in the Source. */
function decodedRun(outer: SourceMap, run: MapRun): MapRun {
  const source = sourceOffset(outer, run.source);
  const end = sourceEnd(outer, run.source + sourceLengthOf(run));
  return { derived: run.derived, source, length: run.length, sourceLength: end - source };
}

/** A copied run of an inner text, cut where the runs of the outer text it reads are cut. */
function copiedRuns(outer: SourceMap, run: MapRun): MapRun[] {
  const runs: MapRun[] = [];
  let index = runIndexAt(outer, run.source);
  for (let done = 0; done < run.length; index += 1) {
    const piece = outer.runs[index] as MapRun;
    const from = run.source + done - piece.derived;
    const length = Math.min(piece.length - from, run.length - done);
    const copied = { derived: run.derived + done, source: piece.source + from, length };
    // A decoded character of the outer text is read whole, so its piece of the Source goes too.
    runs.push(
      piece.sourceLength === undefined ? copied : { ...copied, sourceLength: piece.sourceLength },
    );
    done += length;
  }
  return runs;
}

/** The index of the last run that starts at or before Source offset `offset`. */
function runIndexAtSource(map: SourceMap, offset: number): number {
  let low = 0;
  let high = map.runs.length - 1;
  while (low < high) {
    const middle = (low + high + 1) >> 1;
    if ((map.runs[middle] as MapRun).source <= offset) {
      low = middle;
    } else {
      high = middle - 1;
    }
  }
  return low;
}

/** The derived offset of Source offset `offset`; inside a decoded piece, where it starts. */
function derivedOffset(map: SourceMap, offset: number): number {
  const run = map.runs[runIndexAtSource(map, offset)] as MapRun;
  const done = offset - run.source;
  if (done >= sourceLengthOf(run)) {
    return run.derived + run.length;
  }
  return run.sourceLength === undefined ? run.derived + done : run.derived;
}

/**
 * The derived span of a Source span, for a map whose runs read the Source in order (a text
 * that copies and decodes it, never moves it). A span that ends inside a decoded piece ends
 * after the piece.
 */
export function derivedSpan(map: SourceMap, span: Span): Span {
  const start = derivedOffset(map, span.start);
  const run = map.runs[runIndexAtSource(map, Math.max(span.start, span.end - 1))] as MapRun;
  const isInPiece = run.sourceLength !== undefined && span.end > run.source;
  const end = isInPiece ? run.derived + run.length : derivedOffset(map, span.end);
  return { start, end: Math.max(start, end) };
}
