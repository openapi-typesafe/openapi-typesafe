import { commandRoles } from "../command-roles.js";
import type { ReachingSets } from "../file-variables.js";
import { inputAssignments } from "../input-assignments.js";
import { DECLARATION_BUILTINS, shellAssignments } from "../shell-assignments.js";
import type { Invocation } from "../shell-invocations/found-invocations.js";

/**
 * Where a shell variable of a script is known (ADR-048, item 6): at a use only when every path
 * from the start of the script to the use sets it in the same shell, with no code the tool
 * cannot read in between. Else its value comes from the environment or from code the tool does
 * not see, so it may hold old flags. This is the one place of that rule.
 *
 * - A set counts only where it runs on every path: not in a branch, a loop, a group, after
 *   `&&` or `||`, in a pipeline (bash runs each part in a subshell), a function body or a
 *   nested script (another shell).
 * - A `read` of the name (its value is input) and a `source` or `.` of another file (it may set
 *   any name) end what the sets before them say.
 * - A set that comes only after the use says nothing at the use.
 *
 * The value at a use is read from the sets that reach it only, found by binary search in the
 * sets of its name: each use reads a few values, not all the sets of the text.
 */

/** Programs that run another file in the same shell, so it may set any variable. */
const SOURCE_PROGRAMS: ReadonlySet<string> = new Set(["source", "."]);

/**
 * The offsets of what a script says of one name, each list in the order of the text: every set,
 * the sets that run on every path and give the whole value, and the ends.
 */
interface NameEvents {
  readonly sets: number[];
  readonly sure: number[];
  readonly ends: number[];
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

const eventsOf = (events: Map<string, NameEvents>, name: string): NameEvents => {
  const found = events.get(name) ?? { sets: [], sure: [], ends: [] };
  events.set(name, found);
  return found;
};

/** Whether a command sets variables of its shell: `F=x`, `export F=x`; not `F=x program`. */
function setsShellVariables({ words }: Invocation): boolean {
  const { program } = commandRoles(words);
  return program === undefined || DECLARATION_BUILTINS.has(words[program]?.value ?? "");
}

/** Adds what one command says to the events: sets, reads of input, sources. */
function addEvents(invocation: Invocation, events: Map<string, NameEvents>, sources: number[]) {
  const at = invocation.words[0]?.start ?? 0;
  if (SOURCE_PROGRAMS.has(invocation.words[0]?.value ?? "")) {
    sources.push(at);
  }
  for (const name of inputAssignments(invocation.words)) {
    eventsOf(events, name).ends.push(at);
  }
  if (!setsShellVariables(invocation)) {
    return;
  }
  for (const { name, word, isAppend } of shellAssignments(invocation.words)) {
    const named = eventsOf(events, name);
    named.sets.push(word.start);
    // A set in a branch or another shell may run or not; an append keeps the value before it.
    if (invocation.isOnEveryPath === true && !isAppend) {
      named.sure.push(word.start);
    }
  }
}

const order = (offsets: number[]): number[] => offsets.sort((left, right) => left - right);

/**
 * Where the variables of a script's commands are known, read once, in the order of the text:
 * at a use, the sets that may give the value are the last sure set and every set after it.
 */
export function variableReach(invocations: readonly Invocation[]): ReachingSets {
  const events = new Map<string, NameEvents>();
  const sources: number[] = [];
  for (const invocation of invocations) {
    addEvents(invocation, events, sources);
  }
  for (const { sets, sure, ends } of events.values()) {
    order(sets);
    order(sure);
    order(ends);
  }
  order(sources);
  return (name, offset) => {
    const found = events.get(name);
    const sure = found === undefined ? -1 : lastBefore(found.sure, offset);
    const end = Math.max(lastBefore(found?.ends ?? [], offset), lastBefore(sources, offset));
    if (found === undefined || sure < 0 || sure <= end) {
      return undefined;
    }
    return found.sets.slice(countBefore(found.sets, sure), countBefore(found.sets, offset));
  };
}
