import { FLAG_RENAMES } from "../domain/package-names.js";
import { type ProjectCommand, programName } from "../domain/project-commands.js";
import { expandsWord } from "../domain/shell-policy/caller-arguments.js";

/**
 * The runs with old flags that the command index read (project-command-index.ts), for the check
 * at the exit of a plan (call-flag-accounting.ts). The index knows what a command it read runs:
 * which manifest or justfile it is of, and whether its program runs its words at all. So its
 * reading answers for the flags, but where the program itself is an expansion.
 */

/** Whether the index read, at a `path:line`, a command that writes a word and all the flags. */
export type IsRunRead = (location: string, word: string, flags: readonly string[]) => boolean;

const KEY_SEPARATOR = "\u0000";
const VALUE_MARK = "=";
const BLANKS_RE = /\s+/;
const keyOf = (...parts: readonly string[]): string => parts.join(KEY_SEPARATOR);

/** The old flags of a command, alone, with a value, or inside a quoted word of several. */
function flagsOf(values: readonly string[]): readonly string[] {
  const words = new Set(values.flatMap((value) => value.split(BLANKS_RE)));
  const names = new Set([...words].map((word) => word.split(VALUE_MARK, 1)[0]));
  return [...FLAG_RENAMES.keys()].filter((flag) => names.has(flag));
}

/** The test of the commands of an index (above). */
export function readRuns(commands: readonly ProjectCommand[]): IsRunRead {
  const read = new Set<string>();
  for (const { path, line, values } of commands) {
    const program = programName(values);
    // An assignment (`CMD="pnpm gen -it"`) has no program: it runs its words later, if at all.
    const flags = program === "" || expandsWord(program) ? [] : flagsOf(values);
    // The program itself is no script a runner calls: `gen -it` of an array may be one.
    const words = values.filter((value) => value !== program);
    for (const flag of flags) {
      for (const value of words) {
        read.add(keyOf(`${path}:${line}`, value, flag));
      }
    }
  }
  return (location, word, flags) => flags.every((flag) => read.has(keyOf(location, word, flag)));
}
