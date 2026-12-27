import { type OpenEdge, opened, openSet } from "../closed-set.js";
import { commandRoles } from "../command-roles.js";
import { type CommandScope, parentOf } from "../shell-invocations/command-scopes.js";
import type { Invocation } from "../shell-invocations/found-invocations.js";
import { shellOptionWidth } from "../shell-scripts.js";
import { type PassedFlags, passedFlags } from "./caller-arguments.js";

/**
 * What a script's or a function's own commands make its positional parameters (`$1`, `"$@"`)
 * where a command of the same body reads them: `set -- -it` or `set a b` gives them, and
 * `shift` drops some. The last such command before the use decides: a `set` on every path of
 * the body gives its words; any other (`shift`, a `set` in a branch) leaves words the tool does
 * not know, with the old flags it sees named. With none, the body's callers give them. A
 * function has parameters of its own (ADR-048, sixteenth review): `f() { set -- -it; gen "$@"; }`
 * reads the `set` of `f`, not the script's.
 */

const SET = "set";
const SHIFT = "shift";
/** A change that may not run: the parameters may still be the callers' words, unseen. */
const MAYBE_CALLER_WORDS: OpenEdge = "no-visible-caller";
const END_OF_OPTIONS = "--";
const SINGLE_DASH = "-";
const OPTION_RE = /^[-+]/;
/** A literal count of a `shift`. */
const SHIFT_COUNT_RE = /^\d{1,3}$/;
/** The scopes that run in the shell of the body they are written in (command-scopes.ts). */
const SAME_SHELL_SCOPES: ReadonlySet<CommandScope["kind"]> = new Set(["branch", "loop"]);
/** The scopes whose parameters are their own: the script's, and a function's. */
const OWNER_SCOPES: ReadonlySet<CommandScope["kind"]> = new Set(["script", "function"]);

/** The words a `set` command gives the positional parameters, or undefined if it gives none. */
function setWords(values: readonly string[]): string[] | undefined {
  for (let at = 0; at < values.length; at += 1) {
    const value = values[at] as string;
    if (value === END_OF_OPTIONS || value === SINGLE_DASH) {
      return values.slice(at + 1);
    }
    if (!OPTION_RE.test(value)) {
      return values.slice(at);
    }
    at += shellOptionWidth(value) - 1;
  }
  return undefined;
}

/**
 * The body whose parameters a command changes: the script or the function it runs in, through
 * branches and loops only; undefined in a subshell or a second shell, whose changes stay there.
 */
function changedOwner({ scope }: Invocation): CommandScope | undefined {
  for (let at: CommandScope | undefined = scope; at !== undefined; at = parentOf(at)) {
    if (OWNER_SCOPES.has(at.kind)) {
      return at;
    }
    if (!SAME_SHELL_SCOPES.has(at.kind)) {
      return undefined;
    }
  }
  return undefined;
}

/**
 * The body whose parameters a use reads: the script or the function it runs in, also from a
 * subshell, which has its parent's; undefined in a second shell, which has its own.
 */
function readOwner({ scope }: Invocation): CommandScope | undefined {
  for (let at: CommandScope | undefined = scope; at !== undefined; at = parentOf(at)) {
    if (OWNER_SCOPES.has(at.kind)) {
      return at;
    }
    if (at.kind === "shell") {
      return undefined;
    }
  }
  return undefined;
}

/** Whether two scopes are the same body: the script, or one function's body. */
const isSameOwner = (left: CommandScope, right: CommandScope): boolean =>
  left.kind === right.kind &&
  (left.kind !== "function" || (right.kind === "function" && left.span.start === right.span.start));

const programName = ({ words }: Invocation): string | undefined =>
  words[commandRoles(words).program ?? -1]?.value;

/** What a command does to the parameters of `owner`: gives words, or changes them unknown. */
function positionalChange(invocation: Invocation, owner: CommandScope): PassedFlags | undefined {
  const { words } = invocation;
  const program = commandRoles(words).program;
  const name = programName(invocation);
  const changed = changedOwner(invocation);
  if (program === undefined || (name !== SET && name !== SHIFT) || changed === undefined) {
    return undefined;
  }
  const given = name === SET ? setWords(words.slice(program + 1).map((w) => w.value)) : [];
  if (given === undefined || !isSameOwner(changed, owner)) {
    return undefined;
  }
  const isSure = name === SET && invocation.isOnEveryPath && invocation.scope === changed;
  const passed = passedFlags(given);
  return isSure ? passed : opened(passed, MAYBE_CALLER_WORDS);
}

