import { managerFolder } from "../github-env-scripts.js";
import { launchedWords } from "../launched-words.js";
import { type CallableScripts, type ScriptCall, scriptCalls } from "../package-script-calls.js";
import { findInvocations } from "../shell-invocations/invocation-finder.js";
import type { ShellWord } from "../shell-word-parts.js";
import { movesFolder } from "./source-paths.js";

/**
 * The script calls of a package.json script's text, each with where it runs (ADR-048, twentieth
 * review). A call runs the script of its own manifest only where nothing moves it: no folder
 * change before it in the text (`cd web &&`, `cd web;`, `(cd web && …)`, `pushd web`) and no
 * folder option of the manager (`pnpm -C web`, `--dir`, `npm --prefix web`, `--prefix=web`,
 * `yarn --cwd web`, `bun --cwd web`). A moved call may run a script of that name of any package,
 * so it is read as a call across the workspace, and it is never renamed with a script of its
 * own file. A call whose script name is an expansion (`npm run $S`) may run any script.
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
}

const ASSIGNMENT_RE = /^[A-Za-z_]\w*=/;
const ASSIGN = "=";
/** A word the shell expands or substitutes, whose value the tool does not read here. */
const EXPANDED_RE = /[$`]/;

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

/** Whether a manager call's options name another folder (`-C web`, `--prefix=web`). */
const namesFolder = (values: readonly string[]): boolean =>
  managerFolder(launchedWords(values), "") !== "";

/** The script calls of a text (above). */
export function textScriptCalls(text: string, names: CallableScripts): TextScriptCall[] {
  let isMovedBefore = false;
  return findInvocations(text).invocations.flatMap((invocation) => {
    const values = invocation.words.map((word) => word.value);
    const isMoved = isMovedBefore || namesFolder(values);
    isMovedBefore ||= movesFolder(invocation);
    return scriptCalls(values, anyNames(names)).map((call) => ({
      ...call,
      words: invocation.words,
      isMoved: isMoved || call.isWorkspace || !names.own.has(call.name),
      isAnyScript: isExpanded(call.name),
      assigned: assignedNames(values),
    }));
  });
}
