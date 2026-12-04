/**
 * The structure index of a shell text (ADR-048, lexer pass 1): for every offset that opens a
 * nested piece, its kind and where the piece ends, found by one scan with one stack
 * (structure-scan.ts). Pass 2 (shell-tokens.ts) asks it at every opener, so no reader ever
 * scans ahead for a close, and an opener that nothing closes is known once, not looked for
 * again from every place.
 */

/** What opens at an offset. `NONE` is a plain character. */
export const OPENER = {
  NONE: 0,
  /** `$(…)` */
  SUBST: 1,
  /** `$((…))` */
  ARITH: 2,
  /** `${…}` */
  PARAM: 3,
  /** `` `…` `` */
  BACKQUOTE: 4,
  /** `'…'` */
  SINGLE_QUOTE: 5,
  /** `"…"`, and bash's `$"…"` */
  DOUBLE_QUOTE: 6,
  /** `$'…'` */
  ANSI_C_QUOTE: 7,
  /** the `(…)` of `NAME=(…)` */
  ARRAY_LIST: 8,
  /** a `(…)` subshell, or the `()` of a function */
  SUBSHELL: 9,
  /** a span that another tool fills before the shell reads it (a make reference, `{{ }}`) */
  HOLE: 10,
  /** `#` to the end of its line */
  COMMENT: 11,
  /** `<(…)` and `>(…)` */
  PROCESS_SUBST: 12,
  /** at a line break: the bodies of the here-documents its line opened */
  HEREDOC_BODIES: 13,
} as const;

export type OpenerKind = (typeof OPENER)[keyof typeof OPENER];

/**
 * The kinds, ends and closed flags of the openers of one scanned span of a text. Its arrays
 * cover the span only, so scanning each line of a large file costs memory of the line.
 */
/** The index of the first of the sorted `offsets` at or after `start` (a binary search). */
function firstAtOrAfter(offsets: readonly number[], start: number): number {
  let low = 0;
  let high = offsets.length;
  while (low < high) {
    const middle = (low + high) >> 1;
    if ((offsets[middle] as number) < start) {
      low = middle + 1;
    } else {
      high = middle;
    }
  }
  return low;
}

export class StructureIndex {
  readonly text: string;
  /** The first offset scanned. */
  readonly start: number;
  /** The offset after the last character scanned: an unclosed piece ends here. */
  readonly end: number;
  private readonly kinds: Uint8Array;
  private readonly ends: Int32Array;
  private readonly open: Uint8Array;
  private readonly holeStarts: number[] = [];
  private isSorted = true;

  constructor(text: string, start: number, end: number) {
    this.text = text;
    this.start = start;
    this.end = end;
    this.kinds = new Uint8Array(end - start + 1);
    this.ends = new Int32Array(end - start + 1);
    this.open = new Uint8Array(end - start + 1);
  }

  /** The kind of piece that opens at `offset`. */
  kindAt(offset: number): OpenerKind {
    return (this.kinds[offset - this.start] ?? OPENER.NONE) as OpenerKind;
  }

  /** Where the piece that opens at `offset` ends, after its close (or at the scan's end). */
  endAt(offset: number): number {
    return this.ends[offset - this.start] ?? offset;
  }

  /** Whether a close ends the piece at `offset`; an unclosed one runs to the scan's end. */
  isClosedAt(offset: number): boolean {
    return this.open[offset - this.start] === 0;
  }

  /** Records a piece of `kind` at `offset`, unclosed until `close` is called. */
  record(offset: number, kind: OpenerKind): void {
    this.kinds[offset - this.start] = kind;
    this.ends[offset - this.start] = this.end;
    this.open[offset - this.start] = 1;
    if (kind === OPENER.HOLE) {
      this.isSorted &&= offset > (this.holeStarts.at(-1) ?? -1);
      this.holeStarts.push(offset);
    }
  }

  /**
   * The starts of the holes inside `start` to `end`, in order. A search over the starts, not a
   * walk over the span: many unclosed pieces that each run to the end stay linear.
   */
  holeStartsIn(start: number, end: number): number[] {
    if (!this.isSorted) {
      this.holeStarts.sort((left, right) => left - right);
      this.isSorted = true;
    }
    const found: number[] = [];
    for (let at = firstAtOrAfter(this.holeStarts, start); at < this.holeStarts.length; at++) {
      const offset = this.holeStarts[at] as number;
      if (offset >= end) {
        break;
      }
      found.push(offset);
    }
    return found;
  }

  /** Records that the piece at `offset` ends at `end`, after its close. */
  close(offset: number, end: number): void {
    this.ends[offset - this.start] = end;
    this.open[offset - this.start] = 0;
  }

  /** Changes the kind of the piece at `offset` (a `$((` that turns out to be `$( (`). */
  rekind(offset: number, kind: OpenerKind): void {
    this.kinds[offset - this.start] = kind;
  }
}
