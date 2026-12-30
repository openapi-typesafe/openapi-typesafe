import { batchCommands } from "../domain/batch-commands.js";
import type { HostCommand } from "../domain/host-scripts.js";
import { nixCommands } from "../domain/nix-commands.js";
import { powerShellCommands } from "../domain/powershell-commands.js";
import { pythonCommands } from "../domain/python-commands.js";
import { migrateStartedCommands } from "../domain/started-commands.js";
import { migrateTomlCommands } from "../domain/toml-command-migration.js";
import { type FileKind, whenNamed } from "./config-steps.js";
import { extensionOf } from "./project-file-names.js";

/** The files with an extension, whose commands `commandsOf` reads. */
const startedCommandsKind = (
  extension: string,
  commandsOf: (text: string) => HostCommand[],
): FileKind => ({
  matches: (path) => extensionOf(path) === extension,
  migrate: whenNamed((text, path, { sourcedScripts }) =>
    migrateStartedCommands(text, path, commandsOf(text), sourcedScripts.programs),
  ),
});

/** The files of other languages that start commands themselves (host-scripts.ts). */
export const HOST_FILE_KINDS: readonly FileKind[] = [
  ...[".py"].map((extension) => startedCommandsKind(extension, pythonCommands)),
  ...[".bat", ".cmd"].map((extension) => startedCommandsKind(extension, batchCommands)),
  startedCommandsKind(".nix", nixCommands),
  ...[".ps1", ".psm1"].map((extension) => startedCommandsKind(extension, powerShellCommands)),
  {
    matches: (path) => extensionOf(path) === ".toml",
    migrate: whenNamed((text, path, { sourcedScripts }) =>
      migrateTomlCommands(text, path, sourcedScripts.programs),
    ),
  },
];
