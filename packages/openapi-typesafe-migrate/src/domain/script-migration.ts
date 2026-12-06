import type { CommandMigration, Locate } from "./command-migration.js";
import { scriptFindings } from "./shell-policy/script-findings.js";
import { applyTextEdits } from "./text-edits.js";
import { lineLocator } from "./text-lines.js";

/**
 * Shell scripts, husky hooks and the command strings of package.json, Deno and Nx configs,
 * through the parser, the InvocationFinder and the policy of ADR-048 (step 2).
 */

function migrateScriptText(
  text: string,
  locate: Locate,
  isWindowsShell: boolean,
): CommandMigration {
  const { edits, changes, manualSteps } = scriptFindings(text, locate, { isWindowsShell });
  return { text: applyTextEdits(text, edits), changes, manualSteps };
}

/**
 * Rename the generator command in one script, the renamed flags of that command only, and the
 * original packages that an install command or `npx -p` names. `location` names the script.
 */
export function migrateCommand(text: string, location: string): CommandMigration {
  // npm runs a script in cmd.exe on Windows, so a Windows path in it is one (program-paths.ts).
  return migrateScriptText(text, () => location, true);
}

/**
 * Every command of a shell script through the same reader as `migrateCommand`. A command
 * continued with `\` onto the next lines is one command. Each finding names its `file:line`.
 */
export function migrateCommandLines(text: string, file: string): CommandMigration {
  const lineOf = lineLocator(text);
  return migrateScriptText(text, (offset) => `${file}:${lineOf(offset)}`, false);
}
