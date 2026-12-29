import type { PlacedCommandText } from "./project-commands.js";

/**
 * The shell texts that a file of another language holds (docs/architecture/migrate-call-graph.md,
 * "One reading of a host file"): a CI step, a string given to `execSync`, a list of words given to
 * `subprocess.run`. The command index and the call graph read the same texts, so a call is found
 * by the code that finds it in a shell script.
 */

/** A shell text of a file (above). */
export interface HostText extends PlacedCommandText {
  /**
   * Whether the file only shows it: no part of the file is known to run it. A shown text never
   * keeps a name, and its unknown words say nothing.
   */
  readonly isShown: boolean;
}

/** A text built of parts of the file, which knows the place of each character. */
interface PlacedHostText extends HostText {
  readonly offsetOf: (index: number) => number;
}

/** A piece of a word: characters with their offsets in the file, or a part the host fills. */
export interface HostPart {
  readonly text: string;
  readonly offsets: readonly number[];
  readonly isOpen: boolean;
}

/** A word of a command, or a whole command line, as the parts the host joins. */
export type HostWord = readonly HostPart[];

/**
 * What stands for a part the host fills: an expansion, so every reader of the text takes it for
 * characters it cannot see.
 */
const OPEN_TEXT = "$" + "{HOST}";
const SINGLE_QUOTE = "'";
const DOUBLE_QUOTE = '"';
/** A quote inside single quotes, as a shell writes it. */
const QUOTED_QUOTE = "'\\''";

/** Text built with the offset of each character. */
class PlacedText {
  private readonly pieces: string[] = [];
  private readonly offsets: number[] = [];
  private last: number;

  constructor(start: number) {
    this.last = start;
  }

  /** Adds text that stands at one place of the file. */
  add(text: string, offset = this.last): void {
    this.pieces.push(text);
    for (let index = 0; index < text.length; index += 1) {
      this.offsets.push(offset);
    }
    this.last = offset;
  }

  /** Adds the characters of an exact part, `write` giving how each is written. */
  addPart({ text, offsets }: HostPart, write: (character: string) => string): void {
    for (let index = 0; index < text.length; index += 1) {
      this.add(write(text[index] as string), offsets[index]);
    }
  }

  read(isShown: boolean): PlacedHostText {
    const { offsets, last } = this;
    const offsetOf = (index: number) => offsets[index] ?? last;
    // A tool runs its commands in the project's root, where nothing in the file says another.
    const placed = { offset: offsetOf(0), text: this.pieces.join(""), folder: "", offsetOf };
    return { ...placed, isShown };
  }
}

const startOf = (word: HostWord): number => word[0]?.offsets[0] ?? 0;

/** A command line the host gives a shell: the parts joined, with an expansion for an open one. */
export function lineText(line: HostWord, isShown: boolean): PlacedHostText {
  const placed = new PlacedText(startOf(line));
  for (const part of line) {
    if (part.isOpen) {
      placed.add(OPEN_TEXT, part.offsets[0]);
    } else {
      placed.addPart(part, (character) => character);
    }
  }
  return placed.read(isShown);
}

/** The words of a list that no shell splits, as one shell text with each word quoted. */
export function wordsText(words: readonly HostWord[], isShown: boolean): PlacedHostText {
  const placed = new PlacedText(startOf(words[0] ?? []));
  for (const [index, word] of words.entries()) {
    placed.add(index === 0 ? "" : " ");
    for (const part of word) {
      const quote = part.isOpen ? DOUBLE_QUOTE : SINGLE_QUOTE;
      placed.add(quote, part.offsets[0]);
      if (part.isOpen) {
        placed.add(OPEN_TEXT);
      } else {
        placed.addPart(part, (one) => (one === SINGLE_QUOTE ? QUOTED_QUOTE : one));
      }
      placed.add(quote);
    }
  }
  return placed.read(isShown);
}
