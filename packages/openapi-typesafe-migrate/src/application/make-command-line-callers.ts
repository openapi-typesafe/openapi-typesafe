import {
  type CommandLineOverrides,
  commandLineOverrides,
  NO_COMMAND_LINE_OVERRIDES,
} from "../domain/make-command-line-overrides.js";
import type { ProjectCommand } from "../domain/project-commands.js";
import { runFolders } from "../domain/shell-policy/source-paths.js";
import type { ProjectCommandIndex } from "./project-command-index.js";
import { isMakefilePath, isShellScriptPath } from "./project-file-names.js";

/**
 * The names that the `make` calls of the project's other files set on their command lines
 * (make-command-line-overrides.ts), from the commands of the project (project-command-index.ts),
 * by the Makefile they read. They are read only when the project has a Makefile.
 */

/**
 * The folders a command may start in: a shell script's runs start in its own folder or the
 * project's, as its sources do (source-paths.ts `runFolders`); other files give the folder.
 */
function startsOf(command: ProjectCommand): readonly string[] | undefined {
  const { folder, path } = command;
  if (folder === undefined) {
    return undefined;
  }
  return isShellScriptPath(path) && folder === "" ? runFolders(path) : [folder];
}

/** The names that outside make calls set, for the project's Makefiles `makefiles`. */
export async function outsideCommandLineNames(
  makefiles: ReadonlySet<string>,
  commandIndex: (() => Promise<ProjectCommandIndex>) | undefined,
): Promise<CommandLineOverrides> {
  if (makefiles.size === 0 || commandIndex === undefined) {
    return NO_COMMAND_LINE_OVERRIDES;
  }
  const { commands, calls, setsMakeFlags } = await commandIndex();
  const isMakefile = isMakefilePath;
  return commandLineOverrides({ commands, calls, isMakefile, setsMakeFlags, makefiles, startsOf });
}
