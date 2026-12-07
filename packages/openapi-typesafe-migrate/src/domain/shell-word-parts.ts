/**
 * The words of shell text as the readers of command roles and variables see them: each word's
 * value after quote removal and its text as written (POSIX 2.2, 2.3). The shared lexer reads
 * them (shell-invocations/script-text.ts, `bridgedWord`).
 */

/** One word of a command. `start` and `end` are offsets of the word as written, quotes included. */
export interface ShellWord {
  readonly start: number;
  readonly end: number;
  /** The word after quote removal: `"a b"` is `a b`. */
  readonly value: string;
  /** The word as written: `"a b"` is `"a b"`. */
  readonly raw: string;
  /**
   * For a word read from a text after quote removal (`sh -c '…'"'"'…'`, `GEN="npx "a`) whose
   * characters are not in one piece of the file: the offset of each character of `raw`.
   * Otherwise `raw` is the text from `start` to `end` (word-places.ts).
   */
  readonly written?: readonly number[];
  /**
   * With `written`: where each character of `raw` ends in the file, past the whole escape that
   * writes a decoded one (`$'\x74'`). Omitted, each character ends one after its offset.
   */
  readonly writtenEnds?: readonly number[];
}

/** A simple command: the words between two control operators. */
export type ShellCommand = readonly ShellWord[];

/** Where a command starts in its text; -1 for a command of no words. */
export const commandStart = (command: ShellCommand): number => command[0]?.start ?? -1;
