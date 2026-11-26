import { NPM_SPECIFIER_PREFIX } from "./command-launchers.js";
import type { ManualStep } from "./migration-findings.js";
import { GENERATOR_COMMAND, oldPackageInNodeModules, PACKAGE_RENAMES } from "./package-names.js";
import { argumentAssignments, holdsCommandLine, shellAssignments } from "./shell-assignments.js";
import type { ShellCommand, ShellWord } from "./shell-words.js";

/** The words of a command that name the original packages, apart from the roles they have. */

/** A package name with an optional `npm:` prefix and `@version`. */
export function packageReference(value: string): { name: string; isPinned: boolean } {
  const bare = value.startsWith(NPM_SPECIFIER_PREFIX)
    ? value.slice(NPM_SPECIFIER_PREFIX.length)
    : value;
  const at = bare.indexOf("@", 1);
  return { name: at === -1 ? bare : bare.slice(0, at), isPinned: at !== -1 };
}

/**
 * Whether a word names an original package: its name (`openapi-fetch`, `npm:x@1`), a file of it
 * in `node_modules`, or a path to the generator's binary (`$(npm bin)/openapi-typescript`).
 */
export function namesOldPackage(value: string): boolean {
  return (
    PACKAGE_RENAMES.has(packageReference(value).name) ||
    oldPackageInNodeModules(value) !== undefined ||
    value.endsWith(`/${GENERATOR_COMMAND}`)
  );
}

/** What starts an expansion of make or the shell, which ends a package name glued to it. */
const EXPANSION_START = "$";

/**
 * The part of a word (as make and the shell part words) that names an original package, or
 * undefined when it names none. An expansion
 * glued to it ends the name (`openapi-typescript$(V)`, `…${EXT}`, `…$$V`, or a make expansion
 * that make-expansions.ts masked to `$___`): with the variable empty, it runs the generator. A
 * word that starts with one (`$$openapi`, the shell's variable in a recipe) names no package.
 */
export function oldPackageWord(word: string): string | undefined {
  const at = word.indexOf(EXPANSION_START);
  const name = at === -1 ? word : word.slice(0, at);
  return namesOldPackage(name) ? name : undefined;
}

/** A manual step at an offset of the text. */
export interface WordStep {
  readonly offset: number;
  readonly manualStep: ManualStep;
}

/**
 * The values of the words that a command passes as variables (`make GEN=openapi-typescript`) and
 * that are not read as command lines (shell-assignments.ts), by word.
 */
const unreadArgumentValues = (words: ShellCommand): Map<ShellWord, string> =>
  new Map(
    argumentAssignments(words)
      .filter((assignment) => !holdsCommandLine(assignment))
      .map(({ word, value }) => [word, value]),
  );

/**
 * The words that name an original package at offsets no finding renamed or reported: an argument
 * of a program the tool does not know (`chronic openapi-typescript`), a script name of `npm run`,
 * or the one-word value of a variable passed to a program (`make GEN=openapi-typescript`). The
 * tool cannot tell what runs them, so each is a manual step, never silence. The value of an
 * assignment of the shell (`GEN=node_modules/.bin/openapi-typescript`) is read as a command line
 * of its own (shell-words.ts), so its word is none of them.
 */
export function unmigratedWordFindings(
  words: ShellCommand,
  handledOffsets: ReadonlySet<number>,
  locate: (offset: number) => string,
): WordStep[] {
  const values = unreadArgumentValues(words);
  const assignments = new Set(shellAssignments(words).map(({ word }) => word));
  const oldName = (word: ShellWord): string | undefined =>
    oldPackageWord(word.value) ?? (oldPackageWord(values.get(word) ?? "") && word.value);
  return words.flatMap((word) => {
    const name =
      handledOffsets.has(word.start) || assignments.has(word) ? undefined : oldName(word);
    return name === undefined
      ? []
      : [
          {
            offset: word.start,
            manualStep: { kind: "old-name-in-command", location: locate(word.start), word: name },
          },
        ];
  });
}
