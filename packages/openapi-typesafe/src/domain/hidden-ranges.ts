import { HIDDEN } from "./url-syntax.js";

/** Parts of a text to show as `***`, as positions of that text. */

/** A part of the text to show as `***`: an empty one still shows `***` where it is. */
export interface HiddenRange {
  readonly start: number;
  readonly end: number;
}

/**
 * Whether `range` joins `last`: it starts inside it, or one of the two is empty and they touch
 * (two URLs that read the same empty query, `xhttp://h/?#`, must show one `***`, not two).
 */
function joins(last: HiddenRange, range: HiddenRange): boolean {
  const isEitherEmpty = last.start === last.end || range.start === range.end;
  return range.start < last.end || (range.start === last.end && isEitherEmpty);
}

/** The ranges in order of their start, with the ones that overlap joined. */
export function mergedRanges(ranges: readonly HiddenRange[]): HiddenRange[] {
  const sorted = [...ranges].sort((first, second) => first.start - second.start);
  const merged: HiddenRange[] = [];
  for (const range of sorted) {
    const last = merged.at(-1);
    if (last !== undefined && joins(last, range)) {
      merged[merged.length - 1] = { start: last.start, end: Math.max(last.end, range.end) };
    } else {
      merged.push(range);
    }
  }
  return merged;
}

/** The text with each of the merged `ranges` replaced by `***`. */
export function applyHiddenRanges(text: string, ranges: readonly HiddenRange[]): string {
  let shown = "";
  let shownUpTo = 0;
  for (const range of ranges) {
    shown += `${text.slice(shownUpTo, range.start)}${HIDDEN}`;
    shownUpTo = range.end;
  }
  return `${shown}${text.slice(shownUpTo)}`;
}

/**
 * Positions of a text with merged ranges applied, read back as positions of the text before.
 * A position inside a `***` reads as the start of what it hides, or as its end for the end of a
 * range, so a range that touches a `***` covers all of it. Positions must come in order.
 */
class OriginalPositions {
  readonly #ranges: readonly HiddenRange[];
  #next = 0;
  #shift = 0;

  constructor(ranges: readonly HiddenRange[]) {
    this.#ranges = ranges;
  }

  at(shownPosition: number, isEnd: boolean): number {
    let range = this.#ranges[this.#next];
    while (range !== undefined && range.start - this.#shift + HIDDEN.length <= shownPosition) {
      this.#shift += range.end - range.start - HIDDEN.length;
      this.#next++;
      range = this.#ranges[this.#next];
    }
    const shownStart = range === undefined ? Number.POSITIVE_INFINITY : range.start - this.#shift;
    if (range === undefined || shownPosition <= shownStart) {
      return shownPosition + this.#shift;
    }
    return isEnd ? range.end : range.start;
  }
}

/**
 * `shownRanges`, merged ranges of the text that `ranges` made, as ranges of the text before:
 * hiding them there shows what hiding them in the made text would, or hides more.
 */
export function rangesBefore(
  ranges: readonly HiddenRange[],
  shownRanges: readonly HiddenRange[],
): HiddenRange[] {
  const starts = new OriginalPositions(ranges);
  const ends = new OriginalPositions(ranges);
  return shownRanges.map((range) => ({
    start: starts.at(range.start, false),
    end: ends.at(range.end, true),
  }));
}
