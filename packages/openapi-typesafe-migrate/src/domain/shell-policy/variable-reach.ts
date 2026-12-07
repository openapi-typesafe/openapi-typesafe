import type { ReachingSets } from "../file-variables.js";
import {
  type CommandScope,
  type LoopVariable,
  parentOf,
} from "../shell-invocations/command-scopes.js";
import type { Invocation } from "../shell-invocations/found-invocations.js";
import { functionDefinitions, type ResolvedEvent, resolvedEvents } from "./function-effects.js";
import { type CallEvent, commandEvents, loopEvent, type SetEvent } from "./variable-events.js";

/**
 * Where a shell variable of a script is known (ADR-048, item 6): at a use only when a set of it
 * is on every path from the start of the use's own scope to the use (command-scopes.ts), or else
 * reaches that scope's start the same way, with no code the tool cannot read in between. Else
 * its value comes from the environment or from code the tool does not see, so it may hold old
 * flags. This is the one place of that rule.
 *
 * - A set after `&&` or `||` may run or not; one in a branch, a loop or a subshell counts only
 *   for the uses inside it. A loop may run again: the sets later in it reach a use before them.
 * - A function's body runs where it is called: a use there that its own sets do not give is
 *   known only from what reaches every call. A call gives its caller the sets of the body.
 * - A `read`, `printf -v`, a `for` loop's name (the value comes from the run), a `source` or `.`
 *   of another file and an eval of text the run gives (they may set any name) end what the sets
 *   before them say.
 *
 * The value at a use is read from the sets that reach it only, found by binary search in the
 * sets of its name: each use reads a few values, not all the sets of the text.
 */

/** What a script says of one name, each list in the order of the text. */
interface NameEvents {
  readonly sets: SetEvent[];
  readonly offsets: number[];
  /** The offsets of the sure sets, by the scope they are sure in. */
  readonly sure: Map<CommandScope, number[]>;
  readonly ends: number[];
  /** The offsets of the sure exports, by the scope they are sure in, and of every unexport. */
  readonly exports: Map<CommandScope, number[]>;
  readonly unexports: number[];
}

/** How many offsets of a sorted list come before `offset`. */
function countBefore(offsets: readonly number[], offset: number): number {
  let low = 0;
  let high = offsets.length;
  while (low < high) {
    const middle = (low + high) >> 1;
    if ((offsets[middle] as number) < offset) {
      low = middle + 1;
    } else {
      high = middle;
    }
  }
  return low;
}

/** The last offset of a sorted list before `offset`, or -1. */
const lastBefore = (offsets: readonly number[], offset: number): number =>
  offsets[countBefore(offsets, offset) - 1] ?? -1;

const NO_OFFSETS: readonly number[] = [];

const addOffset = (byScope: Map<CommandScope, number[]>, scope: CommandScope, at: number) => {
  const inScope = byScope.get(scope) ?? [];
  inScope.push(at);
  byScope.set(scope, inScope);
};

/** The events of a script by name, and its sources, each in the order of the text. */
interface ScriptIndex {
  readonly names: ReadonlyMap<string, NameEvents>;
  readonly sources: readonly number[];
}

function indexed(events: readonly ResolvedEvent[]): ScriptIndex {
  const names = new Map<string, NameEvents>();
  const sources: number[] = [];
  const named = (name: string): NameEvents => {
    const found = names.get(name) ?? {
      sets: [],
      offsets: [],
      sure: new Map(),
      ends: [],
      exports: new Map(),
      unexports: [],
    };
    names.set(name, found);
    return found;
  };
  for (const event of events) {
    if (event.kind === "source") {
      sources.push(event.at);
    } else if (event.kind === "end") {
      named(event.name).ends.push(event.at);
    } else if (event.kind === "unexport") {
      named(event.name).unexports.push(event.at);
    } else if (event.kind === "export") {
      if (event.isSure) {
        addOffset(named(event.name).exports, event.scope, event.at);
      }
    } else {
      const { sets, offsets, sure } = named(event.name);
      sets.push(event);
      offsets.push(event.at);
      if (event.isSure) {
        addOffset(sure, event.scope, event.at);
      }
    }
  }
  return { names, sources };
}

/** The events of all commands in the order of the text, with the calls resolved. */
function scriptEvents(
  invocations: readonly Invocation[],
  loopVariables: readonly LoopVariable[],
): { events: ResolvedEvent[]; calls: CallEvent[] } {
  const definitions = functionDefinitions(invocations.map(({ scope }) => scope));
  const functions = new Set(definitions.keys());
  const raw = [
    ...invocations.flatMap((invocation) => commandEvents(invocation, functions)),
    ...loopVariables.map(loopEvent),
  ].sort((left, right) => left.at - right.at);
  const calls = raw.flatMap((event) => (event.kind === "call" ? [event] : []));
  return { events: resolvedEvents(raw, definitions), calls };
}

/**
 * The scope at an offset of the commands' words: that of the word that starts last at or before
 * it, a use of a part of a word (`"$A$B"`) too, and the innermost where words of two commands
 * start at one place (`eval "$X"`).
 */
