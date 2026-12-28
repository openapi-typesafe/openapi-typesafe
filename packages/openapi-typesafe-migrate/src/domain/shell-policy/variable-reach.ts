import { OUTSIDE_VALUE, type ReachingSets } from "../file-variables.js";
import {
  type CommandScope,
  type HoleScope,
  parentOf,
  SCOPE_KINDS,
} from "../shell-invocations/command-scopes.js";
import type { FoundInvocations, Invocation } from "../shell-invocations/found-invocations.js";
import { type DeferredWrites, deferredWrites, isDeferredAt } from "./deferred-writes.js";
import { type EndLayer, layerOf } from "./end-layers.js";
import {
  functionDefinitions,
  nearestScope,
  type ResolvedEvent,
  resolvedEvents,
} from "./function-effects.js";
import { referenceNames } from "./open-names.js";
import {
  CallsReach,
  type FunctionScope,
  inFunction,
  joined,
  type Reached,
  type WalkStep,
} from "./reach-call-frames.js";
import {
  eventsOfName,
  fromEnvironment,
  indexed,
  lastBefore,
  type NameEvents,
  NO_EVENTS,
  NO_OFFSETS,
  type Owner,
  type ScriptIndex,
  type Timeline,
  valuesBetween,
} from "./reach-timelines.js";
import { type SetClassOf, ShellGroups } from "./reach-witnesses.js";
import {
  type CallEvent,
  changesOuterShell,
  commandEvents,
  eventContext,
  loopEvent,
  referenceSetEnds,
  type SourcedEffect,
  type SourceReading,
} from "./variable-events.js";

/** What reach reads of a text: its commands, the names its loops set, the scopes of its holes. */
type ReachRead = Pick<FoundInvocations, "invocations" | "loopVariables" | "holeScopes">;

/**
 * Where a shell variable of a script is known (ADR-048, item 6): at a use, the sets of it that
 * may give its value are the last one on every path from the start of the use's own scope to the
 * use (command-scopes.ts), or else the one that reaches that scope's start the same way, and the
 * sets after it. With none, the value from outside the text (the file's variables, the
 * environment) reaches the use too. Code the tool cannot read in between makes it unknown, so
 * it may hold old flags. This is the one place of that rule.
 *
 * - A set after `&&` or `||` may run or not; one in a branch, a loop or a subshell is sure only
 *   for the uses inside it, and one in a subshell reaches no use outside it. A loop may run
 *   again: the sets later in it reach a use before them.
 * - A function's body runs where it is called: a use there that its own sets do not give is
 *   known only from what reaches every call. A call gives its caller the sets of the body. A
 *   call in the body itself gets what reaches the other calls and the body's sets before it.
 * - A second shell starts with the names its command gives it, or else with the value each has
 *   at its start, or none: both are what reaches its start.
 * - `unset` sets no value.
 * - A `read`, `printf -v`, a `for` loop's name (the value comes from the run), a `source` or `.`
 *   of a file the tool does not read and an eval of text the run gives (they may set any name)
 *   end what the sets before them say. A source of a file it reads gives the sets the file
 *   leaves (sourced-scripts.ts).
 *
 * The value at a use is read from the sets that reach it only, found by binary search in the
 * sets of its name: each use reads a few values, not all the sets of the text. The events in a
 * function's body count for the uses in that body only: a call gives the others what it does.
 */

const OUTSIDE: readonly number[] = [OUTSIDE_VALUE];
const NOT_CALLED = (): boolean => false;
const SCRIPT_START = 0;
const NO_SOURCES: ReadonlyMap<CommandScope, readonly number[]> = new Map();

/** The events of a script, its calls, and the writes that may run at any time after a place. */
interface ScriptEvents {
  readonly events: ResolvedEvent[];
  readonly calls: CallEvent[];
  readonly deferred: readonly DeferredWrites[];
}

/** The events of all commands in the order of the text, with the calls resolved. */
function scriptEvents(
  { invocations, loopVariables }: ReachRead,
  sourced: SourceReading | undefined,
): ScriptEvents {
  const definitions = functionDefinitions(invocations.map(({ scope }) => scope));
  const context = eventContext(invocations, sourced);
  const references = referenceNames(invocations);
  // The earlier texts' events come first: they sort before any command at the same offset.
  const raw = [
    ...(sourced?.startEvents ?? []),
    ...invocations.flatMap((invocation) =>
      referenceSetEnds(commandEvents(invocation, context), references),
    ),
    ...loopVariables.map(loopEvent),
  ].sort((left, right) => left.at - right.at);
  const calls = raw.flatMap((event) => (event.kind === "call" ? [event] : []));
  const deferred = deferredWrites(invocations, context.replacements);
  return { events: resolvedEvents(raw, definitions), calls, deferred };
}

