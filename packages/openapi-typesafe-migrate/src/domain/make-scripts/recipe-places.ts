import type { TextRange } from "../make-line-text.js";
import type { EmbeddedRead } from "../shell-policy/embedded-findings.js";
import type { ShellCommand } from "../shell-word-parts.js";
import type { MakeScriptRead } from "./makefile-scripts.js";

/**
 * Where the recipe scripts of a joined Makefile are: grouped by the read of the file they start
 * in, and the spans of the text they read, which the old reader no longer reads.
 */

/** The recipes of a joined Makefile grouped by the read they start in. */
export function scriptsByRead(
  scripts: readonly MakeScriptRead[],
  readAt: (offset: number) => number | undefined,
) {
  const byRead = new Map<number, EmbeddedRead[]>();
  for (const { read, start } of scripts) {
    const id = readAt(start);
    if (id !== undefined) {
      byRead.set(id, [...(byRead.get(id) ?? []), read]);
    }
  }
  return (read: number): readonly EmbeddedRead[] => byRead.get(read) ?? [];
}

/** The ranges of the text, sorted, with those that overlap joined. */
function joinedRanges(ranges: readonly TextRange[]): TextRange[] {
  const joined: TextRange[] = [];
  for (const range of [...ranges].sort((left, right) => left.start - right.start)) {
    const last = joined.at(-1);
    if (last !== undefined && range.start <= last.end) {
      joined[joined.length - 1] = { start: last.start, end: Math.max(last.end, range.end) };
    } else {
      joined.push({ start: range.start, end: range.end });
    }
  }
  return joined;
}

/** Whether an offset is in one of the recipes that scripts read, of the file or of eval. */
function recipeHolder(scripts: readonly MakeScriptRead[]): (offset: number) => boolean {
  const ranges = joinedRanges(scripts);
  return (offset) => {
    let low = 0;
    let high = ranges.length;
    while (low < high) {
      const middle = (low + high) >> 1;
      if ((ranges[middle] as TextRange).start <= offset) {
        low = middle + 1;
      } else {
        high = middle;
      }
    }
    const range = ranges[low - 1];
    return range !== undefined && offset < range.end;
  };
}

const startOf = (command: ShellCommand): number => command[0]?.start ?? -1;

/**
 * The commands of the old reader that the scripts read in their place. In a recipe of the file,
 * a command in the value of an assignment (one that eval reads on a recipe line) stays with the
 * assignment readings, which share it. In a recipe that eval makes, the value is the template
 * whose recipe the script reads, so every command there is the script's.
 */
export function scriptCommands(
  scripts: readonly MakeScriptRead[],
  commands: readonly ShellCommand[],
  inValues: ReadonlySet<ShellCommand>,
): Set<ShellCommand> {
  const isInRecipe = recipeHolder(scripts.filter(({ isEvaluated }) => !isEvaluated));
  const isInEvaluatedRecipe = recipeHolder(scripts.filter(({ isEvaluated }) => isEvaluated));
  const isScriptCommand = (words: ShellCommand): boolean =>
    isInEvaluatedRecipe(startOf(words)) || (!inValues.has(words) && isInRecipe(startOf(words)));
  return new Set(commands.filter(isScriptCommand));
}
