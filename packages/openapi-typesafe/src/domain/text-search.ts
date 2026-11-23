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

/** Where the next match of a pattern is, at or after a position. */
export class ForwardSearch {
  readonly #text: string;
  readonly #pattern: RegExp;
  #from = 0;
  #found = -1;

  constructor(text: string, pattern: RegExp) {
    this.#text = text;
    // A private copy, since a global pattern keeps its position in `lastIndex`.
    this.#pattern = new RegExp(pattern.source, "g");
  }

  /** The index of the first match at or after `position`, or the length of the text. */
  at(position: number): number {
    if (this.#found < position || position < this.#from) {
      this.#pattern.lastIndex = position;
      this.#found = this.#pattern.exec(this.#text)?.index ?? this.#text.length;
      this.#from = position;
    }
    return this.#found;
  }
}

/** Where the last match of a pattern before a position is. */
export class BackwardSearch {
  readonly #next: ForwardSearch;
  #scanned = 0;
  #last = -1;

  constructor(text: string, pattern: RegExp) {
    this.#next = new ForwardSearch(text, pattern);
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
