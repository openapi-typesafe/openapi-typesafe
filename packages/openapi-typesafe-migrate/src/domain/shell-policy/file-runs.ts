import { commandRoles } from "../command-roles.js";
import { findInvocations } from "../shell-invocations/invocation-finder.js";
import { SHELLS } from "../shell-scripts.js";
import type { ShellCommand } from "../shell-word-parts.js";
import { isSourceCommand } from "./source-paths.js";

/**
 * Whether a shell text names a file only to run it as a program of its own (`bash
 * scripts/b.sh`, `./b.sh`): such a run starts a new shell, so the file's functions do not reach
 * the text's shell, and its `$0` is the file itself (sourced-function-callers.ts).
 */

const OPTION_PREFIX = "-";
const PATH_SEPARATOR = "/";

/** How many times `segment` stands in `text`. */
function countOf(text: string, segment: string): number {
  let count = 0;
  for (let at = text.indexOf(segment); at >= 0; at = text.indexOf(segment, at + 1)) {
    count++;
  }
  return count;
}

/** The index of the word a command runs as a script file: its program, or a shell's file. */
function runWordIndex(words: ShellCommand): number | undefined {
  const { program } = commandRoles(words);
  const name = program === undefined ? undefined : words[program]?.value;
  if (program === undefined || name === undefined) {
    return undefined;
  }
  if (!SHELLS.has(name.split(PATH_SEPARATOR).at(-1) ?? "")) {
    return program;
  }
  const file = words.findIndex(
    (word, index) => index > program && !word.value.startsWith(OPTION_PREFIX),
  );
  return file < 0 ? undefined : file;
}

/** Whether every place where a text names `segment` is a word that runs that file. */
export function onlyRunsFile(text: string, segment: string): boolean {
  let runs = 0;
  for (const { words } of findInvocations(text).invocations) {
    const named = words.flatMap((word, index) => (word.raw.includes(segment) ? [index] : []));
    if (named.length === 0) {
      continue;
    }
    const runWord = runWordIndex(words);
    if (isSourceCommand(words) || named.some((index) => index !== runWord)) {
      return false;
    }
    runs += countOf(words[runWord ?? -1]?.raw ?? "", segment);
  }
  return runs >= countOf(text, segment);
}
