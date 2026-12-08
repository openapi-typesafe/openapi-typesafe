import { commandRoles } from "../command-roles.js";
import { type CommandScope, parentOf } from "../shell-invocations/command-scopes.js";
import type { Invocation } from "../shell-invocations/found-invocations.js";
import { type PassedFlags, passedFlags, UNKNOWN_CALLERS } from "./caller-arguments.js";

/**
 * What a script's own commands make its positional parameters (`$1`, `"$@"`) where a command
 * of the script itself (not a function's) reads them: `set -- -it` or `set a b` gives them, and
 * `shift` drops some. The last such command before the use decides: a `set` on every path of the
 * script gives its words; any other (`shift`, a `set` in a branch) leaves words the tool does
 * not know. With none, the script's callers give them.
 */

const SET = "set";
const SHIFT = "shift";
const END_OF_OPTIONS = "--";
const SINGLE_DASH = "-";
/** `set -o name` and `set +o name`: the option names a shell option, not a parameter. */
const NAMED_OPTIONS: ReadonlySet<string> = new Set(["-o", "+o"]);
const OPTION_RE = /^[-+]/;
/** The scopes that run in the script's own shell (command-scopes.ts). */
const SAME_SHELL_SCOPES: ReadonlySet<CommandScope["kind"]> = new Set(["script", "branch", "loop"]);

/** The words a `set` command gives the positional parameters, or undefined if it gives none. */
function setWords(values: readonly string[]): string[] | undefined {
  for (let at = 0; at < values.length; at += 1) {
    const value = values[at] as string;
    if (value === END_OF_OPTIONS || value === SINGLE_DASH) {
      return values.slice(at + 1);
    }
    if (!OPTION_RE.test(value)) {
      return values.slice(at);
    }
    at += NAMED_OPTIONS.has(value) ? 1 : 0;
  }
  return undefined;
}

/** Whether a command runs in the script's own shell, not a subshell nor a function. */
function isOwnShell({ scope, functionName }: Invocation): boolean {
  if (functionName !== undefined) {
    return false;
  }
  for (let at: CommandScope | undefined = scope; at !== undefined; at = parentOf(at)) {
    if (!SAME_SHELL_SCOPES.has(at.kind)) {
      return false;
    }
  }
  return true;
}

/** What a command does to the positional parameters: gives words, or changes them unknown. */
function positionalChange(invocation: Invocation): PassedFlags | undefined {
  const { words } = invocation;
  const program = commandRoles(words).program;
  const name = words[program ?? -1]?.value;
  if (program === undefined || (name !== SET && name !== SHIFT) || !isOwnShell(invocation)) {
    return undefined;
  }
  const given = name === SET ? setWords(words.slice(program + 1).map((w) => w.value)) : [];
  if (given === undefined) {
    return undefined;
  }
  const isSure = name === SET && invocation.isOnEveryPath && invocation.scope.kind === "script";
  return isSure ? passedFlags(given) : UNKNOWN_CALLERS;
}

/** Whether a command is in a loop, which may run it again before an earlier command. */
function isInLoop({ scope }: Invocation): boolean {
  for (let at: CommandScope | undefined = scope; at !== undefined; at = parentOf(at)) {
    if (at.kind === "loop") {
      return true;
    }
  }
  return false;
}

/** Whether a use reads the script's own parameters: not a function's, nor a second shell's. */
function readsScriptParameters({ scope, functionName }: Invocation): boolean {
  for (let at: CommandScope | undefined = scope; at !== undefined; at = parentOf(at)) {
    if (at.kind === "shell" || at.kind === "function") {
      return false;
    }
  }
  return functionName === undefined;
}

/**
 * What the script's commands before `use` make its positional parameters, and where; undefined
 * where none changes them, so the callers decide. A change in a loop may come before the use
 * on a later round, wherever it is written.
 */
export function positionalSet(use: Invocation, invocations: readonly Invocation[]) {
  if (!readsScriptParameters(use)) {
    return undefined;
  }
  const at = use.words[0]?.start ?? 0;
  let found: { readonly at: number; readonly passed: PassedFlags } | undefined;
  for (const invocation of invocations) {
    const start = invocation.words[0]?.start ?? 0;
    const isBefore = start < at || isInLoop(invocation);
    const passed = isBefore ? positionalChange(invocation) : undefined;
    if (passed !== undefined && (found === undefined || start > found.at)) {
      found = { at: start, passed };
    }
  }
  return found;
}