/** Whether a command is in a loop, which may run it again before an earlier command. */
function isInLoop({ scope }: Invocation): boolean {
  for (let at: CommandScope | undefined = scope; at !== undefined; at = parentOf(at)) {
    if (at.kind === "loop") {
      return true;
    }
  }
  return false;
}

/** What a body's own commands make the parameters a use reads (below). */
export interface PositionalSet {
  /** Where the last change before the use is. */
  readonly at: number;
  /** The words it gives, or the old flags of every change since the last sure `set`. */
  readonly passed: PassedFlags;
  /** Whether no sure `set` comes before: the callers' words may still reach the use. */
  readonly keepsCallerWords: boolean;
  /** Whether every change since the last sure `set` is a `shift`, which only drops words. */
  readonly isOnlyShift: boolean;
}

/** The `set` and `shift` commands of a script, found once per script. */
const CHANGERS = new WeakMap<readonly Invocation[], readonly Invocation[]>();

function changersOf(invocations: readonly Invocation[]): readonly Invocation[] {
  const known = CHANGERS.get(invocations);
  if (known !== undefined) {
    return known;
  }
  const found = invocations.filter((invocation) => {
    const name = programName(invocation);
    return name === SET || name === SHIFT;
  });
  CHANGERS.set(invocations, found);
  return found;
}

/** The changes of the parameters of the use's body before it, in the order they are written. */
function changesBefore(use: Invocation, owner: CommandScope, invocations: readonly Invocation[]) {
  const at = use.words[0]?.start ?? 0;
  return changersOf(invocations)
    .map((invocation) => ({ invocation, start: invocation.words[0]?.start ?? 0 }))
    .filter(({ invocation, start }) => start < at || isInLoop(invocation))
    .flatMap(({ invocation, start }) => {
      const passed = positionalChange(invocation, owner);
      const isShift = programName(invocation) === SHIFT;
      return passed === undefined ? [] : [{ at: start, passed, isShift }];
    })
    .sort((left, right) => left.at - right.at);
}

/** The words a `shift` drops: 1, or its literal count; undefined for any other command. */
function shiftCount({ words }: Invocation): number | undefined {
  const program = commandRoles(words).program ?? 0;
  const [count, ...rest] = words.slice(program + 1).map((word) => word.value);
  if (words[program]?.value !== SHIFT || rest.length > 0) {
    return undefined;
  }
  return count === undefined ? 1 : SHIFT_COUNT_RE.test(count) ? Number(count) : undefined;
}

/**
 * The words that the `shift` commands of its body drop before `use` reads its parameters,
 * where every change before it is such a `shift` that runs once on every path (call graph,
 * "Positions"): `f() { shift; gen "$@"; }` reads its callers' words from the second. Undefined
 * where a `set`, a `shift` in a branch or a loop, or a computed count leaves them unknown.
 */
export function sureShift(use: Invocation, invocations: readonly Invocation[]): number | undefined {
  const owner = readOwner(use);
  const at = use.words[0]?.start ?? 0;
  let total = 0;
  for (const changer of changersOf(invocations)) {
    const changed = changedOwner(changer);
    const isBefore = (changer.words[0]?.start ?? 0) < at || isInLoop(changer);
    if (owner === undefined || changed === undefined || !isSameOwner(changed, owner) || !isBefore) {
      continue;
    }
    const count = shiftCount(changer);
    const isSure = changer.isOnEveryPath && changer.scope === changed && !isInLoop(changer);
    if (count === undefined || !isSure) {
      return undefined;
    }
    total += count;
  }
  return total;
}

/**
 * What the commands of its body before `use` make the parameters it reads, and where;
 * undefined where none changes them, so the callers decide. A change in a loop may come before
 * the use on a later round, wherever it is written. Past a `shift` or a `set` in a branch, the
 * words of the earlier changes may still reach the use, so their old flags are named too.
 */
export function positionalSet(use: Invocation, invocations: readonly Invocation[]) {
  const owner = readOwner(use);
  const changes = owner === undefined ? [] : changesBefore(use, owner, invocations);
  const last = changes.at(-1);
  if (last === undefined || last.passed.kind === "closed") {
    return last === undefined
      ? undefined
      : { at: last.at, passed: last.passed, keepsCallerWords: false, isOnlyShift: false };
  }
  const sure = changes.findLastIndex(({ passed }) => passed.kind === "closed");
  const since = changes.slice(Math.max(sure, 0));
  const flags = [...new Set(since.flatMap(({ passed }) => passed.items))];
  const passed = openSet(MAYBE_CALLER_WORDS, flags);
  const isOnlyShift = sure < 0 && since.every(({ isShift }) => isShift);
  return { at: last.at, passed, keepsCallerWords: sure < 0, isOnlyShift } satisfies PositionalSet;
}
