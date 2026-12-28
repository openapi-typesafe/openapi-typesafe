import { commandRoles } from "../command-roles.js";
import { type CommandScope, parentOf } from "../shell-invocations/command-scopes.js";
import type { Invocation } from "../shell-invocations/found-invocations.js";
import type { ShellCommand } from "../shell-word-parts.js";
import { isSourceCommand } from "./source-paths.js";

/**
 * Whether a command runs the builtin or program its name names, or code of the project in its
 * place (ADR-048, sixth review of stage 1). A function of the text with that name runs instead
 * (`shift() { :; }`, also one an eval of written text defines, and one defined after a body
 * that calls it), so does an alias of it (`alias shift=:`); `command` and `builtin` before the
 * name skip both. `enable -n shift` turns the builtin off for any command. A file the tool reads
 * that a source runs gives its functions too (sourced-functions.ts). A source the tool does not
 * read, an eval of text the run gives, and an alias or `enable` of a name the run computes may
 * define or turn off anything: a command after one, or in a function body, which may run later,
 * may run any code. This is the one rule of it: the reading of writes (command-writes.ts), of
 * `shift` and `set` (positional-sets.ts) and of script calls (script-call-findings.ts) ask it.
 */

/** The functions of the files a text sources that the tool reads, by name. */
export interface SourcedFunctionNames {
  readonly has: (name: string) => boolean;
  /** Whether the tool reads the file a source command runs. */
  readonly isRead: (invocation: Invocation) => boolean;
}

/** What may run in place of the builtins and programs of one text. */
export interface BuiltinReplacements {
  /** Whether the command may run other code than the builtin or program at `program`. */
  readonly isReplaced: (invocation: Invocation, program: number) => boolean;
  /** Whether the command may run code the tool does not read: after unshown code. */
  readonly isAfterUnshown: (invocation: Invocation) => boolean;
  /** The functions of the text, by name: a call of one runs its body. */
  readonly functions: ReadonlySet<string>;
  /** Whether a name may run a function of the project: the text's or a sourced file's. */
  readonly isFunction: (name: string) => boolean;
  /**
   * The functions of the project a program the run names (`$f`) may run: the text's own, or
   * undefined where it may run any code, after a source (whose file may define any function)
   * or after code the tool does not read.
   */
  readonly namedFunctions: (invocation: Invocation) => ReadonlySet<string> | undefined;
  /**
   * Whether a command of this name may run other code than its builtin or program somewhere in
   * the text: for code that runs at any time, such as a `trap` action (deferred-writes.ts).
   */
  readonly mayRunOther: (name: string) => boolean;
}

/** The names a text takes over: by functions and aliases, and by `enable -n`. */
interface TakenNames {
  readonly taken: Set<string>;
  readonly disabled: Set<string>;
  /** Where the first command that runs code the tool does not read starts, if any. */
  unshownAt: number;
}

