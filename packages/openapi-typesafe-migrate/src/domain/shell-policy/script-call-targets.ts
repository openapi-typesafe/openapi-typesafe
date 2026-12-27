import { definedAt } from "../call-graph/shell-bodies.js";
import { type CallableScripts, type ScriptCall, scriptCalls } from "../package-script-calls.js";
import { type CommandScope, parentOf } from "../shell-invocations/command-scopes.js";
import type { Invocation } from "../shell-invocations/found-invocations.js";
import { findInvocations } from "../shell-invocations/invocation-finder.js";
import type { ShellWord } from "../shell-word-parts.js";
import { stateChangedBefore } from "./shell-state-changes.js";

/**
 * The script calls of a package.json script's text, each with where it runs (ADR-048, twentieth
 * and twenty-first reviews). A call runs the script of its own manifest only where the tool
 * proves it: the package manager reader proves the call's own words and launchers leave its
 * place alone (manager-invocations.ts), and no command before it in its shell may have changed
 * the folder or the manager's settings (shell-state-changes.ts). Any other call may run a script
 * of that name of any package, so it is read as a call across the workspace, and it is never
 * renamed with a script of its own file. A call whose script name is an expansion
 * (`npm run $S`) may run any script.
 */

/** A call of a script's text, with its words and where it runs. */
export interface TextScriptCall extends ScriptCall {
  readonly words: readonly ShellWord[];
  /** Whether it may run in another folder than its manifest's: any package's script. */
  readonly isMoved: boolean;
  /** Whether its script name is an expansion: it may run any script. */
  readonly isAnyScript: boolean;
  /** The names it sets for the script (`GEN=x npm run g`), which the script may expand. */
  readonly assigned: readonly string[];
  /** Whether it runs in a function body, where `"$@"` holds the function's arguments. */
  readonly isInFunction: boolean;
}

const ASSIGNMENT_RE = /^[A-Za-z_]\w*=/;
const ASSIGN = "=";
/**
 * A word the shell expands or substitutes, whose value the tool does not read here, or a pattern
 * of script names (`concurrently "npm:gen-*"` runs each script it matches).
 */
const EXPANDED_RE = /[$`*]/;

/** Whether a script name is an expansion (`npm run $S`): the call may run any script. */
const isExpanded = (name: string): boolean => EXPANDED_RE.test(name);

/** The names a command's leading assignments set (`GEN=x npm run g`). */
function assignedNames(values: readonly string[]): string[] {
  const end = values.findIndex((value) => !ASSIGNMENT_RE.test(value));
  return values.slice(0, end === -1 ? values.length : end).map((one) => one.split(ASSIGN)[0] ?? "");
}

/** The names of both scopes, and expansions, for a call that may run any package's script. */
const anyNames = (names: CallableScripts): CallableScripts => ({
  own: {
    has: (name) => names.own.has(name) || names.workspace.has(name) || isExpanded(name),
  },
  workspace: names.workspace,
});

/** Whether a call is proved to run in its manifest's folder (manager-invocations.ts). */
const isHere = (call: ScriptCall): boolean => (call.place?.kind ?? "here") === "here";

/** The names of the functions a text defines, from the scopes of its commands. */
function definedFunctions(invocations: readonly Invocation[]): Set<string> {
  const defined = new Set<string>();
  for (const { scope } of invocations) {
    for (let current: CommandScope | undefined = scope; current; current = parentOf(current)) {
      if (current.kind === "function") {
        defined.add(current.name);
      }
    }
  }
  return defined;
}

/**
 * Whether a command runs a function of the text in place of the program its name names (`npm()
 * { … }; npm run g`): the function may run the manager anywhere. `command npm` skips functions.
 */
function isShadowed(values: readonly string[], functions: ReadonlySet<string>): boolean {
  return functions.has(values[assignedNames(values).length] ?? "");
}

/** The script calls of a text (above). */
export function textScriptCalls(text: string, names: CallableScripts): TextScriptCall[] {
  const { invocations } = findInvocations(text);
  const changedBefore = stateChangedBefore(invocations);
  const functions = definedFunctions(invocations);
  return invocations.flatMap((invocation, index) => {
    const values = invocation.words.map((word) => word.value);
    const isChanged = changedBefore[index] === true || isShadowed(values, functions);
    return scriptCalls(values, anyNames(names)).map((call) => ({
      ...call,
      words: invocation.words,
      isMoved: isChanged || !isHere(call) || call.isWorkspace || !names.own.has(call.name),
      isAnyScript: isExpanded(call.name),
      assigned: assignedNames(values),
      isInFunction: definedAt(invocation) > 0,
    }));
  });
}
