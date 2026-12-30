import type { Finding, Locate } from "./argument-findings.js";
import { type CommandMigration, textFindings } from "./command-migration.js";
import { hostFindings } from "./host-scripts.js";
import { commandCharacters, commandSpan, type HostCommand } from "./host-words.js";
import { OpenWords } from "./open-words.js";
import { GENERATOR_COMMAND, mayNameGenerator } from "./package-names.js";
import { onlyLooksUp } from "./program-lookups.js";
import type { ProgramFolders } from "./shell-policy/search-path.js";
import { placedScript } from "./source/embedded-script.js";
import { lineLocator } from "./text-lines.js";
import { appliedFindings } from "./yaml-migration.js";

/**
 * The commands that a program starts itself (`execSync("npx openapi-typescript a.yaml")`): each is
 * read by the policy of shell commands and edited inside its strings. A command that the policy
 * says nothing about has no part here, so its strings keep the steps that any string gets. A
 * lookup of the generator (`which`, `Get-Command`) is renamed only with a run in the same file and
 * where the file tests its result alone: a result that is run may get old flags, and a run that no
 * reader sees keeps the old name. Else it stays with a step.
 */

/** A migration of the commands of a file, and which of them it decided, by their order. */
export interface StartedCommands extends CommandMigration {
  readonly decided: ReadonlySet<number>;
}

const isRename = ({ change }: Finding): boolean => change?.kind === "command-renamed";

/** The step of a lookup that keeps the old name. */
function keptLookup(command: HostCommand, locate: Locate): Finding {
  const offset = commandSpan(command).start;
  const step = { location: locate(offset), word: GENERATOR_COMMAND, isLookup: true } as const;
  return { offset, manualStep: { kind: "old-name-in-command", ...step } };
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
  const openWords = new OpenWords(text);
  const read = commands.map((command) => {
    const script = placedScript(text, openWords.counted(commandCharacters(command)), "whole");
    if (!mayNameGenerator(script.text)) {
      return { findings: [], isLookup: false };
    }
    const isLookup = command.isLookup === true || onlyLooksUp(script.text);
    return { findings: hostFindings(text, [{ script, programs }], locate), isLookup };
  });
  const isRunRenamed = read.some(({ findings, isLookup }) => !isLookup && findings.some(isRename));
  const decided = new Set<number>();
  const found = read.flatMap(({ findings, isLookup }, index) => {
    if (findings.length === 0) {
      return [];
    }
    decided.add(index);
    const command = commands[index] as HostCommand;
    const isKept = isLookup && !(isRunRenamed && command.isTested?.() === true);
    return [textFindings(isKept ? [keptLookup(command, locate)] : findings, text)];
  });
  return { ...appliedFindings(text, found), decided };
}
