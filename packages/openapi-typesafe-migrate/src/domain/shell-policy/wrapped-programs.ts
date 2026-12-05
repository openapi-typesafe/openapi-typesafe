import { LAUNCHERS } from "../command-launchers.js";
import { commandRoles } from "../command-roles.js";
import { packageReference } from "../old-package-words.js";
import { GENERATOR_COMMAND } from "../package-names.js";
import { programPath } from "../program-paths.js";
import type { ShellCommand, ShellWord } from "../shell-word-parts.js";
import { type Decision, decide, type PolicyWord } from "./decide.js";

/**
 * A program that the tool does not know (`chronic`, `nice`) may run its first argument, and a
 * launcher among its arguments (`chronic npx …`) runs the word after its options. Those words
 * are arguments to the policy, and in an argument some forms are no name: a Windows suffix
 * (`echo openapi-typescript.cmd` writes text) or half of the name glued to an expansion that
 * may complete it (`openapi-${K:-typescript}`). But where such a word may run as a program, it
 * is also decided as one, with a step in place of a rename: the tool cannot tell whether it
 * runs (ADR-048, step 3 review and step 4 fuzz).
 */

/** The programs whose arguments are text they write, never a program they run. */
const WRITERS: ReadonlySet<string> = new Set(["echo", "printf"]);
const LAUNCHER_FIRST_WORDS: ReadonlySet<string> = new Set(
  LAUNCHERS.map((launcher) => launcher.words[0] as string),
);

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

const OLD_NAME_STEP: Decision = { kind: "step", step: "old-name-in-command" };
const IGNORE: Decision = { kind: "ignore" };

/** Whether a word is the generator's name with a Windows suffix (`openapi-typescript.cmd`). */
function isWindowsGenerator(word: ShellWord): boolean {
  const { path, suffix } = programPath(word);
  const name = path.slice(0, path.length - suffix.length);
  return suffix !== "" && packageReference(name).name === GENERATOR_COMMAND;
}

/**
 * The decision on a wrapped word: what the policy decides on it as an argument, else the step
 * it gives it as a program. A word the policy would rename as a program stays an argument (a
 * path such as a URL that ends in the name is text more often than a program), but for the
 * generator's name with a Windows suffix, which gets a step.
 */
export function wrappedDecision(policy: PolicyWord): Decision {
  const asArgument = decide(policy, "argument");
  if (asArgument.kind !== "ignore") {
    return asArgument;
  }
  const asProgram = decide(policy, "program");
  if (asProgram.kind !== "rename") {
    return asProgram;
  }
  return isWindowsGenerator(policy.word) ? OLD_NAME_STEP : IGNORE;
}

/** The words of a command that may run as programs though no role reads them as one. */
export function wrappedProgramWords(words: ShellCommand): ReadonlySet<ShellWord> {
  const { program } = commandRoles(words);
  return new Set(program === undefined ? [] : wrappedPrograms(words, program));
}
