import type { CommandReader } from "../command-readers.js";
import { findInvocations } from "../shell-invocations/invocation-finder.js";
import type { ShellCommand, ShellWord } from "../shell-word-parts.js";
import { placedWord } from "../word-places.js";

/**
 * The reader of ADR-048 for the variable and append rules: the commands of a text are the
 * simple commands that the InvocationFinder finds in it, those inside its substitutions too.
 */

const parsedCommands = (text: string): ShellCommand[] =>
  findInvocations(text).invocations.map((invocation) => invocation.words);

/** Where a command of at least one word starts. */
const startOf = (words: ShellCommand): number => (words[0] as ShellWord).start;

/**
 * The simple commands that `text` itself holds, in order, without those inside its words (a
 * substitution, a `sh -c` script): whether a text is one command line is a matter of its own
 * operators. A command of the text itself starts after the last word of the one before it.
 */
export function ownParsedCommands(text: string): ShellCommand[] {
  const own = findInvocations(text)
    .invocations.filter((invocation) => invocation.script.text === text)
    .map((invocation) => invocation.words)
    .filter((words) => words.length > 0)
    .sort((left, right) => startOf(left) - startOf(right));
  const kept: ShellCommand[] = [];
  let coveredEnd = 0;
  for (const words of own) {
    if (startOf(words) >= coveredEnd) {
      kept.push(words);
      coveredEnd = Math.max(coveredEnd, (words.at(-1) as ShellWord).end);
    }
  }
  return kept;
}

export const PARSED_COMMAND_READER: CommandReader = {
  commands: parsedCommands,
  placedCommands: (placed) =>
    parsedCommands(placed.text).map((words) => words.map((word) => placedWord(word, placed))),
};
