import { appendAll } from "../list-append.js";
import { type CommandScope, parentOf, SCOPE_KINDS } from "../shell-invocations/command-scopes.js";
import {
  ANY_FUNCTION,
  type CallEvent,
  type EndEvent,
  type SetEvent,
  type SourcedEffect,
  type SourcedEvent,
  type SourcedPlace,
  type VariableEvent,
} from "./variable-events.js";

/**
 * What a call of a function of the text does to its caller's variables (variable-reach.ts): the
 * sets of the function's own shell reach the uses after the call, at the call, as the sets of
 * the call. Each function is read once, where it is first called; a call inside a function's
 * own reading (recursion) is code the tool does not follow, as a source is.
 */

/** A command's event, with each call replaced by what the call does. */
export type ResolvedEvent = Exclude<VariableEvent, CallEvent>;

/** What a call does to one name: the values it may leave, and whether the run gives them. */
interface NameEffect {
  values: number[];
  isSure: boolean;
  hasEnd: boolean;
}

interface FunctionEffect {
  readonly names: ReadonlyMap<string, NameEffect>;
  /**
   * The sources of files the tool reads in the body's own shell, each sure only where it runs
   * on every path of the body: a call refers to their effects again, it does not copy them.
   */
  readonly sourced: readonly SourcedEvent[];
  readonly hasSource: boolean;
}

const OPEN_EFFECT: FunctionEffect = { names: new Map(), sourced: [], hasSource: true };
const PENDING = "pending";

/**
 * The nearest scope up from a scope that `isTarget` takes, read once per scope. The climb is a
 * loop, and every scope it passes gets the answer, so nesting of any depth reads each scope once.
 */
export function nearestScope(isTarget: (scope: CommandScope) => boolean) {
  const found = new Map<CommandScope, CommandScope | undefined>();
  return (start: CommandScope): CommandScope | undefined => {
    const passed: CommandScope[] = [];
    let answer: CommandScope | undefined;
    for (let scope: CommandScope | undefined = start; scope !== undefined; ) {
      if (isTarget(scope)) {
        answer = scope;
        break;
      }
      if (found.has(scope)) {
        answer = found.get(scope);
        break;
      }
      passed.push(scope);
      scope = parentOf(scope);
    }
    for (const scope of passed) {
      found.set(scope, answer);
    }
    return answer;
  };
}

/** The functions the text defines, by name, from the scopes of its commands. */
export function functionDefinitions(scopes: Iterable<CommandScope>): Map<string, CommandScope[]> {
  const definitions = new Map<string, CommandScope[]>();
  const seen = new Set<CommandScope>();
  for (const start of scopes) {
    for (let scope = start as CommandScope | undefined; scope !== undefined; ) {
      if (seen.has(scope)) {
        break;
      }
      seen.add(scope);
      if (scope.kind === "function") {
        const named = definitions.get(scope.name) ?? [];
        named.push(scope);
        definitions.set(scope.name, named);
      }
      scope = parentOf(scope);
    }
  }
  return definitions;
}

/** Adds one event of a function's body to what a call of the function does. */
function addEffect(names: Map<string, NameEffect>, event: ResolvedEvent, isOwn: boolean): void {
  if (event.kind === "source" || event.kind === "sourced") {
    return;
  }
  const effect = names.get(event.name) ?? { values: [], isSure: false, hasEnd: false };
  names.set(event.name, effect);
  if (event.kind === "end") {
    effect.hasEnd = true;
  } else if (isOwn && event.isSure) {
    // A set on every path of the body gives the value that the sets after it may change.
    Object.assign(effect, { values: [...event.values], isSure: true, hasEnd: false });
  } else {
    appendAll(effect.values, event.values);
  }
}