const ALIAS = "alias";
const ENABLE = "enable";
const EVAL = "eval";
/** `enable -n` turns builtins off; `-f` loads new ones from a file. */
const DISABLING_OPTION_RE = /^-[A-Za-z]*[nf]/;
const OPTION_PREFIX = "-";
const ASSIGN = "=";
/** A word the run computes: an expansion or a command substitution. */
const COMPUTED_RE = /[$`]/;
const WRAPPERS: ReadonlySet<string> = new Set(["command", "builtin"]);

/** Whether `command` or `builtin` comes before a program: it skips functions and aliases. */
export const isWrappedAt = (words: ShellCommand, program: number): boolean =>
  WRAPPERS.has(words[program - 1]?.value ?? "");
/** The names of a text none of whose sources the tool reads. */
export const NO_SOURCED_FUNCTIONS: SourcedFunctionNames = { has: () => false, isRead: () => false };

/** The names of the functions a text defines, from the scopes of its commands. */
export function definedFunctions(invocations: readonly Invocation[]): Set<string> {
  const defined = new Set<string>();
  for (const { scope } of invocations) {
    for (let current: CommandScope | undefined = scope; current; current = parentOf(current)) {
      if (current.kind === "function") {
        defined.add(current.name);
      }
    }
  }
  return defined;
}

/** Whether a command is in a function body, which may run after any later command. */
export function isInFunction({ scope }: Invocation): boolean {
  for (let current: CommandScope | undefined = scope; current; current = parentOf(current)) {
    if (current.kind === "function") {
      return true;
    }
  }
  return false;
}

/** Whether a command is an eval of text the run gives, which may run any code. */
export function isOpenEval(words: ShellCommand): boolean {
  const program = commandRoles(words).program ?? -1;
  return (
    words[program]?.value === EVAL &&
    words.slice(program + 1).some((word) => COMPUTED_RE.test(word.raw))
  );
}

/**
 * Adds the names an `alias` or `enable -n` command takes over; false where the run computes
 * one, so it may take over any name.
 */
function addTaken(words: ShellCommand, program: number, names: TakenNames): boolean {
  const after = words.slice(program + 1);
  const operands = after.filter((word) => !word.value.startsWith(OPTION_PREFIX));
  if (operands.some((word) => COMPUTED_RE.test(word.raw))) {
    return false;
  }
  if (words[program]?.value === ALIAS) {
    for (const word of operands) {
      names.taken.add(word.value.split(ASSIGN)[0] ?? "");
    }
  } else if (after.some((word) => DISABLING_OPTION_RE.test(word.value))) {
    for (const word of operands) {
      names.disabled.add(word.value);
    }
  }
  return true;
}

/** Whether an `alias` or `enable` may take over any name, adding the names it does take over. */
function takesAnyName(words: ShellCommand, names: TakenNames): boolean {
  const program = commandRoles(words).program;
  const name = words[program ?? -1]?.value;
  const isTaking = program !== undefined && (name === ALIAS || name === ENABLE);
  return isTaking && !addTaken(words, program, names);
}

/** Whether a command may run code the tool does not read (above), adding what it takes over. */
function runsUnshown(invocation: Invocation, sourced: SourcedFunctionNames, names: TakenNames) {
  const { words } = invocation;
  return isSourceCommand(words)
    ? !sourced.isRead(invocation)
    : isOpenEval(words) || takesAnyName(words, names);
}

/**
 * Whether the aliases and `enable` commands of a text may take over one of `builtins`: in a
 * sourced file they change what the script that sources it runs by that name.
 */
export function takesOverBuiltin(
  invocations: readonly Invocation[],
  builtins: { readonly has: (name: string) => boolean },
): boolean {
  const names: TakenNames = { taken: new Set(), disabled: new Set(), unshownAt: 0 };
  const isAny = invocations.map(({ words }) => takesAnyName(words, names)).includes(true);
  return isAny || [...names.taken, ...names.disabled].some((name) => builtins.has(name));
}

/** The names a text takes over from their builtins and programs (above). */
function takenNames(invocations: readonly Invocation[], sourced: SourcedFunctionNames) {
  const names: TakenNames = {
    taken: definedFunctions(invocations),
    disabled: new Set(),
    unshownAt: Number.POSITIVE_INFINITY,
  };
  for (const invocation of invocations) {
    if (runsUnshown(invocation, sourced, names)) {
      names.unshownAt = Math.min(names.unshownAt, invocation.words[0]?.start ?? 0);
    }
  }
  return names;
}

/** The replacements of one text (above), given the functions of the files it sources. */
export function builtinReplacements(
  invocations: readonly Invocation[],
  sourced: SourcedFunctionNames = NO_SOURCED_FUNCTIONS,
): BuiltinReplacements {
  const names = takenNames(invocations, sourced);
  const functions = definedFunctions(invocations);
  const hasUnshown = names.unshownAt !== Number.POSITIVE_INFINITY;
  const isAfterUnshown = (invocation: Invocation): boolean =>
    hasUnshown && (isInFunction(invocation) || (invocation.words[0]?.start ?? 0) > names.unshownAt);
  const isFunction = (name: string): boolean => functions.has(name) || sourced.has(name);
  const isReplaced = (invocation: Invocation, program: number): boolean => {
    const { words } = invocation;
    const name = words[program]?.value ?? "";
    const isWrapped = isWrappedAt(words, program);
    const isTaken = names.taken.has(name) || sourced.has(name);
    return names.disabled.has(name) || (!isWrapped && isTaken) || isAfterUnshown(invocation);
  };
  const hasSource = invocations.some(({ words }) => isSourceCommand(words));
  const namedFunctions = (invocation: Invocation): ReadonlySet<string> | undefined =>
    hasSource || isAfterUnshown(invocation) ? undefined : functions;
  const mayRunOther = (name: string): boolean =>
    names.disabled.has(name) || isFunction(name) || names.taken.has(name) || hasUnshown;
  return { isReplaced, isAfterUnshown, functions, isFunction, namedFunctions, mayRunOther };
}
