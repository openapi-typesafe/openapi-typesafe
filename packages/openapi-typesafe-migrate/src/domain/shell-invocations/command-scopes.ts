import type { WordPart } from "../shell-lexer/word-parts.js";
import type { Span } from "../source/span.js";

/**
 * The scopes of the commands of a script, for what the shell knows of its variables
 * (shell-policy/variable-reach.ts). The commands of a scope run on every path from its start,
 * unless an `&&` or `||` guards them; a set there gives the value to the uses after it in the
 * same scope and in the scopes inside it.
 *
 * - `script`: a text the reader starts at.
 * - `branch`: a list of `if`, `case` or `eval`'s text, which runs or not, in the same shell: its
 *   sets may reach the uses after it, unless the list ends with `exit` or `return`
 *   (`isEnding`): the code after it runs only where the list did not.
 * - `loop`: the condition or body of a loop: it may run again, so a set later in it may reach a
 *   use before it, up to `end`.
 * - `subshell`: `( … )`, a part of a pipeline, `$(…)`, a list that `&` ends: its sets stay in
 *   it.
 * - `shell`: a second shell's script (`sh -c '…'`, a here-document a shell runs): its sets
 *   stay in it. A name its command gives it (`FLAGS=x sh -c …`) has that value there; any
 *   other has the value it has where the shell starts, or none: bash passes a name on when it
 *   is exported or came from the environment, and an assignment changes what it passes.
 * - `function`: a function's body, which runs where the function is called, with what holds
 *   there; its sets reach the callers' uses after the call. A definition after `&&` or `||`
 *   (`false && f() { …; }`) keeps that guard: the function may be defined or not.
 *
 * A group (`{ …; }`) is no scope of its own: it runs where it is written.
 */
export type CommandScope =
  | { readonly kind: "script" }
  | { readonly kind: "branch"; readonly parent: CommandScope; readonly isEnding?: boolean }
  | { readonly kind: "subshell"; readonly parent: CommandScope }
  | {
      readonly kind: "shell";
      readonly parent: CommandScope;
      /** The names the command gives the shell, each with the offset of its assignment. */
      readonly environment: ShellEnvironment;
    }
  | { readonly kind: "loop"; readonly parent: CommandScope; readonly end: number }
  | {
      readonly kind: "function";
      readonly parent: CommandScope;
      readonly name: string;
      /** The body in the Source. */
      readonly span: Span;
      /** Whether an `&&` or `||` guards the definition: it may be defined or not. */
      readonly isGuarded?: boolean;
    };

/**
 * The names a command gives a second shell it starts (`FLAGS=x sh -c …`, `env FLAGS=x sh`),
 * each with the offset of the assignment that gives its value, or undefined for an append,
 * whose value the tool does not read there.
 */
export type ShellEnvironment = ReadonlyMap<string, number | undefined>;

/** What a kind of scope means for the commands in it (above). */
interface ScopeKindTraits {
  /** Whether its commands run in a shell of their own: what they set or define stays there. */
  readonly isOwnShell: boolean;
  /** Whether its commands may run not once in text order: a branch, a loop, a function body. */
  readonly isOutOfOrder: boolean;
  /**
   * Whether it runs in the shell around it as a part of that shell's own text (a branch, a
   * loop), so its sets reach the uses after it there; any other kind is a frame of its own.
   */
  readonly isPartOfOuter: boolean;
}

/**
 * The traits of each kind of scope. A record over every kind, so a new kind does not build
 * until it says how it runs: no reader falls back to a default for it.
 */
export const SCOPE_KINDS: Readonly<Record<CommandScope["kind"], ScopeKindTraits>> = {
  script: { isOwnShell: false, isOutOfOrder: false, isPartOfOuter: false },
  branch: { isOwnShell: false, isOutOfOrder: true, isPartOfOuter: true },
  subshell: { isOwnShell: true, isOutOfOrder: false, isPartOfOuter: false },
  shell: { isOwnShell: true, isOutOfOrder: false, isPartOfOuter: false },
  loop: { isOwnShell: false, isOutOfOrder: true, isPartOfOuter: true },
  function: { isOwnShell: false, isOutOfOrder: true, isPartOfOuter: false },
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
  /** Where the loop ends: its body's commands read the name between `offset` and here. */
  readonly end?: number;
  /** The words after `in`, as the text of their reading writes them (below). */
  readonly items?: LoopItems;
  /** Whether the name gets a line of input (`REPLY` of `select`), no word of the list. */
  readonly isInput?: boolean;
}

/**
 * The words a `for` loop runs over, with the text their parts are spans of. None stands for
 * `for x` with no `in`, which runs over the body's parameters; an empty `in` list runs nothing,
 * so reading it as the parameters too only adds steps.
 */
export interface LoopItems {
  readonly text: string;
  readonly words: readonly { readonly parts: readonly WordPart[] }[];
}

/**
 * A hole of a second shell's text that the shell around it fills before that shell starts
 * (`sh -c "… $FLAGS"`, an unquoted here-document): its value is read in the outer scope.
 */
export interface HoleScope {
  readonly offset: number;
  readonly scope: CommandScope;
}
