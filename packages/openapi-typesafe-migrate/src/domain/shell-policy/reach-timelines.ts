import type { CommandScope } from "../shell-invocations/command-scopes.js";
import type { ResolvedEvent } from "./function-effects.js";
import type { SetEvent } from "./variable-events.js";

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

/** The events of one function's body (or of the script outside them) by name, and its sources. */
export interface ScriptIndex {
  readonly names: Map<string, NameEvents>;
  readonly sources: number[];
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

/** Adds one event to the index of its body. */
function addEvent(index: ScriptIndex, event: ResolvedEvent): void {
  if (event.kind === "source") {
    index.sources.push(event.at);
    return;
  }
  const named = index.names.get(event.name) ?? emptyEvents();
  index.names.set(event.name, named);
  if (event.kind === "end") {
    named.ends.push(event.at);
    return;
  }
  named.sets.push(event);
  named.offsets.push(event.at);
  if (event.isSure) {
    addOffset(named.sure, event.scope, event.at);
  }
}

/** The events of a script by the body that holds them (`ownerOf`), in the order of the text. */
export function indexed(
  events: readonly ResolvedEvent[],
  ownerOf: (scope: CommandScope) => Owner,
): Map<Owner, ScriptIndex> {
  const owners = new Map<Owner, ScriptIndex>();
  for (const event of events) {
    const owner = ownerOf(event.scope);
    const index = owners.get(owner) ?? { names: new Map(), sources: [] };
    owners.set(owner, index);
    addEvent(index, event);
  }
  return owners;
}

const setValues = (set: SetEvent): readonly number[] => set.values;

/**
 * The values of the sets from `from` up to `until` that run in the shell of the use, unless
 * something ends them there: a set in a subshell beside the use gives it nothing.
 */
export function valuesBetween(timeline: Timeline, from: number, until: number) {
  const { events, sources, isInUseShell } = timeline;
  const end = Math.max(lastBefore(events.ends, until), lastBefore(sources, until));
  if (end >= from) {
    return undefined;
  }
  const first = countBefore(events.offsets, from);
  return events.sets
    .slice(first, countBefore(events.offsets, until))
    .filter((set) => isInUseShell(set.scope))
    .flatMap(setValues);
}

/** The value a second shell's command gives a name, and the sets after it. */
export function fromEnvironment(timeline: Timeline, given: number | undefined, until: number) {
  const after = given === undefined ? undefined : valuesBetween(timeline, given, until);
  return given === undefined || after === undefined ? undefined : [given, ...after];
}
