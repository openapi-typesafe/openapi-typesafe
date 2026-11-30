import type { CommandReader } from "../command-readers.js";
import { findInvocations } from "../shell-invocations/invocation-finder.js";
import type { ShellCommand } from "../shell-word-parts.js";
import { placedWord } from "../word-places.js";

/**
 * The reader of ADR-048 for the variable and append rules: the commands of a text are the
 * simple commands that the InvocationFinder finds in it, those inside its substitutions too.
 */

const parsedCommands = (text: string): ShellCommand[] =>
  findInvocations(text).invocations.map((invocation) => invocation.words);

export const PARSED_COMMAND_READER: CommandReader = {
  commands: parsedCommands,
  placedCommands: (placed) =>
    parsedCommands(placed.text).map((words) => words.map((word) => placedWord(word, placed))),
};
