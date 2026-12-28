import {
  type CallerWords,
  NO_SHIFT,
  type ParameterShift,
  thenShift,
} from "../call-graph/parameter-shifts.js";
import { type OpenEdge, opened, openSet } from "../closed-set.js";
import { commandRoles } from "../command-roles.js";
import { type CommandScope, parentOf, SCOPE_KINDS } from "../shell-invocations/command-scopes.js";
import type { Invocation } from "../shell-invocations/found-invocations.js";
import { shellOptionWidth } from "../shell-scripts.js";
import { type PassedFlags, passedFlags } from "./caller-arguments.js";
import {
  type Changer,
  changersOf,
  type ParameterText,
  readOnce,
  SET,
  SHIFT,
  UNKNOWN_CHANGE,
} from "./positional-changers.js";

/**
 * What a body's own commands make its positional parameters (`$1`, `"$@"`) where a command
 * reads them: `set -- -it` or `set a b` gives them, and `shift` drops some. The commands that
 * count are those of the use's frame (docs/architecture/migrate-call-graph.md, "One reading of
 * words"): the subshells it runs in, up to the owner of the parameters, a script, a function
 * or a second shell (`sh -c`). A subshell starts with its parent's parameters and changes only
 * its own: `( shift; gen "$1" )` reads the second word, `( shift ); gen "$1"` the first. The
 * last change before the use decides: a `set` on every path gives its words; any other (`shift`,
 * a `set` in a branch) leaves words the tool does not know, with the old flags it sees named.
 * With none, the owner's callers give them.
 */

/** A change that may not run: the parameters may still be the callers' words, unseen. */
const MAYBE_CALLER_WORDS: OpenEdge = "no-visible-caller";
/** A change by code the tool does not read: the words are what the run computes. */
const RUN_WORDS: OpenEdge = "open-words";
const END_OF_OPTIONS = "--";
const SINGLE_DASH = "-";
const OPTION_RE = /^[-+]/;
/** A literal count of a `shift`. */
const SHIFT_COUNT_RE = /^\d{1,3}$/;
/** The scopes whose parameters are their own: the script's, a function's, a second shell's. */
const OWNER_SCOPES: ReadonlySet<CommandScope["kind"]> = new Set(["script", "function", "shell"]);

/** The scope a command's changes of the parameters stay in: through branches and loops. */
function frameOf(scope: CommandScope): CommandScope {
  let at = scope;
  for (let parent = parentOf(at); SCOPE_KINDS[at.kind].isPartOfOuter && parent; ) {
    at = parent;
    parent = parentOf(at);
  }
  return at;
}

/** Whether two frames are the same: one object, or the script, or one function's body. */
function isSameScope(left: CommandScope, right: CommandScope): boolean {
  if (left === right || (left.kind === "script" && right.kind === "script")) {
    return true;
  }
  return (
    left.kind === "function" && right.kind === "function" && left.span.start === right.span.start
  );
}

/** The frames whose changes a place reads, from its own up to the owner (above). */
export interface ParameterFrame {
  readonly chain: readonly CommandScope[];
  /** The script, function or second shell whose callers give the parameters. */
  readonly owner: CommandScope;
}

/** The frame of a place in a body (above). */
export function parameterFrame(scope: CommandScope): ParameterFrame {
  const chain: CommandScope[] = [];
  for (let at: CommandScope | undefined = frameOf(scope); at; ) {
    chain.push(at);
    if (OWNER_SCOPES.has(at.kind)) {
      return { chain, owner: at };
    }
    const parent = parentOf(at);
    at = parent === undefined ? undefined : frameOf(parent);
  }
  return { chain, owner: chain.at(-1) ?? scope };
}

/** Whether a scope's commands read the parameters of the same owner as the frame. */
export const isSameOwner = (scope: CommandScope, frame: ParameterFrame): boolean =>
  isSameScope(parameterFrame(scope).owner, frame.owner);

/** Whether a change written in `scope` changes the parameters the frame reads. */
const changesFrame = (scope: CommandScope, frame: ParameterFrame): boolean =>
  frame.chain.some((one) => isSameScope(one, frameOf(scope)));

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

