import { type CommandMigration, type Locate, textFindings } from "./command-migration.js";
import { heldPathFindings } from "./shell-policy/held-path-uses.js";
import { scriptStepFindings } from "./shell-policy/script-findings.js";
import type { SourceSite } from "./shell-policy/sourced-scripts.js";
import { unrunValueFindings } from "./shell-policy/unrun-values.js";
import { applyTextEdits } from "./text-edits.js";
import { lineLocator } from "./text-lines.js";

/**
 * Shell scripts, husky hooks and the command strings of package.json, Deno and Nx configs,
 * through the parser, the InvocationFinder and the policy of ADR-048 (step 2). A rename in a
 * variable's value is kept only where a shell the tool reads expands it (unrun-values.ts).
 */

/** How a script is read: whether a Windows shell runs it, and the files it may source. */
interface ScriptRun {
  readonly isWindowsShell: boolean;
  readonly sourced?: SourceSite | undefined;
}

function migrateScriptText(text: string, locate: Locate, run: ScriptRun): CommandMigration {
  const sourced = run.sourced === undefined ? {} : { sourced: run.sourced };
  const context = { isWindowsShell: run.isWindowsShell, ...sourced };
  const found = unrunValueFindings(scriptStepFindings(text, locate, context), text, run.sourced);
  const { edits, changes, manualSteps } = textFindings(heldPathFindings(found, text), text);
  return { text: applyTextEdits(text, edits), changes, manualSteps };
}

/**
 * Rename the generator command in one script, the renamed flags of that command only, and the
 * original packages that an install command or `npx -p` names. `location` names the script.
 */
export function migrateCommand(text: string, location: string): CommandMigration {
  // npm runs a script in cmd.exe on Windows, so a Windows path in it is one (program-paths.ts).
  return migrateScriptText(text, () => location, { isWindowsShell: true });
}

/**
 * Every command of a shell script through the same reader as `migrateCommand`. A command
 * continued with `\` onto the next lines is one command. Each finding names its `file:line`.
 * `sourced` gives the project files that the script may source, read where it sources them.
 */
export function migrateCommandLines(
  text: string,
  file: string,
  sourced?: SourceSite,
): CommandMigration {
  const lineOf = lineLocator(text);
  const locate = (offset: number) => `${file}:${lineOf(offset)}`;
  return migrateScriptText(text, locate, { isWindowsShell: false, sourced });
}
