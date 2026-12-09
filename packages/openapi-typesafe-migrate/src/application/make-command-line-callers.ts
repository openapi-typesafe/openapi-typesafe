import {
  type CommandLineNames,
  commandLineOverrides,
  NO_COMMAND_LINE_NAMES,
} from "../domain/make-command-line-overrides.js";
import type { ProjectCommandIndex } from "./project-command-index.js";
import { isMakefilePath } from "./project-file-names.js";

/**
 * The names that the `make` calls of the project's other files set on their command lines
 * (make-command-line-overrides.ts), from the commands of the project (project-command-index.ts).
 * They are read only when the project has a Makefile.
 */
export async function outsideCommandLineNames(
  hasMakefiles: boolean,
  commandIndex: (() => Promise<ProjectCommandIndex>) | undefined,
): Promise<CommandLineNames> {
  if (!hasMakefiles || commandIndex === undefined) {
    return NO_COMMAND_LINE_NAMES;
  }
  const { commands, calls, setsMakeFlags } = await commandIndex();
  return commandLineOverrides({ commands, calls, isMakefile: isMakefilePath, setsMakeFlags });
}
