import { type CommandScope, parentOf } from "../shell-invocations/command-scopes.js";
import type { Invocation } from "../shell-invocations/found-invocations.js";
import type { PriorNames } from "./prior-names.js";
import type { SourcedEffect, VariableEvent } from "./variable-events.js";

/**
 * A function of a sourced file runs where a script that sources the file calls it, so a use in
 * its body that the body does not set reads what reaches the calls (variable-reach.ts). The
 * calls of the text itself are read as they are; where the project's scripts are all the
 * callers the tool can find (function-callers.ts), what reaches their calls is an event at the
 * start of the body: sure where the text calls the function nowhere itself, so those calls
 * stand for every call, and beside the text's own calls otherwise.
 */

/** What reaches the calls of a function of the text from the callers the project shows. */
export type CallerNames = Pick<PriorNames, "get">;

/**
 * The names at the calls of each function of a sourced file, from the scripts that source it,
 * or undefined where a caller the tool cannot see may call it.
 */
export type FunctionCallers = (functionName: string) => CallerNames | undefined;

type FunctionScope = Extract<CommandScope, { readonly kind: "function" }>;

/** The function bodies that hold the commands of a text. */
function functionScopes(invocations: readonly Invocation[]): Set<FunctionScope> {
  const scopes = new Set<FunctionScope>();
  for (const { scope: start } of invocations) {
    for (
      let scope: CommandScope | undefined = start;
      scope !== undefined;
      scope = parentOf(scope)
    ) {
      if (scope.kind === "function") {
        scopes.add(scope);
      }
    }
  }
  return scopes;
}

/** The names of the programs a text calls. */
const calledNames = (invocations: readonly Invocation[]): Set<string> =>
  new Set(invocations.flatMap(({ words }) => words.map(({ value }) => value)));

/** The events at the start of each function body of a text, from its callers in the project. */
export function callerEvents(
  invocations: readonly Invocation[],
  callers: FunctionCallers | undefined,
  effectOf: (names: CallerNames) => SourcedEffect,
): VariableEvent[] {
  if (callers === undefined) {
    return [];
  }
  // Any word of the text that names the function may call it (`eval f`, `f`): not sure then.
  const called = calledNames(invocations);
  return [...functionScopes(invocations)].flatMap((scope): VariableEvent[] => {
    const names = callers(scope.name);
    if (names === undefined) {
      return [];
    }
    const at = scope.span.start;
    const isSure = !called.has(scope.name);
    return [{ kind: "sourced", at, scope, isSure, effect: effectOf(names) }];
  });
}
