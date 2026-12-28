import { appendAll } from "../list-append.js";
import {
  type CommandScope,
  type LoopVariable,
  parentOf,
  SCOPE_KINDS,
} from "../shell-invocations/command-scopes.js";
import type { Invocation } from "../shell-invocations/found-invocations.js";
import { type BuiltinReplacements, builtinReplacements } from "./builtin-replacements.js";
import { calledFunction } from "./command-programs.js";
import { commandWrites, type KnownWrites, type WriteContext } from "./command-writes.js";
import { programKinds } from "./computed-programs.js";
import type { EffectNames } from "./prior-names.js";
import { isSourceCommand } from "./source-paths.js";
import { type VariableAttributes, variableAttributes } from "./variable-attributes.js";

/**
 * What each command of a script says of its variables (variable-reach.ts), at its offset in the
 * Source, in its scope: a set and the values it may give, an end of what is known of a name (its
 * value comes from the run), a source of code the tool does not read (it may set any name), and
 * a call of a function of the text. A source of a file the tool reads gives the sets and ends
 * that the file leaves, at the source.
 */

/** A set of a name, the offsets of the assignments whose values it may give. */
export interface SetEvent {
  readonly kind: "set";
  readonly name: string;
  readonly at: number;
  readonly scope: CommandScope;
  /** Whether it runs on every path from its scope's start and gives the whole value. */
  readonly isSure: boolean;
  readonly values: readonly number[];
  /** Whether it sets a variable of its function only (`local`, `declare` in a function). */
  readonly isLocal: boolean;
}

export interface EndEvent {
  readonly kind: "end";
  readonly name: string;
  readonly at: number;
  readonly scope: CommandScope;
}

export interface SourceEvent {
  readonly kind: "source";
  readonly at: number;
  readonly scope: CommandScope;
}

/** The callee of a call that may run any function of the text (`$f`). */
export const ANY_FUNCTION: unique symbol = Symbol("any function of the text");

export interface CallEvent {
  readonly kind: "call";
  /** The function called, or any function of the text, each maybe. */
  readonly callee: string | typeof ANY_FUNCTION;
  readonly at: number;
  readonly scope: CommandScope;
  readonly isSure: boolean;
}

/** Where a sourced file's names take effect: the source, or a call of a function holding it. */
export interface SourcedPlace {
  readonly at: number;
  readonly scope: CommandScope;
  /** Whether the place runs on every path from its scope's start. */
  readonly isSure: boolean;
}

/**
 * What a file the tool reads leaves (sourced-scripts.ts), one object per file and text. A
 * source refers to it and does not copy its names: a use reads only its own name of it, so N
 * sources of a file of M names cost N + M, not N × M.
 */
export interface SourcedEffect {
  readonly has: (name: string) => boolean;
  readonly names: () => Iterable<string>;
  /** The event a name the file leaves gives at a place. */
  readonly eventAt: (name: string, place: SourcedPlace) => SetEvent | EndEvent;
  /** The names the file leaves, where the effect is a file's (layered-effect.ts). */
  readonly left?: EffectNames;
}

/** A source of a file the tool reads. */
export interface SourcedEvent extends SourcedPlace {
  readonly kind: "sourced";
  readonly effect: SourcedEffect;
}

export type VariableEvent = SetEvent | EndEvent | SourceEvent | SourcedEvent | CallEvent;

/**
 * What a source of a file the tool reads does to the variables at the source, or undefined
 * when the tool does not read the file (sourced-scripts.ts).
 */
export type SourcedEvents = (invocation: Invocation) => VariableEvent[] | undefined;

/**
 * What a text's sources and its shell's earlier texts give (shell-effects.ts): the events of
 * each source, and those at the text's start.
 */
export interface SourceReading {
  readonly eventsAt: SourcedEvents;
  readonly startEvents: readonly VariableEvent[];
  /** Whether the project's scripts call a function of the text (function-caller-events.ts). */
  readonly isCalledOutside?: (functionName: string) => boolean;
  /** The functions of the files the text sources that the tool reads (sourced-functions.ts). */
  readonly functions?: { readonly has: (name: string) => boolean };
}

/** What the events of a text's commands are read with: its replacements and its sources. */
export interface EventContext {
  readonly replacements: BuiltinReplacements;
  readonly sourced: SourcedEvents;
  /** What its commands write is read with (command-writes.ts). */
  readonly writes: WriteContext;
}

const NO_SOURCED_EVENTS: SourcedEvents = () => undefined;
const NAME_CHARACTER_RE = /[A-Za-z0-9_]/;
const NO_FUNCTIONS = { has: (): boolean => false };

/**
 * The context of a text: what may replace its builtins (builtin-replacements.ts), and the files
 * it sources that the tool reads, if a reading is given; with none, no source is read.
 */
