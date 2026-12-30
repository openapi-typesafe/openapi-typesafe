import type { StartFolders } from "../domain/command-folders.js";
import { folderOf } from "../domain/command-folders.js";
import {
  baseName,
  DENO_CONFIG_FILES,
  LINT_STAGED_JSON_FILE,
  LINT_STAGED_YAML_FILES,
  MANIFEST_FILE,
  TASKFILE_NAMES,
} from "./project-file-names.js";
import { isComposeFile } from "./yaml-file-kinds.js";

/**
 * Where the commands of a file start when it writes no folder for them: those of a config in the
 * folder its tool uses, those of a program in the root or in its package, as nothing says which.
 */

const MISE_FILE_RE = /(?:^|\/)\.?mise(?:\.[\w-]+)*\.toml$|(?:^|\/)\.?mise\/config[\w.-]*\.toml$/;
/** The folder of a tool's own config, whose commands run in the one above it. */
const CONFIG_FOLDER_RE = /(?:^|\/)(?:\.vscode|\.config|(?:\.config\/)?\.?mise)$/;
/** The configs whose tool runs their commands in the folder of the config. */
const OWN_FOLDER_FILES: ReadonlySet<string> = new Set([
  ...[MANIFEST_FILE, LINT_STAGED_JSON_FILE, "pyproject.toml", "Rakefile", "tasks.json"],
  ...[...LINT_STAGED_YAML_FILES, ...DENO_CONFIG_FILES],
]);
/** What moves a program to another folder, or gives a command one the reader may not see. */
export const MOVES_FOLDER_RE = /\b(?:chdir|cwd|current_dir)\b|\.Dir\b|\b(?:cd|dir|directory)\s*\(/;

/** Where the commands of a file start (above); `isScript` for a program or a shell script. */
export function startFolders(
  path: string,
  project: ReadonlySet<string>,
  isScript: boolean,
): StartFolders {
  const own = folderOf(path);
  if (OWN_FOLDER_FILES.has(baseName(path)) || MISE_FILE_RE.test(path)) {
    return { folder: own.replace(CONFIG_FOLDER_RE, "") };
  }
  if (TASKFILE_NAMES.has(baseName(path)) && own !== "") {
    // Another Taskfile may include it, and then its tasks run in the folder of that one.
    return { folder: own, packageFolder: "" };
  }
  if (isComposeFile(path)) {
    // A container starts in the folder of its image, which is often that of the project.
    return { folder: "", packageFolder: "" };
  }
  let packageFolder = isScript ? own : undefined;
  while (packageFolder && !project.has(`${packageFolder}/${MANIFEST_FILE}`)) {
    packageFolder = folderOf(packageFolder);
  }
  return packageFolder === undefined ? { folder: "" } : { folder: "", packageFolder };
}
