import type { WrittenFolder } from "./command-folders.js";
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
  /** The folder that the file writes for the command, where it writes one. */
  readonly startsIn?: WrittenFolder | undefined;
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
  /** For an open part of a string, the hole as written (`${workspaceFolder}`). */
  readonly hole?: string;
  /** Whether an open part of a list may be any number of words (`anyWords`). */
  readonly isMany?: boolean;
}

/** A word of a command, or a whole command line, as the parts the host joins. */
export type HostWord = readonly HostPart[];

/**
 * An element of a list that the reader cannot give exactly: any number of words, none too
 * (`...(ci ? ["-it"] : [])`, `*(["-it"] if ci else [])`). It is written into the shell text as an
 * expansion with no quotes, which every reader of the text takes for just that.
 */
export const anyWords = (offset: number): HostPart[] => [
  { text: "", offsets: [offset], isOpen: true, isMany: true },
];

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

  /** Adds a part: an expansion for an open one, else its characters, each as `write` has it. */
  addPart({ text, offsets, isOpen }: HostPart, write = (character: string) => character): void {
    if (isOpen) {
      this.add(OPEN_TEXT, offsets[0]);
    }
    for (let index = 0; index < text.length; index += 1) {
      this.add(write(text[index] as string), offsets[index]);
    }
  }

  read(isShown: boolean): PlacedHostText {
    const { offsets, last } = this;
    const offsetOf = (index: number) => offsets[index] ?? last;
    const placed = { offset: offsetOf(0), text: this.pieces.join(""), folder: "", offsetOf };
    return { ...placed, isShown };
  }
}

const startOf = (word: HostWord): number => word[0]?.offsets[0] ?? 0;

/** A command line the host gives a shell: the parts joined, with an expansion for an open one. */
export function lineText(line: HostWord, isShown: boolean): PlacedHostText {
  const placed = new PlacedText(startOf(line));
  for (const part of line) {
    placed.addPart(part);
  }
  return placed.read(isShown);
}

/** The words of a list that no shell splits, as one shell text with each word quoted. */
export function wordsText(words: readonly HostWord[], isShown: boolean): PlacedHostText {
  const placed = new PlacedText(startOf(words[0] ?? []));
  for (const [index, word] of words.entries()) {
    placed.add(index === 0 ? "" : " ");
    for (const part of word) {
      const quote = part.isMany === true ? "" : part.isOpen ? DOUBLE_QUOTE : SINGLE_QUOTE;
      placed.add(quote, part.offsets[0]);
      placed.addPart(part, (one) => (one === SINGLE_QUOTE ? QUOTED_QUOTE : one));
      placed.add(quote);
    }
  }
  return placed.read(isShown);
}
