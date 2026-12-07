import type { PlacedAssignment } from "./appended-assignments.js";
import type { CommandReader } from "./command-readers.js";
import type { FileVariables, ReachingSets } from "./file-variables.js";
import type { ShellWord } from "./shell-word-parts.js";

/** A whole word that expands one shell variable: `$NAME`, `${NAME}`, also in double quotes. */
const SHELL_VARIABLE_RE = /^"?\$(?:([A-Za-z_][A-Za-z0-9_]*)|\{([A-Za-z_][A-Za-z0-9_]*)\})"?$/;

/** The variable that `text` expands as a whole, or undefined. */
export function expandedName(text: string): string | undefined {
  const match = SHELL_VARIABLE_RE.exec(text);
  return match === null ? undefined : (match[1] ?? match[2]);
}

/**
 * The variables a text sets, each known only where its sets reach the use, with the value of
 * those sets (shell-policy/variable-reach.ts). A program word keeps every value of its name.
 */
export function reachedVariables(
  all: FileVariables,
  placed: readonly PlacedAssignment[],
  reaching: ReachingSets,
  reader: CommandReader,
): FileVariables {
  const valueAt = new Map(
    placed.map(({ assignment }) => [assignment.word.start, assignment.value]),
  );
  const reachedAt = (word: ShellWord): readonly number[] | undefined => {
    const name = expandedName(word.raw);
    return name === undefined ? undefined : reaching(name, word.start);
  };
  return {
    programAt: (program) => all.programAt(program),
    referenceAt: (word) => {
      const sets = reachedAt(word);
      const values = sets?.flatMap((offset) => valueAt.get(offset) ?? []);
      return values === undefined
        ? undefined
        : { written: word.raw, value: values.join(" "), reader };
    },
    singleValueAt: (word) =>
      reachedAt(word) === undefined ? undefined : all.singleValueAt?.(word),
  };
}
