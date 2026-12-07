import type { Finding, Locate } from "../argument-findings.js";
import { commandRoles } from "../command-roles.js";
import type { FileVariables } from "../file-variables.js";
import type { Invocation } from "../shell-invocations/invocation-finder.js";
import type { WordPart } from "../shell-lexer/word-parts.js";
import type { ShellWord } from "../shell-word-parts.js";
import { callerArgumentsSteps, passedFlags, UNKNOWN_CALLERS } from "./caller-arguments.js";

/**
 * The callers of a body in the same script, as the InvocationFinder reads it: the commands that
 * run a function by its name, the `sh -c 'script' name words…` whose words the script gets, and
 * the uses of an alias. Each gives the words it passes on.
 */

/** A caller: where it is, and the words it passes on to the body. */
export interface Caller {
  readonly at: number;
  readonly words: readonly string[];
  /** Whether the words are all it passes: a function's caller, not an entrypoint's. */
  readonly isComplete: boolean;
}

/** A shell parameter of all the caller's words: `$@`, `$*`, `${@:2}`. */
const ALL_ARGUMENTS_RE = /^\$\{?[@*](?:[:}][^}]*)?\}?$/;
/** A numbered shell parameter: `$1`, `${2:-x}`; not `$0`. */
const NUMBERED_RE = /^\$\{?[1-9]\d*(?:[:}][^}]*)?\}?$/;
/** An argument of a make `$(call …)`: `$(1)`, `${2}`, `$1`. */
const MAKE_ARGUMENT_RE = /^\$(?:[1-9]|[({][1-9]\d*[)}])$/;
/** A variable of make (`$(ARGS)`) or just (`{{ args }}`) as a whole word. */
const TOOL_VARIABLE_RE = /^(?:\$[({][A-Za-z_][\w.-]*[)}]|\{\{\s*[A-Za-z_][\w-]*\s*\}\})$/;
/** Task's words of its command line after `--`: `{{.CLI_ARGS}}`. */
const TASK_ARGUMENTS_RE = /^\{\{\s*\.CLI_ARGS\s*\}\}$/;
const ALIAS = "alias";
const ASSIGN = "=";
/** `-c`, or options with `c` among them (`-ec`): the next word is the script. */
const SCRIPT_OPTION_RE = /^-[a-bd-z]*c[a-z]*$/;

const programIndex = (words: readonly ShellWord[]): number | undefined =>
  commandRoles(words).program;

const programOf = (words: readonly ShellWord[]): ShellWord | undefined =>
  words[programIndex(words) ?? -1];

/** The words after the program of a command, as values. */
const passedOn = (words: readonly ShellWord[]): string[] =>
  words.slice((programIndex(words) ?? 0) + 1).map((word) => word.value);

/** The commands of a script that run the function `name`. */
const functionCallers = (name: string, invocations: readonly Invocation[]): Caller[] =>
  invocations
    .filter(({ words, functionName }) => functionName !== name && programOf(words)?.value === name)
    .map(({ words }) => ({
      at: (programOf(words) as ShellWord).start,
      words: passedOn(words),
      isComplete: true,
    }));

/** The `sh -c` whose script word holds a word of `inner`: its words after `$0` are the args. */
function shellScriptCaller(inner: Invocation, invocations: readonly Invocation[]): Caller[] {
  const at = inner.words[0]?.start ?? -1;
  for (const { words } of invocations) {
    const index = words.findIndex((word) => word.start <= at && at < word.end);
    const isScript = index > 0 && SCRIPT_OPTION_RE.test(words[index - 1]?.value ?? "");
    if (isScript && words !== inner.words) {
      // A Docker or Compose entrypoint gets more words from `docker run`: not all are shown.
      const passed = words.slice(index + 2).map((word) => word.value);
      return [{ at: words[index]?.start ?? at, words: passed, isComplete: false }];
    }
  }
  return [];
}

/** The callers of the body that holds a generator invocation, if the script shows them. */
export function shellCallers(inner: Invocation, invocations: readonly Invocation[]): Caller[] {
  const { functionName } = inner;
  if (functionName !== undefined) {
    return functionCallers(functionName, invocations);
  }
  return shellScriptCaller(inner, invocations);
}

/** The names that `alias` commands of a script define. */
function aliasNames(invocations: readonly Invocation[]): Set<string> {
  const names = invocations
    .filter(({ words }) => programOf(words)?.value === ALIAS)
    .flatMap(({ words }) => words.slice(1).map((word) => word.value.split(ASSIGN)[0] as string));
  return new Set(names);
}

/** Whether an invocation ends the text that holds it: the caller's words follow its last one. */
const endsHeldText = ({ lexed, script }: Invocation): boolean =>
  (lexed.at(-1)?.span.end ?? 0) >= script.text.trimEnd().length;

