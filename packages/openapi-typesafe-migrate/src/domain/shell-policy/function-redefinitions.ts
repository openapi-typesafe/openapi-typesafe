import type { CommandScope } from "../shell-invocations/command-scopes.js";
import type { Invocation } from "../shell-invocations/invocation-finder.js";

/**
 * The later definitions of a function that replace a body for the calls after them (round 25):
 * `gen() { npx openapi-typescript "$@"; }`, then `gen() { echo "$@"; }`, then `gen -it` runs
 * the echo, so the call passes nothing to the generator. Only a definition the script runs on
 * every path replaces the body: one at its top, not in a branch, a loop or another function. A
 * definition is seen by the commands of its body, so an empty body is not seen; it then
 * replaces nothing, which keeps the call's step. The starts of each name's definitions are read
 * once for a script, so a script of many definitions costs its length.
 */

type FunctionScope = Extract<CommandScope, { kind: "function" }>;

/** Where the top definitions of each function start, sorted, by its name. */
type DefinitionStarts = ReadonlyMap<string, readonly number[]>;

const STARTS = new WeakMap<readonly Invocation[], DefinitionStarts>();

/** The scope of the function whose body holds a command, its innermost one. */
function functionScopeOf(scope: CommandScope): FunctionScope | undefined {
  for (let at: CommandScope | undefined = scope; at !== undefined; ) {
    if (at.kind === "function") {
      return at;
    }
    at = at.kind === "script" ? undefined : at.parent;
  }
  return undefined;
}

/** The starts of the top definitions of each function of a script (above). */
function definitionStarts(invocations: readonly Invocation[]): DefinitionStarts {
  const known = STARTS.get(invocations);
  if (known !== undefined) {
    return known;
  }
  const byName = new Map<string, Set<number>>();
  for (const { scope } of invocations) {
    const owner = functionScopeOf(scope);
    if (owner !== undefined && owner.parent.kind === "script") {
      const starts = byName.get(owner.name) ?? new Set<number>();
      starts.add(owner.span.start);
      byName.set(owner.name, starts);
    }
  }
  const sorted = new Map([...byName].map(([name, starts]) => [name, [...starts].sort(byOffset)]));
  STARTS.set(invocations, sorted);
  return sorted;
}

const byOffset = (left: number, right: number): number => left - right;

/** The index of the first of the sorted `starts` after `offset`. */
function firstAfter(starts: readonly number[], offset: number): number {
  let [low, high] = [0, starts.length];
  while (low < high) {
    const middle = (low + high) >> 1;
    [low, high] = (starts[middle] ?? 0) <= offset ? [middle + 1, high] : [low, middle];
  }
  return low;
}

/** The definitions of a function's name in a script and where the body read starts. */
export interface Definitions {
  readonly at: number;
  readonly starts: readonly number[];
}

/** The definitions of `name` in a script whose body read starts at `definedAt`. */
export const definitionsOf = (
  name: string,
  invocations: readonly Invocation[],
  definedAt: number,
): Definitions => ({ at: definedAt, starts: definitionStarts(invocations).get(name) ?? [] });

/** Whether a call of the script's top at `at` runs a later definition (above), not the body. */
export function isReplacedAt(definitions: Definitions, at: number): boolean {
  const next = definitions.starts[firstAfter(definitions.starts, definitions.at)];
  return next !== undefined && next < at;
}
