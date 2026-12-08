import { type Finding, flagFindings, type Locate } from "../argument-findings.js";
import { commandRoles } from "../command-roles.js";
import { GENERATOR_VALUE_OPTIONS } from "../package-names.js";
import type { Invocation } from "../shell-invocations/invocation-finder.js";
import type { ShellWord } from "../shell-word-parts.js";
import { passedFlags } from "./caller-arguments.js";

/**
 * The callers of a function in the same script (`f -it`), and the renames of the old flags
 * they pass (ADR-048, sixteenth review). A caller in another function that passes on all its own
 * words (`f() { g "$@"; }`) passes those of each caller of that function, as far as the chain
 * goes; a chain that comes back to a function it passed is not followed again. Where every
 * caller writes its words as they are, and each function of the chain reads its parameters in
 * that one command only, the old flags reach the generator alone: they are renamed at the
 * callers, together with the generator's name. Else each caller gets a step that names them.
 */

/** A caller of a function: where it is, and the words it passes on to the body. */
export interface FunctionCaller {
  readonly at: number;
  /** The words, with the literal words of the functions that pass them on. */
  readonly words: readonly ShellWord[];
  /** Whether each function of the chain reads its parameters in the one command only. */
  readonly isOnlyReader: boolean;
}

/** The value of a word that is all the caller's words, quoted or not: `"$@"`, `$*`. */
const ALL_WORDS_RE = /^\$\{?[@*]\}?$/;
/** A parameter reference in a word's text: `$1`, `${2}`, `$@`, `$*`, `$#`. */
const PARAMETER_RE = /\$\{?[1-9@*#]/;
/** A whole word that is one parameter: `"$@"`, `$*`, `"$1"`, `${2}`. */
const PARAMETER_WORD_RE = /^\$\{?(?:[@*]|[1-9]\d*)\}?$/;

const programOf = (words: readonly ShellWord[]): ShellWord | undefined =>
  words[commandRoles(words).program ?? -1];

/** The words after the program of a command. */
const passedOn = (words: readonly ShellWord[]): ShellWord[] =>
  words.slice((commandRoles(words).program ?? 0) + 1);

/** Whether `command` is the only command of the function `name` that reads its parameters. */
function isOnlyReader(name: string, command: Invocation, invocations: readonly Invocation[]) {
  return invocations.every(
    (invocation) =>
      invocation.functionName !== name ||
      invocation.words === command.words ||
      !invocation.words.some((word) => PARAMETER_RE.test(word.raw)),
  );
}

/** The commands of a script that run the function `name` (above). */
export function functionCallers(
  name: string,
  invocations: readonly Invocation[],
  passed: ReadonlySet<string> = new Set([name]),
): FunctionCaller[] {
  return invocations
    .filter(({ words, functionName }) => functionName !== name && programOf(words)?.value === name)
    .flatMap((call): FunctionCaller[] => {
      const { words, functionName } = call;
      const own = passedOn(words);
      const isForwarding = own.some((word) => ALL_WORDS_RE.test(word.value));
      if (functionName === undefined || !isForwarding || passed.has(functionName)) {
        return [{ at: (programOf(words) as ShellWord).start, words: own, isOnlyReader: true }];
      }
      const literal = own.filter((word) => !ALL_WORDS_RE.test(word.value));
      const isOnly = isOnlyReader(functionName, call, invocations);
      const outer = functionCallers(functionName, invocations, new Set([...passed, functionName]));
      return outer.map((caller) => ({
        at: caller.at,
        words: [...literal, ...caller.words],
        isOnlyReader: caller.isOnlyReader && isOnly,
      }));
    });
}

/**
 * Whether the generator reads its parameters only as whole words (`"$@"`, `"$1"`) at a flag
 * place: a glued word (`"$1.yaml"`) or a word after a value option (`--redoc "$1"`) may give a
 * caller's word as a value. A word a caller passes that no parameter reads reaches nothing.
 */
function readsWholeWordsAsFlags(words: readonly ShellWord[]): boolean {
  return words.every(
    (word, index) =>
      !PARAMETER_RE.test(word.raw) ||
      (PARAMETER_WORD_RE.test(word.value) &&
        !GENERATOR_VALUE_OPTIONS.has(words[index - 1]?.value ?? "")),
  );
}

/**
 * The renames of the old flags that the callers of the generator's function pass, or undefined
 * where one of them is not sure to reach the generator alone (above).
 */
export function callerRenames(
  generator: Invocation,
  callers: readonly FunctionCaller[],
  invocations: readonly Invocation[],
  locate: Locate,
): Finding[] | undefined {
  const name = generator.functionName;
  const isAlone =
    name !== undefined &&
    isOnlyReader(name, generator, invocations) &&
    readsWholeWordsAsFlags(generator.words);
  const isSure = callers.every(
    ({ words, isOnlyReader: isOnly }) =>
      isOnly && passedFlags(words.map((word) => word.value)).isKnown,
  );
  if (!isAlone || !isSure) {
    return undefined;
  }
  const findings = callers.flatMap(({ words }) =>
    words.flatMap((word) => flagFindings(word, locate)),
  );
  return findings.some((finding) => finding.change === undefined) ? undefined : findings;
}
