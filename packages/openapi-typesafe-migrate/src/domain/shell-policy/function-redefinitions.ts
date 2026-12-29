import { type CommandScope, parentOf, SCOPE_KINDS } from "../shell-invocations/command-scopes.js";
import type { Invocation } from "../shell-invocations/invocation-finder.js";

/**
 * The later definitions of a function that replace a body for the calls after them (round 25):
 * `gen() { npx openapi-typescript "$@"; }`, then `gen() { echo "$@"; }`, then `gen -it` runs
 * the echo, so the call passes nothing to the generator. Only a definition the script runs on
 * every path replaces the body (`isOnEveryPath`, round 26: not after `&&` or `||`, not in a
 * list that `&` ends). A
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
  for (let at: CommandScope | undefined = scope; at !== undefined; at = parentOf(at)) {
    if (at.kind === "function") {
      return at;
    }
  }
  return undefined;
}

/**
 * Whether a definition runs on every path of the script, so it replaces the body for the calls
 * after it: one at the top that no `&&` or `||` guards. A branch or a loop may not run it; a
 * subshell (`( … )`, a pipe stage, a list that `&` ends), a second shell and another function's
 * body keep it to themselves or to their own calls.
 */
function isOnEveryPath(definition: FunctionScope): boolean {
  const { isOwnShell, isOutOfOrder } = SCOPE_KINDS[definition.parent.kind];
  return !isOwnShell && !isOutOfOrder && definition.isGuarded !== true;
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
    if (owner !== undefined && isOnEveryPath(owner)) {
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
export function firstAfter(starts: readonly number[], offset: number): number {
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

/** Whether a command runs where the definition of `name` at `at` is the one in force. */
export function reachedFrom(name: string, invocations: readonly Invocation[], at: number) {
  const defined = definitionsOf(name, invocations, at);
  return ({ words }: Invocation): boolean => {
    const start = words[0]?.start ?? 0;
    return start >= at && !isReplacedAt(defined, start);
  };
}
