import type { WrittenFolder } from "./command-folders.js";
import { commandCharacters, type HostCommand } from "./host-words.js";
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

/** The shell text of a command, which knows the place of each character. */
export function commandText(command: HostCommand, isShown: boolean) {
  const { text, offsets } = commandCharacters(command);
  const first = offsets[0] ?? command.words[0]?.[0]?.offsets[0] ?? 0;
  const last = offsets.at(-1) ?? first;
  const offsetOf = (index: number): number => offsets[index] ?? last;
  return { offset: first, text, folder: "", offsetOf, isShown } satisfies HostText;
}