function wordScopes(
  invocations: readonly Invocation[],
): (offset: number) => CommandScope | undefined {
  const scopes = new Map<number, CommandScope>();
  for (const { words, scope } of invocations) {
    for (const word of words) {
      scopes.set(word.start, scope);
    }
  }
  const starts = [...scopes.keys()].sort((left, right) => left - right);
  return (offset) => scopes.get(offset) ?? scopes.get(lastBefore(starts, offset));
}

type FunctionScope = Extract<CommandScope, { readonly kind: "function" }>;
const PENDING = "pending";

/** Where the variables of one script are known, read at each use (above). */
class VariableReach {
  private readonly atCalls = new Map<string, readonly number[] | undefined | typeof PENDING>();
  private readonly names: ReadonlyMap<string, NameEvents>;
  private readonly sources: readonly number[];
  private readonly scopeAt: (offset: number) => CommandScope | undefined;
  private readonly calls: ReadonlyMap<string, readonly number[]>;

  constructor(
    events: ScriptIndex,
    scopeAt: (offset: number) => CommandScope | undefined,
    calls: Map<string, number[]>,
  ) {
    this.names = events.names;
    this.sources = events.sources;
    this.scopeAt = scopeAt;
    this.calls = calls;
  }

  /** The sets that may give a name's value at a use, or undefined where it is not known. */
  reach(name: string, offset: number): readonly number[] | undefined {
    const events = this.names.get(name);
    let until = offset;
    let scope = this.scopeAt(offset);
    // Past a second shell's start, only an exported value reaches the use.
    let shellParent: CommandScope | undefined;
    for (; scope !== undefined && events !== undefined; scope = parentOf(scope)) {
      const sure = lastBefore(events.sure.get(scope) ?? NO_OFFSETS, offset);
      if (sure >= 0) {
        const isPassed = shellParent === undefined || isExported(events, shellParent, offset);
        return isPassed ? this.valuesBetween(events, sure, until) : undefined;
      }
      if (scope.kind === "loop") {
        until = Math.max(until, scope.end);
      }
      if (scope.kind === "function") {
        return shellParent === undefined ? this.inFunction(name, events, scope, until) : undefined;
      }
      shellParent = scope.kind === "shell" ? (shellParent ?? scope.parent) : shellParent;
    }
    return undefined;
  }

  /** The values of the sets from `from` up to `until`, unless something ends them there. */
  private valuesBetween(events: NameEvents, from: number, until: number) {
    const end = Math.max(lastBefore(events.ends, until), lastBefore(this.sources, until));
    if (end >= from) {
      return undefined;
    }
    const first = countBefore(events.offsets, from);
    return events.sets.slice(first, countBefore(events.offsets, until)).flatMap(setValues);
  }

  /** A use in a body that its own sets do not give: what reaches every call, then those sets. */
  private inFunction(name: string, events: NameEvents, body: FunctionScope, until: number) {
    const own = this.valuesBetween(events, body.span.start, until);
    const callers = own === undefined ? undefined : this.valuesAtCalls(name, body);
    return callers === undefined || own === undefined ? undefined : [...callers, ...own];
  }

  /** What reaches every call of a function, read once per function and name. */
  private valuesAtCalls(name: string, body: FunctionScope): readonly number[] | undefined {
    const key = `${body.span.start}:${name}`;
    const known = this.atCalls.get(key);
    if (known !== undefined || this.atCalls.has(key)) {
      return known === PENDING ? undefined : known;
    }
    this.atCalls.set(key, PENDING);
    const calls = this.calls.get(body.name) ?? NO_OFFSETS;
    let values: number[] | undefined = calls.length === 0 ? undefined : [];
    for (const call of calls) {
      const reached = this.reach(name, call);
      if (reached === undefined) {
        values = undefined;
        break;
      }
      values?.push(...reached);
    }
    this.atCalls.set(key, values);
    return values;
  }
}

const setValues = (set: SetEvent): readonly number[] => set.values;

/**
 * Whether a name is exported at an offset, as a second shell started there gets it: a sure
 * export in the scope that starts the shell or one around it, with no unexport since.
 */
function isExported(events: NameEvents, from: CommandScope, offset: number): boolean {
  for (let scope: CommandScope | undefined = from; scope !== undefined; scope = parentOf(scope)) {
    const exported = lastBefore(events.exports.get(scope) ?? NO_OFFSETS, offset);
    if (exported >= 0) {
      return lastBefore(events.unexports, offset) < exported;
    }
  }
  return false;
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

/**
 * Where the variables of a script's commands are known, read once, in the order of the text:
 * at a use, the sets that may give the value are the last sure set and every set after it.
 */
export function variableReach(
  invocations: readonly Invocation[],
  loopVariables: readonly LoopVariable[] = [],
): ReachingSets {
  const { events, calls } = scriptEvents(invocations, loopVariables);
  const reach = new VariableReach(indexed(events), wordScopes(invocations), callOffsets(calls));
  return (name, offset) => reach.reach(name, offset);
}