/**
 * The scope at an offset of the commands' words: that of the word that starts last at or before
 * it, a use of a part of a word (`"$A$B"`) too, and the innermost where words of two commands
 * start at one place (`eval "$X"`). A hole of a second shell's text is the outer shell's.
 */
function wordScopes(
  invocations: readonly Invocation[],
  holes: readonly HoleScope[],
): (offset: number) => CommandScope | undefined {
  const scopes = new Map<number, CommandScope>();
  for (const { words, scope } of invocations) {
    for (const word of words) {
      scopes.set(word.start, scope);
    }
  }
  for (const { offset, scope } of holes) {
    scopes.set(offset, scope);
  }
  const starts = [...scopes.keys()].sort((left, right) => left - right);
  return (offset) => scopes.get(offset) ?? scopes.get(lastBefore(starts, offset));
}

/** The calls of a text, the reading of its sources, and the classes of its values. */
interface ReachCalls {
  readonly own: readonly CallEvent[];
  readonly sourced: SourceReading | undefined;
  readonly classOf?: SetClassOf | undefined;
}

/** Where the variables of one script are known, read at each use (above). */
class VariableReach {
  private readonly ownerOf = nearestScope((scope) => scope.kind === "function");
  /**
   * The scope whose sets a scope shares: a branch and a loop run in the shell around them, but
   * the sets of a branch that ends the shell (`exit`) reach no use after it.
   */
  private readonly shellOf = nearestScope(
    (scope) =>
      !SCOPE_KINDS[scope.kind].isPartOfOuter ||
      (scope.kind === "branch" && scope.isEnding === true),
  );
  private readonly owners: ReadonlyMap<Owner, ScriptIndex>;
  private readonly scopeAt: (offset: number) => CommandScope | undefined;
  /** What reaches the calls of each function (reach-call-frames.ts). */
  private readonly callsReach: CallsReach;
  private readonly groups = new WeakMap<NameEvents, ShellGroups>();
  private readonly classOf: SetClassOf | undefined;

  constructor(
    events: readonly ResolvedEvent[],
    scopeAt: (offset: number) => CommandScope | undefined,
    calls: ReachCalls,
  ) {
    this.owners = indexed(events, this.ownerOf, (scope) => this.shellOf(scope) ?? scope);
    this.scopeAt = scopeAt;
    this.callsReach = new CallsReach({
      calls: callOffsets(calls.own),
      isCalledOutside: calls.sourced?.isCalledOutside ?? NOT_CALLED,
      outside: OUTSIDE,
      walk: (name, offset, body) => this.walk(name, offset, body),
    });
    this.classOf = calls.classOf;
  }

  /** The sets of a name by shell and class, built when a use first reads the name. */
  private readonly groupsOf = (events: NameEvents): ShellGroups => {
    const known = this.groups.get(events);
    if (known !== undefined) {
      return known;
    }
    const keyOf = (scope: CommandScope) => this.shellOf(scope) ?? scope;
    const built = new ShellGroups(events.sets, keyOf, this.classOf);
    this.groups.set(events, built);
    return built;
  };

  /** What the body that holds a use's scope says of a name, read in the use's shell. */
  private timelineOf(name: string, start: CommandScope | undefined): Timeline {
    const index = this.owners.get(start === undefined ? undefined : this.ownerOf(start));
    const around = new Set<CommandScope>();
    for (let scope = start; scope !== undefined; scope = parentOf(scope)) {
      around.add(scope);
    }
    return {
      events: index === undefined ? NO_EVENTS : eventsOfName(index, name),
      sources: index?.sources ?? NO_SOURCES,
      shells: around,
      groups: this.groupsOf,
    };
  }

  /** The sets that may give a name's value at a use, or undefined where it is not known. */
  reach(name: string, offset: number): readonly number[] | undefined {
    const step = this.walk(name, offset, undefined);
    if (step.kind === "done") {
      return step.values;
    }
    return joined(this.callsReach.valuesAtCalls(name, step.body), step.own);
  }