/** What a call does, from the effects of the functions its name may run. */
function calledEvents(call: CallEvent, effects: readonly FunctionEffect[]): ResolvedEvent[] {
  const { at, scope } = call;
  if (effects.some((effect) => effect.hasSource)) {
    return [{ kind: "source", at, scope }];
  }
  // A name defined twice runs one of its bodies: neither gives a sure value.
  const isOnly = effects.length === 1;
  return effects.flatMap((effect) => [
    ...[...effect.names].map(([name, { values, isSure, hasEnd }]): ResolvedEvent => {
      if (hasEnd) {
        return { kind: "end", name, at, scope };
      }
      const isWhole = call.isSure && isSure && isOnly;
      return { kind: "set", name, at, scope, isSure: isWhole, values, isLocal: false };
    }),
    ...effect.sourced.map((place): ResolvedEvent => {
      const isSure = call.isSure && place.isSure && isOnly;
      return { kind: "sourced", at, scope, isSure, effect: place.effect };
    }),
  ]);
}

/** What a call of any function does: the bodies' effects merged, and as one sourced effect. */
interface Summary {
  readonly effect: FunctionEffect;
  readonly sourced: SourcedEffect;
}

/**
 * One summary of what all bodies of a text do (ADR-048, seventh review of stage 1), each maybe:
 * N calls through a variable (`$f`) beside N functions refer to it, and a use reads only its own
 * name of it, as of a sourced file: N + M, not N × M.
 */
function summaryOf(effects: readonly FunctionEffect[]): Summary {
  const names = new Map<string, NameEffect>();
  const sourced: SourcedEvent[] = [];
  let hasSource = false;
  for (const effect of effects) {
    hasSource ||= effect.hasSource;
    appendAll(sourced, effect.sourced);
    for (const [name, { values, hasEnd }] of effect.names) {
      const merged = names.get(name) ?? { values: [], isSure: false, hasEnd: false };
      names.set(name, merged);
      merged.hasEnd ||= hasEnd;
      appendAll(merged.values, values);
    }
  }
  const eventAt = (name: string, { at, scope }: SourcedPlace): SetEvent | EndEvent => {
    const { values, hasEnd } = names.get(name) ?? { values: [], hasEnd: true };
    return hasEnd
      ? { kind: "end", name, at, scope }
      : { kind: "set", name, at, scope, isSure: false, values, isLocal: false };
  };
  const has = (name: string): boolean => names.has(name);
  return {
    effect: { names, sourced, hasSource },
    sourced: { has, names: () => names.keys(), eventAt },
  };
}

/** What a call that may run any function does, from the summary (above). */
function anyCallEvents(call: CallEvent, summary: Summary): ResolvedEvent[] {
  const { at, scope } = call;
  if (summary.effect.hasSource) {
    return [{ kind: "source", at, scope }];
  }
  return [summary.sourced, ...summary.effect.sourced.map((place) => place.effect)].map(
    (effect): ResolvedEvent => ({ kind: "sourced", at, scope, isSure: false, effect }),
  );
}

/** The events of a text, grouped by the function whose body holds them. */
class FunctionEffects {
  private readonly byFunction = new Map<CommandScope | undefined, VariableEvent[]>();
  private readonly effects = new Map<CommandScope, FunctionEffect | typeof PENDING>();
  private readonly called = new Map<CommandScope, readonly CommandScope[]>();
  private readonly frameOf = nearestScope((scope) => !SCOPE_KINDS[scope.kind].isPartOfOuter);
  private readonly definitions: ReadonlyMap<string, readonly CommandScope[]>;
  /** Every body of the text: what a call of any function may run. */
  private readonly allBodies: readonly CommandScope[];
  private summary: Summary | undefined;

  constructor(
    events: readonly VariableEvent[],
    definitions: ReadonlyMap<string, readonly CommandScope[]>,
  ) {
    this.definitions = definitions;
    this.allBodies = [...definitions.values()].flat();
    const functionOf = nearestScope((scope) => scope.kind === "function");
    for (const event of events) {
      const owner = functionOf(event.scope);
      const owned = this.byFunction.get(owner) ?? [];
      owned.push(event);
      this.byFunction.set(owner, owned);
    }
  }