/** Whether a command is in a loop of its own frame, which may run it again before. */
function isInLoop({ scope }: Invocation): boolean {
  const frame = frameOf(scope);
  for (let at: CommandScope | undefined = scope; at && at !== frame; at = parentOf(at)) {
    if (at.kind === "loop") {
      return true;
    }
  }
  return false;
}

/** Whether a change runs once on every path of its frame. */
const isSureChange = (changer: Invocation): boolean =>
  changer.isOnEveryPath && changer.scope === frameOf(changer.scope) && !isInLoop(changer);

/** What a command does to the parameters of the frame: gives words, or changes them unknown. */
function positionalChange(changer: Changer, frame: ParameterFrame): PassedFlags | undefined {
  const { invocation, kind } = changer;
  const { words } = invocation;
  const program = commandRoles(words).program ?? 0;
  const values = words.slice(program + 1).map((word) => word.value);
  const given = kind === SET ? setWords(values) : [];
  if (given === undefined || !changesFrame(invocation.scope, frame)) {
    return undefined;
  }
  if (kind === UNKNOWN_CHANGE) {
    return openSet(RUN_WORDS);
  }
  const passed = passedFlags(given);
  return kind === SET && isSureChange(invocation) ? passed : opened(passed, MAYBE_CALLER_WORDS);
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

/** A place of a body where its parameters are read: a command, or a `for` loop's list. */
export interface ParameterPlace {
  readonly scope: CommandScope;
  readonly at: number;
}

const startOf = (invocation: Invocation): number => invocation.words[0]?.start ?? 0;

const placeOf = (use: Invocation): ParameterPlace => ({ scope: use.scope, at: startOf(use) });

/** The changers of the place's frame that may run before it, in text order. */
function changersBefore(place: ParameterPlace, text: ParameterText) {
  const frame = parameterFrame(place.scope);
  return changersOf(text).filter(
    ({ invocation }) =>
      changesFrame(invocation.scope, frame) &&
      (startOf(invocation) < place.at || isInLoop(invocation)),
  );
}

/** The changes of the parameters of the use's frame before it, in the order they are written. */
function changesBefore(use: Invocation, text: ParameterText) {
  const frame = parameterFrame(use.scope);
  return changersBefore(placeOf(use), text)
    .flatMap((changer) => {
      const passed = positionalChange(changer, frame);
      const isShift = changer.kind === SHIFT;
      return passed === undefined ? [] : [{ at: startOf(changer.invocation), passed, isShift }];
    })
    .sort((left, right) => left.at - right.at);
}

/** The count of a `shift`: 1, or a literal one; undefined for a count the run gives. */
function shiftCount({ words }: Invocation): number | undefined {
  const program = commandRoles(words).program ?? 0;
  const [count, ...rest] = words.slice(program + 1).map((word) => word.value);
  if (words[program]?.value !== SHIFT || rest.length > 0) {
    return undefined;
  }
  return count === undefined ? 1 : SHIFT_COUNT_RE.test(count) ? Number(count) : undefined;
}

/**
 * What the `shift` commands of its frame drop before `use` reads its parameters,
 * where every change before it is such a `shift` that runs once on every path (call graph,
 * "Positions"): `f() { shift; gen "$@"; }` reads its callers' words from the second. Undefined
 * where a `set`, a `shift` in a branch or a loop, or a computed count leaves them unknown.
 */
const sureShift = (use: Invocation, text: ParameterText) => sureShiftAt(placeOf(use), text);

/**
 * The sure shifts of one frame, read once: the start of each changer in text order, and the
 * words dropped before each (undefined from the first changer that is no sure `shift` on).
 */
interface FrameShifts {
  readonly starts: readonly number[];
  readonly totals: readonly (ParameterShift | undefined)[];
  /** Whether a changer runs in a loop, which may come before any place on a later round. */
  readonly hasLoop: boolean;
}

/** The sure shifts of each frame of a script, by the frame's scope (below). */
const FRAME_SHIFTS: Parameters<typeof readOnce<Map<CommandScope, FrameShifts>>>[0] = new WeakMap();

/** The shift after one more changer, or undefined where it is no sure `shift`. */
function afterChanger(before: ParameterShift | undefined, { invocation, kind }: Changer) {
  const count = kind === SHIFT && isSureChange(invocation) ? shiftCount(invocation) : undefined;
  return before === undefined || count === undefined ? undefined : thenShift(before, count);
}

/** The sure shifts of the frame of `scope` (above). */
function frameShifts(scope: CommandScope, text: ParameterText): FrameShifts {
  const byFrame = readOnce(FRAME_SHIFTS, text, () => new Map<CommandScope, FrameShifts>());
  const key = frameOf(scope);
  const known = byFrame.get(key);
  if (known !== undefined) {
    return known;
  }
  const frame = parameterFrame(scope);
  const changers = changersOf(text)
    .filter(({ invocation }) => changesFrame(invocation.scope, frame))
    .sort((left, right) => startOf(left.invocation) - startOf(right.invocation));
  const totals: (ParameterShift | undefined)[] = [NO_SHIFT];
  for (const changer of changers) {
    totals.push(afterChanger(totals.at(-1), changer));
  }
  const commands = changers.map(({ invocation }) => invocation);
  const shifts = { starts: commands.map(startOf), totals, hasLoop: commands.some(isInLoop) };
  byFrame.set(key, shifts);
  return shifts;
}

/** The number of starts before `at` in an ascending list, by halving. */
function countBefore(starts: readonly number[], at: number): number {
  let low = 0;
  let high = starts.length;
  while (low < high) {
    const middle = (low + high) >> 1;
    if ((starts[middle] as number) < at) {
      low = middle + 1;
    } else {
      high = middle;
    }
  }
  return low;
}

/**
 * What the sure `shift` commands of its frame drop before a place (sureShift). The shifts
 * of a frame are read once, so N places with N shifts cost N log N, not N².
 */
export function sureShiftAt(
  place: ParameterPlace,
  text: ParameterText,
): ParameterShift | undefined {
  const shifts = frameShifts(place.scope, text);
  // A changer in a loop counts before every place, and it is never sure.
  if (shifts.hasLoop) {
    return undefined;
  }
  return shifts.totals[countBefore(shifts.starts, place.at)];
}

/**
 * What the commands of its frame before `use` make the parameters it reads, and where;
 * undefined where none changes them, so the callers decide. A change in a loop may come before
 * the use on a later round, wherever it is written. Past a `shift` or a `set` in a branch, the
 * words of the earlier changes may still reach the use, so their old flags are named too.
 */
function positionalSet(use: Invocation, text: ParameterText) {
  const changes = changesBefore(use, text);
  const last = changes.at(-1);
  if (last === undefined || last.passed.kind === "closed") {
    return last === undefined
      ? undefined
      : { at: last.at, passed: last.passed, keepsCallerWords: false, isOnlyShift: false };
  }
  const sure = changes.findLastIndex(({ passed }) => passed.kind === "closed");
  const since = changes.slice(Math.max(sure, 0));
  const flags = [...new Set(since.flatMap(({ passed }) => passed.items))];
  // A change by code the tool does not read keeps its own edge: the run, not the callers.
  const passed = openSet(last.passed.edge, flags);
  const isOnlyShift = sure < 0 && since.every(({ isShift }) => isShift);
  return { at: last.at, passed, keepsCallerWords: sure < 0, isOnlyShift } satisfies PositionalSet;
}

/** What a command's own frame makes the parameters it reads. */
export interface OwnParameters {
  /** What it leaves of the callers' words. */
  readonly words: CallerWords;
  /** The change that made them so, where one is not a sure `shift`. */
  readonly set: PositionalSet | undefined;
}

/**
 * What the commands of its frame before `use` make its parameters: the one answer for every
 * reader of the callers' words. Without a sure answer, any of the callers' words may stand at any
 * place, unless a sure `set` gives others.
 */
export function ownParameters(use: Invocation, text: ParameterText): OwnParameters {
  const shift = sureShift(use, text);
  if (shift !== undefined) {
    return { words: { kind: "shifted", shift }, set: undefined };
  }
  const set = positionalSet(use, text);
  const isReplaced = set !== undefined && !set.keepsCallerWords;
  return { words: { kind: isReplaced ? "replaced" : "unsure" }, set };
}
