import { MigrationBugError } from "../migration-bug.js";
import { type Span, spanLength } from "./span.js";

/**
 * A map from a derived text to the Source it was made from (ADR-048): the text a shell reads
 * after quote removal, the recipe make gives the shell after `$$` becomes `$`, eval text after
 * expansion, a YAML block without its indent. It is stored as runs of characters that are
 * contiguous in both texts, so its size grows with the number of cuts, not of characters, and
 * maps compose: a text derived from a derived text maps to the Source through both.
 */

/** `length` characters at `derived` of the derived text, copied from `source` of the Source. */
export interface MapRun {
  readonly derived: number;
  readonly source: number;
  readonly length: number;
}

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
   * Appends one character that a command writes itself (the line break of printf's `\n`),
   * placed at `at`: the first character of what the Source writes for it.
   */
  write(char: string, at: number): void {
    this.runs.push({ derived: this.text.length, source: at, length: 1 });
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
  return run.source + offset - run.derived;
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
    if (next === undefined || next.source !== run.source + run.length) {
      return undefined;
    }
    index += 1;
    run = next;
  }
  return { start, end: run.source + derived.end - run.derived };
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
      continue;
    }
    let index = runIndexAt(outer, run.source);
    for (let done = 0; done < run.length; index += 1) {
      const piece = outer.runs[index] as MapRun;
      const from = run.source + done - piece.derived;
      const length = Math.min(piece.length - from, run.length - done);
      runs.push({ derived: run.derived + done, source: piece.source + from, length });
      done += length;
    }
  }
  return { runs, length: inner.length };
}
