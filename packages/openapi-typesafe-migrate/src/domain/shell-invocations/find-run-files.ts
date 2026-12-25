import type { ShellCommand } from "../shell-word-parts.js";
import { actionNames, type FileNames } from "./find-predicates.js";

/**
 * The files that `find … -exec bash {} \;` runs (rounds 24 and 25): those under its start
 * folders whose name its expression lets reach the action (find-predicates.ts), as globs of any
 * depth (`ci/**\/cmds.txt`), which the readers of run files match against the project's files
 * (shell-run-files.ts). Where the names are not known, every file under the start folders may
 * run (`ci/**\/*`); where the shell expands a start folder, any file may.
 */

/** Text the shell expands in a start folder: the folder is then not known. */
const EXPANDING_RE = /[$`*?[{~]/;
/** The words that end the start folders: a test or option, `!` or a group. */
const EXPRESSION_START_RE = /^[-!(]/;
const DEFAULT_FOLDER = ".";
const ANY_DEPTH = "**";
const ANY_NAME = "*";
const PATH_SEPARATOR = "/";
const CURRENT_PREFIX = "./";
/**
 * The mark before a glob of files a find may run: names it cannot read (`-not -name x`), so the
 * files under its folders get the step a part run gets, not the rename of a run file.
 */
export const MAYBE_RUN_MARK = "{maybe-run}";

/** A folder as a path from the start folder: `./ci/` and `ci` are `ci`, `.` is empty. */
function plainFolder(folder: string): string {
  let path = folder.startsWith(CURRENT_PREFIX) ? folder.slice(CURRENT_PREFIX.length) : folder;
  while (path.endsWith(PATH_SEPARATOR)) {
    path = path.slice(0, -1);
  }
  return path === DEFAULT_FOLDER ? "" : path;
}

/** A find's start folders and its expression, from its words after `find`. */
function findParts(after: ShellCommand) {
  const start = after.findIndex((word) => EXPRESSION_START_RE.test(word.value));
  const folders = after.slice(0, start < 0 ? after.length : start);
  return { folders, expression: start < 0 ? [] : after.slice(start) };
}

/** Whether the shell expands a start folder, so the folders are not known. */
const isExpanding = (folders: ShellCommand): boolean =>
  folders.some((folder) => EXPANDING_RE.test(folder.raw));

/**
 * The globs of the files each action of a find runs (`-exec`, any of `actions`), in their order,
 * from all its words after `find`: each action gets the names its own conjunction lets through
 * (find-predicates.ts), so `-name a -exec sh {} \; -o -name b -exec bash {} \;` runs `a` with
 * `sh` and `b` with `bash`.
 */
export function findActionGlobs(
  after: ShellCommand,
  actions: ReadonlySet<string>,
): (string[] | undefined)[] {
  const { folders, expression } = findParts(after);
  const names = actionNames(expression, actions);
  return names.map((known) => (isExpanding(folders) ? undefined : globsUnder(folders, known)));
}

/** The globs of the files named `known` under the start folders (above). */
function globsUnder(folders: ShellCommand, known: FileNames): string[] | undefined {
  const [names, mark] = known === undefined ? [[ANY_NAME], MAYBE_RUN_MARK] : [known, ""];
  const roots = folders.length === 0 ? [DEFAULT_FOLDER] : folders.map((folder) => folder.value);
  // Any file under the project's root is any file: the key of every file says so.
  if (known === undefined && roots.some((root) => plainFolder(root) === "")) {
    return undefined;
  }
  return roots.flatMap((root) => {
    const folder = plainFolder(root);
    const prefix = folder === "" ? "" : `${folder}${PATH_SEPARATOR}`;
    return names.map((name) => `${mark}${prefix}${ANY_DEPTH}${PATH_SEPARATOR}${name}`);
  });
}
