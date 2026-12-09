import { commandRoles } from "../command-roles.js";
import { type CommandScope, parentOf } from "../shell-invocations/command-scopes.js";
import type { Invocation } from "../shell-invocations/found-invocations.js";
import type { ShellCommand } from "../shell-word-parts.js";
import { ownShellOf } from "./source-paths.js";

/**
 * The commands that may change where a later package manager call of the same shell runs
 * (ADR-048, twenty-first review). A program the shell starts runs in a process of its own and
 * cannot change the shell's folder or environment; only the shell's own builtins that move the
 * folder or run other code in the shell can (`cd`, `pushd`, `popd`, `source`, `.`, `eval`,
 * `alias`), a program whose name is an expansion (it may be one of them), and any command that
 * names a package manager setting (`export npm_config_prefix=web`). So a call is proved to run
 * in its manifest's folder only when no command before it in its shell is one of those.
 */

/** The builtins that change the folder or run other code in the shell. */
const STATE_PROGRAMS: ReadonlySet<string> = new Set([
  ...["cd", "pushd", "popd", "source", ".", "eval", "alias"],
]);
/** A word that names a package manager's setting (`npm_config_prefix`, `NPM_CONFIG_DIR`). */
const MANAGER_SETTING_RE = /npm_config_/i;
/** A word the shell expands or substitutes. */
const EXPANDED_RE = /[$`]/;

/** Whether a command may change where later manager calls of its shell run (above). */
export function changesShellState(words: ShellCommand): boolean {
  if (words.some(({ value }) => MANAGER_SETTING_RE.test(value))) {
    return true;
  }
  const index = commandRoles(words).program;
  const program = index === undefined ? undefined : words[index];
  return (
    program !== undefined && (STATE_PROGRAMS.has(program.value) || EXPANDED_RE.test(program.raw))
  );
}

/** Whether a command runs inside a scope or one nested in it. */
function isWithin(invocation: Invocation, shell: CommandScope): boolean {
  for (let scope: CommandScope | undefined = invocation.scope; scope; ) {
    if (scope === shell) {
      return true;
    }
    scope = parentOf(scope);
  }
  return false;
}

/**
 * For each command of a text, in order: whether a command before it may have changed where it
 * runs. A change inside a shell of its own (`(cd web)`, `sh -c 'cd web'`) counts only for the
 * commands of that shell.
 */
export function stateChangedBefore(invocations: readonly Invocation[]): boolean[] {
  const shells: CommandScope[] = [];
  let isGlobal = false;
  return invocations.map((invocation) => {
    const isChanged = isGlobal || shells.some((shell) => isWithin(invocation, shell));
    const shell = ownShellOf(invocation.scope);
    if (changesShellState(invocation.words)) {
      isGlobal ||= shell === undefined;
      shells.push(...(shell === undefined ? [] : [shell]));
    }
    return isChanged;
  });
}
