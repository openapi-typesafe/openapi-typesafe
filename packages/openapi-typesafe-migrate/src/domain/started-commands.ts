import type { Finding } from "./argument-findings.js";
import { type CommandMigration, textFindings } from "./command-migration.js";
import { hostFindings } from "./host-scripts.js";
import { commandCharacters, type HostCommand } from "./host-words.js";
import { mayNameGenerator } from "./package-names.js";
import type { ProgramFolders } from "./shell-policy/search-path.js";
import { placedScript } from "./source/embedded-script.js";
import { lineLocator } from "./text-lines.js";
import { appliedFindings } from "./yaml-migration.js";

/**
 * The commands that a program starts itself (`execSync("npx openapi-typescript a.yaml")`): each is
 * read by the policy of shell commands and edited inside its strings. A command that the policy
 * says nothing about has no part here, so its strings keep the steps that any string gets. A
 * lookup of the generator is renamed with a run in the same file, never alone: the run that it
 * guards may be one that no reader sees, which keeps the old name.
 */

/** A migration of the commands of a file, and which of them it decided, by their order. */
export interface StartedCommands extends CommandMigration {
  readonly decided: ReadonlySet<number>;
}

const isRename = ({ change }: Finding): boolean => change?.kind === "command-renamed";

/** Migrate the commands that a file starts itself (above). */
export function migrateStartedCommands(
  text: string,
  path: string,
  commands: readonly HostCommand[],
  programs: ProgramFolders | undefined,
): StartedCommands {
  const lineOf = lineLocator(text);
  const locate = (offset: number): string => `${path}:${lineOf(offset)}`;
  const read = commands.map((command) => {
    const script = placedScript(text, commandCharacters(command), "whole");
    return mayNameGenerator(script.text) ? hostFindings(text, [{ script, programs }], locate) : [];
  });
  const isRunRenamed = read.some(
    (findings, index) => commands[index]?.isLookup !== true && findings.some(isRename),
  );
  const decided = new Set<number>();
  const found = read.flatMap((findings, index) => {
    if (findings.length === 0 || (commands[index]?.isLookup === true && !isRunRenamed)) {
      return [];
    }
    decided.add(index);
    return [textFindings(findings, text)];
  });
  return { ...appliedFindings(text, found), decided };
}