  /**
   * The sets that reach an offset, from its scope out. For a call of a function in its own body,
   * `body` stops the walk at the body's start, where what reaches the other calls holds.
   */
  private walk(name: string, offset: number, body: FunctionScope | undefined): WalkStep {
    const start = this.scopeAt(offset);
    const timeline = this.timelineOf(name, start);
    const done = (values: Reached): WalkStep => ({ kind: "done", values });
    let until = offset;
    for (let scope = start; scope !== undefined; scope = parentOf(scope)) {
      const sure = lastBefore(timeline.events.sure.get(scope) ?? NO_OFFSETS, offset);
      if (sure >= 0) {
        return done(valuesBetween(timeline, sure, until));
      }
      if (scope.kind === "loop") {
        until = Math.max(until, scope.end);
      }
      if (scope.kind === "function" && body === undefined) {
        return inFunction(timeline, scope, until);
      }
      if (scope.kind === "function") {
        return done(scope === body ? valuesBetween(timeline, body.span.start, until) : undefined);
      }
      if (scope.kind === "shell" && scope.environment.has(name)) {
        return done(fromEnvironment(timeline, scope.environment.get(name), until));
      }
    }
    const own = valuesBetween(timeline, SCRIPT_START, until);
    return done(own === undefined ? undefined : [...OUTSIDE, ...own]);
  }
}

/** The offsets of the calls of each function of the text. */
function callOffsets(calls: readonly CallEvent[]): Map<string, number[]> {
  const offsets = new Map<string, number[]>();
  for (const { callee, at } of calls) {
    const named = offsets.get(callee) ?? [];
    named.push(at);
    offsets.set(callee, named);
  }
  return offsets;
}

/** A reach where the writes that run at any time (deferred-writes.ts) leave a name unknown. */
const deferredReach =
  (reach: VariableReach, deferred: readonly DeferredWrites[]): ReachingSets =>
  (name, offset) =>
    isDeferredAt(deferred, name, offset) ? undefined : reach.reach(name, offset);

/**
 * Where the variables of a script's commands are known, read once, in the order of the text:
 * at a use, the sets that may give the value are the last sure set and every set after it.
 */
export function variableReach(
  read: ReachRead,
  sourced?: SourceReading,
  classOf?: SetClassOf,
): ReachingSets {
  const { events, calls, deferred } = scriptEvents(read, sourced);
  const scopes = wordScopes(read.invocations, read.holeScopes);
  const reach = new VariableReach(events, scopes, { own: calls, sourced, classOf });
  return deferredReach(reach, deferred);
}

/** Past every offset of a text: where a script's own shell ends. */
export const SCRIPT_END = Number.MAX_SAFE_INTEGER;

/** The names a script sets and where its sets reach; SCRIPT_END is the end of its own shell. */
export interface EndReach {
  readonly names: Iterable<string>;
  readonly reach: ReachingSets;
  /** The one file the script sources in its own shell (`layerOf`): `names` are its own only. */
  readonly layer?: EndLayer | undefined;
}

const NOTHING_SET: EndReach = { names: [], reach: () => [] };

/** The names that the events of a script may set; its sourced files' too, but for `layer`. */
function namesOf(events: readonly ResolvedEvent[], layer?: EndLayer): Set<string> {
  const names = new Set<string>();
  const effects = new Set<SourcedEffect>();
  for (const event of events) {
    if (event.kind === "sourced") {
      effects.add(event.effect);
    } else if (event.kind !== "source") {
      names.add(event.name);
    }
  }
  for (const effect of layer === undefined ? effects : []) {
    for (const name of effect.names()) {
      names.add(name);
    }
  }
  return names;
}

/**
 * The names of a script and where its sets reach, as variableReach reads a use, and at
 * SCRIPT_END in its own shell (OUTSIDE_VALUE for the value before the script, undefined where
 * the run gives it); undefined when code the tool does not read runs in the script and may set
 * any name. A script read at more ends than its own (a `return` of a sourced file, not
 * `isAtEnd`) leaves the names of a file it sources partial: they hold at its end only.
 */
export function endReach(
  read: ReachRead,
  sourced: SourceReading,
  isAtEnd = true,
): EndReach | undefined {
  const { events, calls, deferred } = scriptEvents(read, sourced);
  const [first] = read.invocations;
  const isAnyDeferred = deferred.some((one) => one.names === undefined);
  const isSourced = events.some((one) => one.kind === "source" && changesOuterShell(one.scope));
  if (first === undefined || isAnyDeferred || isSourced) {
    return first === undefined ? NOTHING_SET : undefined;
  }
  let root = first.scope;
  for (let scope = parentOf(root); scope !== undefined; scope = parentOf(scope)) {
    root = scope;
  }
  const scopes = wordScopes(read.invocations, read.holeScopes);
  const scopeAt = (offset: number) => (offset === SCRIPT_END ? root : scopes(offset));
  const reach = new VariableReach(events, scopeAt, { own: calls, sourced });
  const found = layerOf(events, root);
  const layer = isAtEnd || found === undefined ? found : { ...found, isConditional: true };
  const deferredNames = deferred.flatMap((one) => [...(one.names ?? [])]);
  const names = new Set([...namesOf(events, layer), ...deferredNames]);
  return { names, reach: deferredReach(reach, deferred), layer };
}
