import { commandLineOverrides } from "../domain/make-command-line-overrides.js";
import { isPending, type ReadContext, readRound } from "./makefile-read-context.js";
import {
  baseName,
  isCiConfigFile,
  isShellScriptPath,
  MANIFEST_FILE,
} from "./project-file-names.js";

/**
 * The names that the `make` calls of the project's other files set on their command lines
 * (make-command-line-overrides.ts): CI files, package.json scripts and shell scripts. They are
 * read only when the project has a Makefile, in one round.
 */
export async function outsideCommandLineNames(
  hasMakefiles: boolean,
  context: ReadContext,
): Promise<ReadonlySet<string>> {
  if (!hasMakefiles) {
    return new Set();
  }
  const callers = [...context.project].filter(
    (path) => isCiConfigFile(path) || isShellScriptPath(path) || baseName(path) === MANIFEST_FILE,
  );
  const pending = callers.filter((path) => isPending(path, context));
  if (pending.length > 0) {
    await readRound({ pending, unknown: [], folders: [] }, context);
  }
  return new Set(callers.flatMap((path) => commandLineOverrides(context.texts.get(path) ?? "")));
}
