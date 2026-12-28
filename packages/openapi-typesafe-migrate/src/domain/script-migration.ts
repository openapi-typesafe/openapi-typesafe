import type { Finding } from "./argument-findings.js";
import { type CommandMigration, type Locate, textFindings } from "./command-migration.js";
import { dotenvDataFindings, dotenvFindings } from "./dotenv-migration.js";
import { heldPathFindings } from "./shell-policy/held-path-uses.js";
import { heldProgramBlocks } from "./shell-policy/held-program-blocks.js";
import { scriptStepFindings } from "./shell-policy/script-findings.js";
import type { ScriptCallerGraph } from "./shell-policy/shell-effects.js";
import type { SourceSite } from "./shell-policy/sourced-scripts.js";
import { unrunValueFindings } from "./shell-policy/unrun-values.js";
import { applyTextEdits } from "./text-edits.js";
import { lineLocator } from "./text-lines.js";

/**
 * Shell scripts, husky hooks and the command strings of package.json, Deno and Nx configs,
 * through the parser, the InvocationFinder and the policy of ADR-048 (step 2). A rename in a
 * variable's value is kept only where a shell the tool reads expands it (unrun-values.ts).
 */

/**
 * How a script is read: whether a Windows shell runs it, the files it may source, and whether
 * it is a dotenv file that a shell sources (dotenv-migration.ts).
 */
interface ScriptRun {
  readonly isWindowsShell: boolean;
  /** Whether the shell expands brace lists: not a POSIX `sh` that the shebang names. */
  readonly isBraceShell?: boolean;
  readonly sourced?: SourceSite | undefined;
  readonly isDotenv?: boolean;
  /** The call graph a package.json script is read in, with its callers (manifest-calls.ts). */
  readonly callerGraph?: ScriptCallerGraph | undefined;
}

/**
 * A shebang that names a shell without brace expansion (`#!/bin/dash`, `#!/usr/bin/env ash`):
 * `-{x,it}` is one word there. `#!/bin/sh` is not one: it is bash on macOS and on some Linux
 * systems, and bash expands braces in POSIX mode too. Any other script is read as bash.
 */
const POSIX_SHEBANG_RE =
  /^#![ \t]*(?:\/usr\/bin\/env[ \t]+)?(?:\/usr)?(?:\/bin\/)?(?:dash|ash|posh)(?=[ \t\r\n]|$)/;

/** The findings of a script's text, before its edits are made. */
function scriptTextFindings(text: string, locate: Locate, run: ScriptRun): readonly Finding[] {
  const sourced = run.sourced === undefined ? {} : { sourced: run.sourced };
  const isBraceShell = run.isBraceShell !== false;
  const { isWindowsShell, callerGraph } = run;
  const context = { isWindowsShell, isBraceShell, callerGraph, ...sourced };
  const own = scriptStepFindings(text, locate, context);
  const found = heldProgramBlocks(unrunValueFindings(own, text, run.sourced), text, locate);
  const held = heldPathFindings(found, text);
  const isUsed = (name: string) => run.sourced?.isUsedBySourcers?.(name) === true;
  return run.isDotenv === true ? dotenvFindings(held, text, locate, isUsed) : held;
}

/** A text with the edits of its findings made, and their changes and steps. */
export function migrationOf(text: string, findings: readonly Finding[]): CommandMigration {
  const { edits, changes, manualSteps } = textFindings(findings, text);
  return { text: applyTextEdits(text, edits), changes, manualSteps };
}

const migrateScriptText = (text: string, locate: Locate, run: ScriptRun): CommandMigration =>
  migrationOf(text, scriptTextFindings(text, locate, run));

/**
 * Rename the generator command in one script, the renamed flags of that command only, and the
 * original packages that an install command or `npx -p` names. `location` names the script.
 */
export const migrateCommand = (text: string, location: string): CommandMigration =>
  migrationOf(text, commandTextFindings(text, location));

/** The findings of one script, its callers read from the project's call graph if given. */
export function commandTextFindings(
  text: string,
  location: string,
  callerGraph?: ScriptCallerGraph,
): readonly Finding[] {
  // npm runs a script in cmd.exe on Windows, so a Windows path in it is one (program-paths.ts).
  return scriptTextFindings(text, () => location, { isWindowsShell: true, callerGraph });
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
  const isBraceShell = !POSIX_SHEBANG_RE.test(text);
  return migrateScriptText(text, locate, { isWindowsShell: false, sourced, isBraceShell });
}

/** The locator of `file:line` for the offsets of a text. */
function fileLocator(text: string, file: string): Locate {
  const lineOf = lineLocator(text);
  return (offset) => `${file}:${lineOf(offset)}`;
}

/**
 * A dotenv file that a shell sources: read as that shell reads it, where dotenv reads each
 * entry alike; any other entry keeps its text and gets the data steps (dotenv-migration.ts).
 */
export function migrateSourcedDotenv(
  text: string,
  file: string,
  sourced?: SourceSite,
): CommandMigration {
  const run = { isWindowsShell: false, sourced, isDotenv: true };
  return migrateScriptText(text, fileLocator(text, file), run);
}

/** A dotenv file that no shell the tool reads sources: data, so steps and no edits. */
export function migrateDotenvData(text: string, file: string): CommandMigration {
  const { changes, manualSteps } = textFindings(
    dotenvDataFindings(text, fileLocator(text, file)),
    text,
  );
  return { text, changes, manualSteps };
}