  /** What a call does: the events of the functions its name may run, at the call. */
  callEvents(call: CallEvent): ResolvedEvent[] {
    if (call.callee === ANY_FUNCTION) {
      return anyCallEvents(call, this.anySummary());
    }
    const bodies = this.definitions.get(call.callee) ?? [];
    return calledEvents(
      call,
      bodies.map((body) => this.effectOf(body)),
    );
  }

  /**
   * The summary of all bodies, read once: kept only where no body was still being read, whose
   * open effect would stand for the finished one.
   */
  private anySummary(): Summary {
    if (this.summary !== undefined) {
      return this.summary;
    }
    const effects = this.allBodies.map((body) => this.effectOf(body));
    const summary = summaryOf(effects);
    this.summary = effects.includes(OPEN_EFFECT) ? undefined : summary;
    return summary;
  }

  /** What a call of a body does; a body still being read (recursion) is open. */
  private effectOf(body: CommandScope): FunctionEffect {
    const known = this.effects.get(body) ?? this.readFrom(body);
    return known === PENDING ? OPEN_EFFECT : known;
  }

  /**
   * Reads a body after the bodies its own calls run, deepest first, on an explicit stack: a
   * chain of calls as long as the text is read without the call stack of the runtime. A body
   * already on the stack is pending, so a call back to it is open, as in the shell's recursion.
   */
  private readFrom(start: CommandScope): FunctionEffect {
    const stack = [start];
    const cursors = new Map<CommandScope, number>([[start, 0]]);
    this.effects.set(start, PENDING);
    for (let body = stack.at(-1); body !== undefined; body = stack.at(-1)) {
      const called = this.calledBodies(body);
      let cursor = cursors.get(body) ?? 0;
      while (cursor < called.length && this.effects.has(called[cursor] as CommandScope)) {
        cursor += 1;
      }
      cursors.set(body, cursor);
      const next = called[cursor];
      if (next !== undefined) {
        this.effects.set(next, PENDING);
        stack.push(next);
        continue;
      }
      stack.pop();
      this.effects.set(body, this.readEffect(body));
    }
    return this.effects.get(start) as FunctionEffect;
  }

  /** The bodies that the calls of a body's own shell may run, in order, read once per body. */
  private calledBodies(body: CommandScope): readonly CommandScope[] {
    const known = this.called.get(body);
    if (known !== undefined) {
      return known;
    }
    const callees = (this.byFunction.get(body) ?? []).flatMap((event) =>
      event.kind === "call" && this.frameOf(event.scope) === body ? [event.callee] : [],
    );
    // A call of any function may run every body: the one list of them all stands for its calls.
    const found = callees.includes(ANY_FUNCTION)
      ? this.allBodies
      : callees.flatMap((callee) =>
          typeof callee === "string" ? (this.definitions.get(callee) ?? []) : [],
        );
    this.called.set(body, found);
    return found;
  }

  /** Reads the events of a body: a local set or a set or call in a subshell stays inside. */
  private readEffect(body: CommandScope): FunctionEffect {
    const names = new Map<string, NameEffect>();
    const sourced: SourcedEvent[] = [];
    let hasSource = false;
    for (const event of this.byFunction.get(body) ?? []) {
      const isOwnShell = this.frameOf(event.scope) === body;
      const resolved = event.kind !== "call" ? [event] : isOwnShell ? this.callEvents(event) : [];
      for (const inner of resolved) {
        hasSource ||= inner.kind === "source" && isOwnShell;
        if (inner.kind === "sourced" && isOwnShell) {
          sourced.push({ ...inner, isSure: inner.isSure && inner.scope === body });
        }
        if (inner.kind !== "set" || (isOwnShell && !inner.isLocal)) {
          addEffect(names, inner, inner.scope === body);
        }
      }
    }
    return { names, sourced, hasSource };
  }
}

/** The events of a text with each call of a function of the text replaced by what it does. */
export function resolvedEvents(
  events: readonly VariableEvent[],
  definitions: ReadonlyMap<string, readonly CommandScope[]>,
): ResolvedEvent[] {
  const effects = new FunctionEffects(events, definitions);
  return events.flatMap((event) => (event.kind === "call" ? effects.callEvents(event) : [event]));
}
