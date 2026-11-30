import type { ShellCommand } from "./shell-word-parts.js";
import type { PlacedText } from "./word-places.js";

/**
 * How a reader splits shell text into commands. Each reader of a file kind passes its own: the
 * readers that ADR-048 has moved use the parser (shell-policy/parsed-commands.ts), the others the
 * splitter of shell-words.ts until their step moves them. The variable and append rules are the
 * same for both, so they take the reader instead of calling one.
 */
export interface CommandReader {
  /** The commands of a shell text, by offsets in it. */
  readonly commands: (text: string) => ShellCommand[];
  /** The commands of a text read again as a command line, each word where it is written. */
  readonly placedCommands: (placed: PlacedText) => ShellCommand[];
}
