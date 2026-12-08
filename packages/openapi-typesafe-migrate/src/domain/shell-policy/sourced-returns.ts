import { commandRoles } from "../command-roles.js";
import { type CommandScope, parentOf } from "../shell-invocations/command-scopes.js";
import type { Invocation } from "../shell-invocations/found-invocations.js";
import { TEXT_END } from "./text-values.js";

/**
 * Where a sourced file gives control back to the script that sources it: each `return` in the
 * file's own shell (bash returns from a sourced file as from a function), and its end, unless a
 * `return` on every path of the file comes first. The names the file leaves are those at any of
 * these places (shell-effects.ts `textEffect`).
 */

const RETURN = "return";
/** The scopes that run in the shell they are written in (command-scopes.ts). */
const SAME_SHELL_SCOPES: ReadonlySet<CommandScope["kind"]> = new Set(["script", "branch", "loop"]);

/** Whether a command is a `return` that ends the file itself, not a subshell or a function. */
export function isFileReturn({ words, scope, functionName }: Invocation): boolean {
  if (functionName !== undefined || words[commandRoles(words).program ?? -1]?.value !== RETURN) {
    return false;
  }
  for (let at: CommandScope | undefined = scope; at !== undefined; at = parentOf(at)) {
    if (!SAME_SHELL_SCOPES.has(at.kind)) {
      return false;
    }
  }
  return true;
}

/** The places a file's `returns` (in text order) and its end give control back. */
export function returnEnds(returns: readonly Invocation[]): readonly number[] {
  if (returns.length === 0) {
    return TEXT_END;
  }
  const ends: number[] = [];
  for (const one of returns) {
    ends.push(one.words[0]?.start ?? 0);
    if (one.isOnEveryPath && one.scope.kind === "script") {
      return ends;
    }
  }
  return [...ends, ...TEXT_END];
}