/** The steps at the uses of an alias that pass old flags, or at its value when it has no use. */
function aliasSteps(
  alias: string,
  value: Invocation,
  others: readonly Invocation[],
  locate: Locate,
) {
  const uses = others.filter(
    ({ words, heldBy }) => heldBy === undefined && words[0]?.value === alias,
  );
  if (uses.length === 0) {
    return callerArgumentsSteps(
      (programOf(value.words) as ShellWord).start,
      UNKNOWN_CALLERS,
      locate,
    );
  }
  return uses.flatMap(({ words }) =>
    callerArgumentsSteps(
      (words[0] as ShellWord).start,
      passedFlags(words.slice(1).map((w) => w.value)),
      locate,
    ),
  );
}

/**
 * The steps for aliases whose value ends in a generator invocation: bash appends the words of
 * each use to the value. `isGenerator` says which invocations run the generator.
 */
export function aliasFindings(
  invocations: readonly Invocation[],
  isGenerator: (invocation: Invocation) => boolean,
  locate: Locate,
): Finding[] {
  const aliases = aliasNames(invocations);
  return invocations.flatMap((invocation) => {
    const alias = invocation.heldBy?.find((name) => aliases.has(name));
    if (alias === undefined || !endsHeldText(invocation) || !isGenerator(invocation)) {
      return [];
    }
    return aliasSteps(alias, invocation, invocations, locate);
  });
}

/**
 * How a word passes the caller's words on as a whole, if it does (`$(1).yaml` does not):
 * `outside` is a hole whose variable the file gives no value, so the command line fills it.
 */
type Positional = "all" | "numbered" | "make" | "outside";

function positionalOf(
  text: string,
  parts: readonly WordPart[],
  isUnset: boolean,
): Positional | undefined {
  const [part, ...rest] = parts;
  if (part === undefined || rest.length > 0) {
    return undefined;
  }
  const written = text.slice(part.span.start, part.span.end);
  if (part.kind === "double-quoted") {
    // A quoted variable is one word, a value (`"$(SPEC)"`); only an unquoted one can split
    // into the caller's flags.
    return positionalOf(text, part.parts, false);
  }
  if (part.kind === "hole") {
    if (MAKE_ARGUMENT_RE.test(written)) {
      return "make";
    }
    return TASK_ARGUMENTS_RE.test(written) || (isUnset && TOOL_VARIABLE_RE.test(written))
      ? "outside"
      : undefined;
  }
  if (part.kind !== "param") {
    return undefined;
  }
  if (ALL_ARGUMENTS_RE.test(written)) {
    return "all";
  }
  return NUMBERED_RE.test(written) ? "numbered" : undefined;
}

/** Whether the file gives a word's variable no value: the command line or a caller fills it. */
export type IsUnset = (word: ShellWord) => boolean;

/** A word whose variable the file sets nowhere and whose holes have no known values. */
export const unsetIn =
  (variables: FileVariables): IsUnset =>
  (word) =>
    variables.referenceAt(word) === undefined && variables.holeValuesAt?.(word) === undefined;

/** The ways the words after the generator pass the caller's words on. */
const positionals = (invocation: Invocation, from: number, isUnset: IsUnset): Positional[] =>
  invocation.lexed.slice(from).flatMap((word, index) => {
    const unset = isUnset(invocation.words[from + index] as ShellWord);
    return positionalOf(invocation.script.text, word.parts, unset) ?? [];
  });

/** The steps of one generator invocation whose words pass its caller's words on. */
function generatorSteps(
  invocation: Invocation,
  program: number,
  context: { invocations: readonly Invocation[]; locate: Locate; isUnset: IsUnset },
): Finding[] {
  const { invocations, locate } = context;
  const kinds = positionals(invocation, program + 1, context.isUnset);
  if (kinds.length === 0) {
    return [];
  }
  const callers = shellCallers(invocation, invocations);
  if (callers.length > 0) {
    return callers.flatMap(({ at, words, isComplete }) => {
      const passed = passedFlags(words);
      const isSeen = isComplete || passed.flags.length > 0;
      return callerArgumentsSteps(at, isSeen ? passed : UNKNOWN_CALLERS, locate);
    });
  }
  // A numbered parameter of a caller the tool does not see is most often a value (a file).
  const isPassedOn = kinds.some((kind) => kind !== "numbered");
  const start = (invocation.words[program] as ShellWord).start;
  return isPassedOn ? callerArgumentsSteps(start, UNKNOWN_CALLERS, locate) : [];
}

/**
 * The caller steps of the generator invocations of a script. `programOf` gives the index of the
 * generator in an invocation, or undefined when it runs no generator.
 */
export function callerFindings(
  invocations: readonly Invocation[],
  programOf: (invocation: Invocation) => number | undefined,
  places: { locate: Locate; isUnset: IsUnset },
): Finding[] {
  const context = { invocations, ...places };
  return invocations.flatMap((invocation) => {
    const program = programOf(invocation);
    return program === undefined ? [] : generatorSteps(invocation, program, context);
  });
}
