/**
 * Searches in one text from positions that only grow, as a scan from left to right asks them.
 * Each search remembers what it found, so all the questions of one scan together read the text
 * a fixed number of times: the scan of free text for URLs stays linear (url-secrets.ts).
 */

const PATTERN_SYNTAX = /[.*+?^${}()|[\]\\/]/g;

/** A pattern that matches `text` as it is, so a search can look for a fixed piece of syntax. */
export function literalPattern(text: string): RegExp {
  return new RegExp(text.replace(PATTERN_SYNTAX, "\\$&"));
}

/**
 * Counts the work of one scan: the characters each of its searches reads, and the text it hands
 * to the URL parser. Tests read it to check that a scan stays linear in the length of its text,
 * which a clock can not tell on a busy machine. Each search counts one more than it reads, so a
 * search that reads nothing still counts.
 */
export interface WorkMeter {
  count(characters: number): void;
}

/** The meter of a scan whose work no one reads. */
export const UNMETERED: WorkMeter = Object.freeze({ count: () => undefined });

/** Where the next match of a pattern is, at or after a position. */
export class ForwardSearch {
  readonly #text: string;
  readonly #pattern: RegExp;
  readonly #meter: WorkMeter;
  #from = 0;
  #found = -1;

  constructor(text: string, pattern: RegExp, meter: WorkMeter = UNMETERED) {
    this.#text = text;
    // A private copy, since a global pattern keeps its position in `lastIndex`.
    this.#pattern = new RegExp(pattern.source, "g");
    this.#meter = meter;
  }

  /** The index of the first match at or after `position`, or the length of the text. */
  at(position: number): number {
    if (this.#found < position || position < this.#from) {
      this.#pattern.lastIndex = position;
      this.#found = this.#pattern.exec(this.#text)?.index ?? this.#text.length;
      this.#from = position;
      this.#meter.count(this.#found - position + 1);
    }
    return this.#found;
  }
}

/** Where the last match of a pattern before a position is. */
export class BackwardSearch {
  readonly #next: ForwardSearch;
  #scanned = 0;
  #last = -1;

  constructor(text: string, pattern: RegExp, meter: WorkMeter = UNMETERED) {
    this.#next = new ForwardSearch(text, pattern, meter);
  }

  /** The index of the last match that starts before `position`, or -1. */
  before(position: number): number {
    if (position < this.#scanned) {
      // A position that goes back starts over; a left-to-right scan never asks one.
      this.#scanned = 0;
      this.#last = -1;
    }
    for (let found = this.#next.at(this.#scanned); found < position; ) {
      this.#last = found;
      found = this.#next.at(found + 1);
    }
    this.#scanned = position;
    return this.#last;
  }
}
