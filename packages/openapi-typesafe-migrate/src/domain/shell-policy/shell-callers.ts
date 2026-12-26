import type { Finding, Locate } from "../argument-findings.js";
import { type OpenEdge, opened, openSet, withItems } from "../closed-set.js";
import { commandRoles } from "../command-roles.js";
import { GENERATOR_VALUE_OPTIONS } from "../generator-options.js";
import { baseNameOf } from "../launched-words.js";
import type { Invocation } from "../shell-invocations/invocation-finder.js";
import type { WordPart } from "../shell-lexer/word-parts.js";
import type { ShellWord } from "../shell-word-parts.js";
import { callerArgumentsSteps, passedFlags, splitFields } from "./caller-arguments.js";
import { setsFieldSeparator } from "./open-names.js";
import { positionalSet } from "./positional-sets.js";
import {
  callerRenames,
  definedAt,
  functionCallers,
  readsSplitParameters,
} from "./script-function-callers.js";
import type { CallerSite } from "./script-run-flags.js";
import type { ScriptCallerSites } from "./shell-effects.js";

/**
 * The callers of a body in the same script, as the InvocationFinder reads it: the commands that
 * run a function by its name, the `sh -c 'script' name words…` whose words the script gets, and
 * the uses of an alias. Each gives the words it passes on.
 */

/** A caller: where it is, and the words it passes on to the body. */
export interface Caller {
  readonly at: number;
  readonly words: readonly string[];
  /** Why it may pass more than its words (an entrypoint's run, an unknown IFS); none if all. */
  readonly edge: OpenEdge | undefined;
}

/** A shell parameter of all the caller's words: `$@`, `$*`, `${@:2}`. */
const ALL_ARGUMENTS_RE = /^\$\{?[@*](?:[:}][^}]*)?\}?$/;
/** A numbered shell parameter: `$1`, `${2:-x}`; not `$0`. */
const NUMBERED_RE = /^\$\{?[1-9]\d*(?:[:}][^}]*)?\}?$/;
/** An argument of a make `$(call …)`: `$(1)`, `${2}`, `$1`. */
const MAKE_ARGUMENT_RE = /^\$(?:[1-9]|[({][1-9]\d*[)}])$/;
const ALIAS = "alias";
const NO_VISIBLE_CALLER: OpenEdge = "no-visible-caller";
/** xargs's input, which the tool does not read. */
const UNREAD_SITE: OpenEdge = "unread-site";
/** The launcher that appends the words of its input to the command it runs. */
const INPUT_LAUNCHER = "xargs";
const OPTION_PREFIX = "-";
const ASSIGN = "=";
/** `-c`, or options with `c` among them (`-ec`): the next word is the script. */
const SCRIPT_OPTION_RE = /^-[a-bd-z]*c[a-z]*$/;

const programIndex = (words: readonly ShellWord[]): number | undefined =>
  commandRoles(words).program;

const programOf = (words: readonly ShellWord[]): ShellWord | undefined =>
  words[programIndex(words) ?? -1];

/** The `sh -c` whose script word holds a word of `inner`: its words after `$0` are the args. */
function shellScriptCaller(inner: Invocation, invocations: readonly Invocation[]): Caller[] {
  const at = inner.words[0]?.start ?? -1;
  for (const { words } of invocations) {
    const index = words.findIndex((word) => word.start <= at && at < word.end);
    const isScript = index > 0 && SCRIPT_OPTION_RE.test(words[index - 1]?.value ?? "");
    if (isScript && words !== inner.words) {
      // A Docker or Compose entrypoint gets more words from `docker run`: not all are shown.
      const passed = words.slice(index + 2).map((word) => word.value);
      return [{ at: words[index]?.start ?? at, words: passed, edge: "no-visible-caller" }];
    }
  }
  return [];
}

