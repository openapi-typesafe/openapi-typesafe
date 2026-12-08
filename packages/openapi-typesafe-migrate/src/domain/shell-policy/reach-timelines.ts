import type { CommandScope } from "../shell-invocations/command-scopes.js";
import type { ResolvedEvent } from "./function-effects.js";
import type { EndEvent, SetEvent, SourcedEffect, SourcedEvent } from "./variable-events.js";

/**
 * The events of a script in the order of the text, by the function body that holds them, for
 * variable-reach.ts: binary search finds the sets, ends and sources between two offsets.
 */

/** What a script says of one name, each list in the order of the text. */
export interface NameEvents {
  readonly sets: SetEvent[];
  readonly offsets: number[];
  /** The offsets of the sure sets, by the scope they are sure in. */
  readonly sure: Map<CommandScope, number[]>;
  readonly ends: number[];
}

/** A set or an end of one name. */
type NamedEvent = SetEvent | EndEvent;

/**
 * The events of one function's body (or of the script outside them): its own by name, the
 * places of each file it sources by the file's effect, and its sources of code the tool does
 * not read. `built` keeps the lists of each name read so far (eventsOfName).
 */
export interface ScriptIndex {
  readonly named: Map<string, NamedEvent[]>;
  readonly sourced: Map<SourcedEffect, SourcedEvent[]>;
  readonly sources: number[];
  readonly built: Map<string, NameEvents>;
}

/**
 * What one body says of one name, the sources that may change any name there, and whether a
 * set's scope runs in the shell of the use, so that its value may reach the use.
 */
export interface Timeline {
  readonly events: NameEvents;
  readonly sources: readonly number[];
  readonly isInUseShell: (scope: CommandScope) => boolean;
}

/** A function's body, or undefined for the script outside every body. */
export type Owner = CommandScope | undefined;

export const NO_OFFSETS: readonly number[] = [];

/**
 * How many sets one use reads at most. A set that is not sure (`PATH=./d1:$PATH`, a set in a
 * branch) keeps the sets before it, so a text of N such sets, each before a use, would read N
 * sets at each use: square work. Past the cap the use is open (a step, never a wrong rename);
 * real texts reach a handful of sets.
 */
const MAX_REACHING_SETS = 128;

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
export const lastBefore = (offsets: readonly number[], offset: number): number =>
  offsets[countBefore(offsets, offset) - 1] ?? -1;

const emptyEvents = (): NameEvents => ({ sets: [], offsets: [], sure: new Map(), ends: [] });
export const NO_EVENTS = emptyEvents();

const addOffset = (byScope: Map<CommandScope, number[]>, scope: CommandScope, at: number) => {
  const inScope = byScope.get(scope) ?? [];
  inScope.push(at);
  byScope.set(scope, inScope);
};

/** The events of one name, in the order of the text, as the lists that binary search reads. */
function nameEventsOf(events: readonly NamedEvent[]): NameEvents {
  const named = emptyEvents();
  for (const event of events) {
    if (event.kind === "end") {
      named.ends.push(event.at);
      continue;
    }
    named.sets.push(event);
    named.offsets.push(event.at);
    if (event.isSure) {
      addOffset(named.sure, event.scope, event.at);
    }
  }
  return named;
}

/**
 * What a body says of a name: its own sets and ends, and those of the files it sources that
 * leave the name, made when a use first reads the name. A source refers to its file's effect,
 * so a file's other names cost nothing here.
 */
export function eventsOfName(index: ScriptIndex, name: string): NameEvents {
  const known = index.built.get(name);
  if (known !== undefined) {
    return known;
  }
  const own = index.named.get(name) ?? [];
  const sourced: NamedEvent[] = [];
  for (const [effect, places] of index.sourced) {
    if (effect.has(name)) {
      sourced.push(...places.map((place) => effect.eventAt(name, place)));
    }
  }
  // At one offset the sourced events come first: what the earlier texts of a shell leave sits
  // at the text's start, before its first command's set, which replaces it (`FLAGS=--a1` after
  // an item that set `--a0`), so a job of such items reads one value at each use, not all.
  const all = sourced.length === 0 ? own : [...sourced, ...own].sort((a, b) => a.at - b.at);
  const events = nameEventsOf(all);
  index.built.set(name, events);
  return events;
}

/** Adds one event to the index of its body. */
function addEvent(index: ScriptIndex, event: ResolvedEvent): void {
  if (event.kind === "source") {
    index.sources.push(event.at);
    return;
  }
  if (event.kind === "sourced") {
    const places = index.sourced.get(event.effect) ?? [];
    places.push(event);
    index.sourced.set(event.effect, places);
    return;
  }
  const named = index.named.get(event.name) ?? [];
  named.push(event);
  index.named.set(event.name, named);
}

/** The events of a script by the body that holds them (`ownerOf`), in the order of the text. */
export function indexed(
  events: readonly ResolvedEvent[],
  ownerOf: (scope: CommandScope) => Owner,
): Map<Owner, ScriptIndex> {
  const owners = new Map<Owner, ScriptIndex>();
  for (const event of events) {
    const owner = ownerOf(event.scope);
    const index = owners.get(owner) ?? {
      ...{ named: new Map(), sourced: new Map(), sources: [] },
      built: new Map(),
    };
    owners.set(owner, index);
    addEvent(index, event);
  }
  return owners;
}

const setValues = (set: SetEvent): readonly number[] => set.values;

/**
 * The first set to read from an offset: the last sure one there, if any, as a later sure set at
 * one place replaces the ones before it (the earlier texts' names, eventsOfName).
 */
function firstFrom(events: NameEvents, from: number): number {
  const first = countBefore(events.offsets, from);
  for (let at = countBefore(events.offsets, from + 1) - 1; at > first; at--) {
    if (events.sets[at]?.isSure === true) {
      return at;
    }
  }
  return first;
}

/**
 * The values of the sets from `from` up to `until` that run in the shell of the use, unless
 * something ends them there: a set in a subshell beside the use gives it nothing. Open (undefined)
 * past MAX_REACHING_SETS.
 */
export function valuesBetween(timeline: Timeline, from: number, until: number) {
  const { events, sources, isInUseShell } = timeline;
  const end = Math.max(lastBefore(events.ends, until), lastBefore(sources, until));
  if (end >= from) {
    return undefined;
  }
  const first = firstFrom(events, from);
  const last = countBefore(events.offsets, until);
  if (last - first > MAX_REACHING_SETS) {
    return undefined;
  }
  return events.sets
    .slice(first, last)
    .filter((set) => isInUseShell(set.scope))
    .flatMap(setValues);
}

/** The value a second shell's command gives a name, and the sets after it. */
export function fromEnvironment(timeline: Timeline, given: number | undefined, until: number) {
  const after = given === undefined ? undefined : valuesBetween(timeline, given, until);
  return given === undefined || after === undefined ? undefined : [given, ...after];
}
