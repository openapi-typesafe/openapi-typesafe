import { pythonCommands } from "../domain/python-commands.js";
import { migrateStartedCommands } from "../domain/started-commands.js";
import { migrateTomlCommands } from "../domain/toml-command-migration.js";
import { type FileKind, whenNamed } from "./config-steps.js";
import { extensionOf } from "./project-file-names.js";

/** The files of other languages that start commands themselves (host-scripts.ts). */
export const HOST_FILE_KINDS: readonly FileKind[] = [
  {
    matches: (path) => extensionOf(path) === ".toml",
    migrate: whenNamed((text, path, { sourcedScripts }) =>
      migrateTomlCommands(text, path, sourcedScripts.programs),
    ),
  },
  {
    matches: (path) => extensionOf(path) === ".py",
    migrate: whenNamed((text, path, { sourcedScripts }) =>
      migrateStartedCommands(text, path, pythonCommands(text), sourcedScripts.programs),
    ),
  },
];
