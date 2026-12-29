import { baseNameOf } from "./launched-words.js";
import type { ProjectCommand } from "./project-commands.js";

/**
 * How bun runs a package.json script (checked with bun 1.4): it replaces each `npm run ` of the
 * script's text, also one in quotes, by `bun run `, so the words after the name, which npm keeps
 * for itself up to its `--`, are passed on. The two have one length, so an offset in the text
 * bun runs is the offset in the written one. The files a script runs are not changed.
 */

const NPM_RUN_RE = /(?<![\w./@-])npm run (?=\S)/g;
const BUN_RUN = "bun run ";
const BUN = "bun";
const BUN_LOCK_FILES: ReadonlySet<string> = new Set(["bun.lock", "bun.lockb"]);

/** The text of a script as bun runs it, or undefined where that is the written one. */
export function bunScriptText(text: string): string | undefined {
  const replaced = text.replace(NPM_RUN_RE, BUN_RUN);
  return replaced === text ? undefined : replaced;
}

/** Whether bun may run the scripts of a project: a command runs it, or it locks the packages. */
export const mayRunBun = (project: Iterable<string>, commands: readonly ProjectCommand[]) =>
  [...project].some((path) => BUN_LOCK_FILES.has(baseNameOf(path))) ||
  commands.some(({ values }) => values.some((value) => baseNameOf(value) === BUN));

/** The commands of the text bun runs that are not those of the written one, in the same order. */
export const changedCommands = (
  written: readonly ProjectCommand[],
  run: readonly ProjectCommand[],
): ProjectCommand[] =>
  run.filter(({ values }, index) => values.join(" ") !== written[index]?.values.join(" "));
