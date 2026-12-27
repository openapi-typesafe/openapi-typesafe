import type { CharacterClass, ScannedText } from "./scanned-text.js";

/**
 * Searches in one text from positions that only grow, as a scan from left to right asks them.
 * Each search remembers what it found, so all the questions of one scan together read the text
 * a fixed number of times: the scan of free text for URLs stays linear (url-secrets.ts).
 */

/** Where the next character of a set is, at or after a position. */
export class ForwardSearch {
  readonly #text: ScannedText;
  readonly #characters: CharacterClass;
  #from = 0;
  #found = -1;

  /** `characters` is a set of url-patterns.ts. */
  constructor(text: ScannedText, characters: CharacterClass) {
    this.#text = text;
    this.#characters = characters;
  }

  /** The index of the first character of the set at or after `position`, or the text's length. */
  at(position: number): number {
    if (this.#found < position || position < this.#from) {
      const at = this.#text.indexOfAny(this.#characters, position);
      this.#found = at === -1 ? this.#text.length : at;
      this.#from = position;
    }
    return this.#found;
  }
}

/** Where the last character of a set before a position is. */
export class BackwardSearch {
  readonly #next: ForwardSearch;
  #scanned = 0;
  #last = -1;

  constructor(text: ScannedText, characters: CharacterClass) {
    this.#next = new ForwardSearch(text, characters);
  }

  /** The index of the last character of the set before `position`, or -1. */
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
