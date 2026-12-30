import { type CommandMigration, textFindings } from "./command-migration.js";
import { commandScript, type HostCommand, hostFindings } from "./host-scripts.js";
import { mayNameGenerator } from "./package-names.js";
import type { ProgramFolders } from "./shell-policy/search-path.js";
import { lineLocator } from "./text-lines.js";
import { appliedFindings } from "./yaml-migration.js";

/**
 * The commands that a program starts itself (`execSync("npx openapi-typescript a.yaml")`): each is
 * read by the policy of shell commands and edited inside its strings. A command that the policy
 * says nothing about has no part here, so its strings keep the steps that any string gets.
 */

/** A migration of the commands of a file, and which of them it decided, by their order. */
export interface StartedCommands extends CommandMigration {
  readonly decided: ReadonlySet<number>;
}

/** Migrate the commands that a file starts itself (above). */
export function migrateStartedCommands(
  text: string,
  path: string,
  commands: readonly HostCommand[],
  programs: ProgramFolders | undefined,
): StartedCommands {
  const lineOf = lineLocator(text);
  const locate = (offset: number): string => `${path}:${lineOf(offset)}`;
  const decided = new Set<number>();
  const found = commands.flatMap((command, index) => {
    const script = commandScript(text, command);
    if (!mayNameGenerator(script.text)) {
      return [];
    }
    const findings = hostFindings(text, [{ script, programs }], locate);
    if (findings.length > 0) {
      decided.add(index);
    }
    return [textFindings(findings, text)];
  });
  return { ...appliedFindings(text, found), decided };
}