export function eventContext(
  invocations: readonly Invocation[],
  reading?: Pick<SourceReading, "eventsAt" | "functions">,
): EventContext {
  const sourced = reading?.eventsAt ?? NO_SOURCED_EVENTS;
  const functions = reading?.functions ?? NO_FUNCTIONS;
  const isRead = (invocation: Invocation): boolean => sourced(invocation) !== undefined;
  const has = (name: string): boolean => functions.has(name);
  const replacements = builtinReplacements(invocations, { has, isRead });
  const attributes = variableAttributes(invocations);
  const base: WriteContext = { replacements, isReadSource: isRead, attributes };
  const writes = { ...base, programKind: programKinds(invocations, base) };
  return { replacements, sourced, writes };
}

/** Whether a value's text expands a name (`$NAME`, `${NAME}`, `${NAME:-x}`), not a longer one. */
function expandsName(raw: string, name: string): boolean {
  for (const written of [`$${name}`, `\${${name}`]) {
    for (let at = raw.indexOf(written); at >= 0; at = raw.indexOf(written, at + 1)) {
      if (!NAME_CHARACTER_RE.test(raw[at + written.length] ?? "")) {
        return true;
      }
    }
  }
  return false;
}

/**
 * The sets of a command (command-writes.ts) as events: an assignment gives its value; `local v`
 * and `unset v` give none. An append keeps the value before it, so it gives no whole value; so
 * does a set whose value expands the name itself (`PATH=./bin:$PATH`, `FLAGS="$FLAGS -x"`).
 */
function setEvents(invocation: Invocation, writes: KnownWrites): SetEvent[] {
  const { words, scope, isOnEveryPath } = invocation;
  const at = words[0]?.start ?? 0;
  const { isLocal } = writes;
  const sets = writes.sets.map(({ name, word, isAppend, head }): SetEvent => {
    const isSure = isOnEveryPath && !isAppend && !expandsName(word.raw.slice(head), name);
    return { kind: "set", name, at: word.start, scope, isSure, values: [word.start], isLocal };
  });
  const empty = (name: string, isOwn: boolean): SetEvent => ({
    ...{ kind: "set", name, at, scope, isSure: isOnEveryPath, values: [], isLocal: isOwn },
  });
  return [
    ...sets,
    ...writes.locals.map((name) => empty(name, true)),
    ...writes.unsets.map((name) => empty(name, false)),
  ];
}

/** What one command says of the variables (above), read with its text's context. */
export function commandEvents(invocation: Invocation, context: EventContext): VariableEvent[] {
  const { words, scope, isOnEveryPath } = invocation;
  const at = words[0]?.start ?? 0;
  const { replacements, sourced } = context;
  const writes = commandWrites(invocation, context.writes);
  if (writes.kind === "unknown") {
    // What a command runs writes after its words are expanded, its program found in PATH too.
    const ran = words.at(-1)?.end ?? at;
    return [{ kind: "source", at: writes.isInWords ? at : ran, scope }];
  }
  const isSource = isSourceCommand(words);
  const events: VariableEvent[] = isSource ? [...(sourced(invocation) ?? [])] : [];
  appendAll(
    events,
    writes.ends.map((name) => ({ kind: "end", name, at, scope }) as const),
  );
  const callee = calledFunction(invocation, replacements);
  // A callback (`mapfile -C put`) is a maybe call; a program the run names may call any
  // function of the text, which one event stands for (command-writes.ts).
  const any: CallEvent["callee"][] = writes.isAnyFunctionCalled ? [ANY_FUNCTION] : [];
  const maybe = [...writes.calls, ...any];
  for (const named of maybe) {
    events.push({ kind: "call", callee: named, at, scope, isSure: false });
  }
  if (callee !== undefined && replacements.functions.has(callee)) {
    events.push({ kind: "call", callee, at, scope, isSure: isOnEveryPath });
  } else if (!isSource) {
    // A call of a function that a sourced file defines (shell-effects.ts).
    appendAll(events, sourced(invocation) ?? []);
  }
  appendAll(events, setEvents(invocation, writes));
  return events;
}

/**
 * Whether an event changes the shell of its function or script: not one in a subshell or a
 * second shell, whose changes stay there.
 */
export function changesOuterShell(scope: CommandScope): boolean {
  for (let at: CommandScope | undefined = scope; at !== undefined; at = parentOf(at)) {
    if (SCOPE_KINDS[at.kind].isOwnShell) {
      return false;
    }
    if (at.kind === "function") {
      return true;
    }
  }
  return true;
}

/**
 * The ends that a loop's name gets where the loop is written: of the name, and of the targets a
 * name reference writes; any name where a reference's target is not known.
 */
export function loopEvents(loop: LoopVariable, attributes: VariableAttributes): VariableEvent[] {
  const { name, offset: at, scope } = loop;
  const of = attributes.of(name);
  if (of?.isReference === true && of.targets === undefined) {
    return [{ kind: "source", at, scope }];
  }
  const targets = of?.isReference === true ? [...(of.targets ?? [])] : [];
  return [name, ...targets].map((one): EndEvent => ({ kind: "end", name: one, at, scope }));
}
