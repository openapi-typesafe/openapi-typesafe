import { LAUNCHERS } from "../command-launchers.js";
import { commandRoles } from "../command-roles.js";
import { packageReference } from "../old-package-words.js";
import { GENERATOR_COMMAND } from "../package-names.js";
import { programPath } from "../program-paths.js";
import type { ShellCommand, ShellWord } from "../shell-word-parts.js";

/**
 * A program that the tool does not know (`chronic`, `nice`) may run its first argument, and a
 * launcher among its arguments (`chronic npx …`) runs the word after its options. Those words
 * are arguments to the policy, and in an argument a Windows suffix form (`openapi-typescript.cmd`)
 * is no name: `echo openapi-typescript.cmd` writes text. But where such a word may run as a
 * program, the generator named with a Windows suffix gets a step, never a rename: the tool
 * cannot tell whether it runs (ADR-048, step 3 review).
 */

/** The programs whose arguments are text they write, never a program they run. */
const WRITERS: ReadonlySet<string> = new Set(["echo", "printf"]);
const LAUNCHER_FIRST_WORDS: ReadonlySet<string> = new Set(
  LAUNCHERS.map((launcher) => launcher.words[0] as string),
);

/** Whether a word is the generator's name with a Windows suffix (`openapi-typescript.cmd`). */
function isWindowsGenerator(word: ShellWord): boolean {
  const { path, suffix } = programPath(word);
  const name = path.slice(0, path.length - suffix.length);
  return suffix !== "" && packageReference(name).name === GENERATOR_COMMAND;
}

/**
 * The words of a command that may run as programs though the policy reads them as arguments:
 * the first argument of a program it does not know, and what the first launcher among the
 * arguments runs. A writer's arguments are text.
 */
function wrappedPrograms(words: ShellCommand, program: number): ShellWord[] {
  const wrapper = words[program];
  if (wrapper === undefined || WRITERS.has(wrapper.value)) {
    return [];
  }
  const launcher = words.findIndex(
    (word, index) => index > program && LAUNCHER_FIRST_WORDS.has(word.value),
  );
  // A word that only starts a launcher's words (`npm test`) is its own program: no generator.
  const launched = launcher === -1 ? undefined : commandRoles(words.slice(launcher)).program;
  const runs = launched === undefined ? [] : [words[launcher + launched]];
  return [words[program + 1], ...runs].filter((word): word is ShellWord => word !== undefined);
}

/** The words of a command that may run the generator named with a Windows suffix. */
export function wrappedWindowsGenerators(words: ShellCommand): ReadonlySet<ShellWord> {
  const { program } = commandRoles(words);
  const wrapped = program === undefined ? [] : wrappedPrograms(words, program);
  return new Set(wrapped.filter(isWindowsGenerator));
}
