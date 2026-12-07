import type { Span } from "../source/span.js";

/**
 * The scopes of the commands of a script, for what the shell knows of its variables
 * (shell-policy/variable-reach.ts). The commands of a scope run on every path from its start,
 * unless an `&&` or `||` guards them; a set there gives the value to the uses after it in the
 * same scope and in the scopes inside it.
 *
 * - `script`: a text the reader starts at.
 * - `branch`: a list of `if`, `case` or `eval`'s text, which runs or not, in the same shell: its
 *   sets may reach the uses after it.
 * - `loop`: the condition or body of a loop: it may run again, so a set later in it may reach a
 *   use before it, up to `end`.
 * - `subshell`: `( … )`, a part of a pipeline, `$(…)`: its sets stay in it.
 * - `shell`: a second shell's script (`sh -c`, a script a shell reads from a pipe): its sets
 *   stay in it, and it starts with the exported variables only.
 * - `function`: a function's body, which runs where the function is called, with what holds
 *   there; its sets reach the callers' uses after the call.
 *
 * A group (`{ …; }`) is no scope of its own: it runs where it is written.
 */
export type CommandScope =
  | { readonly kind: "script" }
  | { readonly kind: "branch" | "subshell" | "shell"; readonly parent: CommandScope }
  | { readonly kind: "loop"; readonly parent: CommandScope; readonly end: number }
  | {
      readonly kind: "function";
      readonly parent: CommandScope;
      readonly name: string;
      /** The body in the Source. */
      readonly span: Span;
    };

/** The scope that holds a scope, or none for a script's own. */
export const parentOf = (scope: CommandScope): CommandScope | undefined =>
  scope.kind === "script" ? undefined : scope.parent;

/**
 * The name a `for` or `select` loop sets on each round, from words only the run knows, and
 * where: its value is open after the loop.
 */
export interface LoopVariable {
  readonly name: string;
  readonly offset: number;
  readonly scope: CommandScope;
}