/** The callers of the body that holds a generator invocation, if the script shows them. */
export function shellCallers(inner: Invocation, invocations: readonly Invocation[]): Caller[] {
  const { functionName } = inner;
  if (functionName === undefined) {
    return shellScriptCaller(inner, invocations);
  }
  const callers = functionCallers(functionName, invocations, definedAt(inner));
  const isSplit = callers.isSplit || readsSplitParameters(inner.words);
  // With IFS set, the fields of a split word are not known (setsFieldSeparator).
  const isKnownSplit = !isSplit || !setsFieldSeparator(invocations);
  return callers.sites.map(({ at, words, passed }) => {
    if (passed !== undefined) {
      return { at, words: passed.items, edge: passed.kind === "open" ? passed.edge : undefined };
    }
    const values = words.map((word) => word.value);
    if (!isKnownSplit) {
      return { at, words: [], edge: "open-words" };
    }
    return { at, words: isSplit ? splitFields(values) : values, edge: undefined };
  });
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
      openSet(NO_VISIBLE_CALLER),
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
 * The steps for aliases whose value ends in a generator invocation, by the invocation: bash
 * appends the words of each use to the value. `isGenerator` says which invocations run the
 * generator.
 */
export function aliasFindings(
  invocations: readonly Invocation[],
  isGenerator: (invocation: Invocation) => boolean,
  locate: Locate,
): Map<Invocation, Finding[]> {
  const aliases = aliasNames(invocations);
  const found = new Map<Invocation, Finding[]>();
  for (const invocation of invocations) {
    const alias = invocation.heldBy?.find((name) => aliases.has(name));
    if (alias !== undefined && endsHeldText(invocation) && isGenerator(invocation)) {
      found.set(invocation, aliasSteps(alias, invocation, invocations, locate));
    }
  }
  return found;
}

/**
 * How a word passes the caller's words on as a whole, if it does (`$(1).yaml` does not). A
 * variable that the command line fills (`$(ARGS)`, `{{.CLI_ARGS}}`) blocks the rename instead
 * (word-knowledge.ts).
 */
type Positional = "all" | "numbered" | "make";

function positionalOf(text: string, parts: readonly WordPart[]): Positional | undefined {
  const [part, ...rest] = parts;
  if (part === undefined || rest.length > 0) {
    return undefined;
  }
  const written = text.slice(part.span.start, part.span.end);
  if (part.kind === "double-quoted") {
    return positionalOf(text, part.parts);
  }
  if (part.kind === "hole") {
    return MAKE_ARGUMENT_RE.test(written) ? "make" : undefined;
  }
  if (part.kind !== "param") {
    return undefined;
  }
  if (ALL_ARGUMENTS_RE.test(written)) {
    return "all";
  }
  return NUMBERED_RE.test(written) ? "numbered" : undefined;
}

/**
 * The ways the words after the generator pass the caller's words on. For words the tool does
 * not see (`isUnseen`), a numbered parameter is a flag only where a flag can stand: not the
 * value of an option that takes one (`-o "$2"`), nor the first word that is no option, the spec
 * (`openapi-typescript "$1"`), as word-knowledge.ts reads a variable.
 */
function positionals(invocation: Invocation, from: number, isUnseen: boolean): Positional[] {
  const found: Positional[] = [];
  let isValue = false;
  let isSpecSeen = false;
  for (const [index, word] of invocation.lexed.entries()) {
    const value = invocation.words[index]?.value ?? "";
    const kind = index < from ? undefined : positionalOf(invocation.script.text, word.parts);
    const isOption = value.startsWith(OPTION_PREFIX);
    const isFlagPlace = !isUnseen || (!isValue && isSpecSeen);
    if (kind !== undefined && (kind !== "numbered" || isFlagPlace)) {
      found.push(kind);
    }
    if (index >= from) {
      isSpecSeen ||= !isValue && !isOption;
      isValue = GENERATOR_VALUE_OPTIONS.has(value);
    }
  }
  return found;
}

/** The script whose callers are read: its commands, where they are, and its seen runs. */
export interface CallerScript {
  readonly invocations: readonly Invocation[];
  readonly locate: Locate;
  /** The places of the project that run the script or call its functions, where read. */
  readonly sites?: ScriptCallerSites | undefined;
  /** The findings of each command: a renamed generator name takes its callers' flags along. */
  readonly findings?: ReadonlyMap<Invocation, readonly Finding[]>;
}

/**
 * The renames of the old flags that a function's callers pass to the generator in its body,
 * where they reach it alone (script-function-callers.ts) and its name is renamed too, so both
 * change together; undefined where a step is given instead.
 */
function calledRenames(invocation: Invocation, script: CallerScript): Finding[] | undefined {
  const { functionName } = invocation;
  const own = script.findings?.get(invocation) ?? [];
  const isRenamed = own.some(({ change }) => change?.kind === "command-renamed");
  if (functionName === undefined || !isRenamed) {
    return undefined;
  }
  const { invocations, locate } = script;
  const callers = functionCallers(functionName, invocations, definedAt(invocation));
  return callers.sites.length === 0
    ? undefined
    : callerRenames(invocation, callers, invocations, locate);
}

/** The places outside the script that run its body: a call of its function, or a run of it. */
function outerSites(invocation: Invocation, script: CallerScript): readonly CallerSite[] {
  const { functionName } = invocation;
  const { sites } = script;
  if (sites === undefined) {
    return [];
  }
  return functionName === undefined ? sites.runs() : sites.ofFunction(functionName);
}

/**
 * The steps of a body whose callers are outside the script: one at each place the project shows
 * (`package.json:3`) that passes old flags or words the tool does not see, naming the flags; with
 * no such place, one at the generator, since anyone may run the script with any words.
 */
function outsideSteps(invocation: Invocation, program: number, script: CallerScript) {
  const sites = outerSites(invocation, script);
  const start = (invocation.words[program] as ShellWord).start;
  if (sites.length > 0) {
    return sites.flatMap(({ location, passed }) =>
      callerArgumentsSteps(start, passed, () => location),
    );
  }
  const isPassedOn = positionals(invocation, program + 1, true).length > 0;
  return isPassedOn ? callerArgumentsSteps(start, openSet(NO_VISIBLE_CALLER), script.locate) : [];
}

/** The old flags that the callers of the body of a generator invocation pass, as far as seen. */
function callerFlags(invocation: Invocation, script: CallerScript): readonly string[] {
  const callers = shellCallers(invocation, script.invocations);
  return callers.length === 0
    ? outerSites(invocation, script).flatMap(({ passed }) => passed.items)
    : callers.flatMap(({ words }) => passedFlags(words).items);
}

/** The steps of one generator invocation whose words pass its caller's words on. */
function generatorSteps(invocation: Invocation, program: number, script: CallerScript) {
  const { invocations, locate } = script;
  if (positionals(invocation, program + 1, false).length === 0) {
    return [];
  }
  // The body's own `set -- …` gives its parameters (positional-sets.ts).
  const set = positionalSet(invocation, invocations);
  if (set !== undefined) {
    const flags = set.keepsCallerWords ? callerFlags(invocation, script) : [];
    const passed = withItems(set.passed, [...new Set([...set.passed.items, ...flags])]);
    return callerArgumentsSteps(set.at, passed, locate);
  }
  const renames = calledRenames(invocation, script);
  if (renames !== undefined) {
    return renames;
  }
  const callers = shellCallers(invocation, invocations);
  if (callers.length > 0) {
    return callers.flatMap(({ at, words, edge }) => {
      const passed = passedFlags(words);
      return callerArgumentsSteps(at, edge === undefined ? passed : opened(passed, edge), locate);
    });
  }
  return outsideSteps(invocation, program, script);
}

/**
 * The caller findings of each generator invocation of a script: its steps and the renames of the
 * flags its callers pass. `programOf` gives the index of the generator in an invocation, or
 * undefined when it runs no generator.
 */
export function callerFindings(
  script: CallerScript,
  programOf: (invocation: Invocation) => number | undefined,
): Map<Invocation, Finding[]> {
  const found = new Map<Invocation, Finding[]>();
  for (const invocation of script.invocations) {
    const program = programOf(invocation);
    if (program !== undefined) {
      found.set(invocation, [
        ...inputSteps(invocation, program, script.locate),
        ...generatorSteps(invocation, program, script),
      ]);
    }
  }
  return found;
}

/**
 * The step of a generator that `xargs` runs (ADR-048, twenty-first review): xargs appends the
 * words of its input to the generator's, and the tool does not read that input.
 */
function inputSteps(invocation: Invocation, program: number, locate: Locate) {
  const launchers = invocation.words.slice(0, program);
  const isFed = launchers.some(({ value }) => baseNameOf(value) === INPUT_LAUNCHER);
  const start = (invocation.words[program] as ShellWord).start;
  return isFed ? callerArgumentsSteps(start, openSet(UNREAD_SITE), locate) : [];
}
