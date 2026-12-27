import type { ShellCommand } from "./shell-word-parts.js";
import type { PlacedText } from "./word-places.js";

/**
 * How a reader splits shell text into commands. Every reader passes the parser's
 * (shell-policy/parsed-commands.ts, ADR-048); the variable and append rules take it as a
 * dependency instead of calling it, so they stay tested on their own.
 */
export interface CommandReader {
  /** The commands of a shell text, by offsets in it. */
  readonly commands: (text: string) => ShellCommand[];
  /** The commands of a text read again as a command line, each word where it is written. */
  readonly placedCommands: (placed: PlacedText) => ShellCommand[];
}

/**
 * A reader that reads each text once: the joined value of a name is read at every use of it,
 * which read the value again at each use (quadratic in the sets of one name).
 */
export function memoizedReader(reader: CommandReader): CommandReader {
  const read = new Map<string, ShellCommand[]>();
  return {
    commands: (text) => {
      const found = read.get(text) ?? reader.commands(text);
      read.set(text, found);
      return found;
    },
    placedCommands: (placed) => reader.placedCommands(placed),
  };
}
