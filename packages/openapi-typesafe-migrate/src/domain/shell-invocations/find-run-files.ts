import type { ShellCommand } from "../shell-word-parts.js";

/**
 * The files that `find … -exec bash {} \;` runs (round 24): those under its start folders whose
 * name matches its `-name` pattern, as a glob of any depth (`ci/**\/cmds.txt`), which the readers
 * of run files match against the project's files (shell-run-files.ts). A find whose folders or
 * pattern the shell expands, or with no `-name`, may run any file under its folders, or any.
 */

const NAME_OPTIONS: ReadonlySet<string> = new Set(["-name"]);
/** Text the shell expands in a start folder: the folder is then not known. */
const EXPANDING_RE = /[$`*?[{~]/;
/** Glob characters a `-name` pattern keeps, which find matches: any other expansion is unknown. */
const SHELL_EXPANDING_RE = /[$`{~]/;
const OUTER_QUOTES_RE = /^'|'$/g;
const OPTION_PREFIX = "-";
const DEFAULT_FOLDER = ".";
const ANY_DEPTH = "**";
const PATH_SEPARATOR = "/";
const CURRENT_PREFIX = "./";

/** A folder as a path from the start folder: `./ci/` and `ci` are `ci`, `.` is empty. */
function plainFolder(folder: string): string {
  let path = folder.startsWith(CURRENT_PREFIX) ? folder.slice(CURRENT_PREFIX.length) : folder;
  while (path.endsWith(PATH_SEPARATOR)) {
    path = path.slice(0, -1);
  }
  return path === DEFAULT_FOLDER ? "" : path;
}

/**
 * The globs of the files a find runs, from its words after `find` up to its first run option;
 * undefined where they are not known.
 */
export function findRunGlobs(after: ShellCommand): string[] | undefined {
  const start = after.findIndex((word) => word.value.startsWith(OPTION_PREFIX));
  const folders = after.slice(0, start < 0 ? after.length : start);
  const nameAt = after.findIndex((word) => NAME_OPTIONS.has(word.value));
  const name = nameAt < 0 ? undefined : after[nameAt + 1];
  const isKnown =
    name !== undefined &&
    !SHELL_EXPANDING_RE.test(name.raw.replace(OUTER_QUOTES_RE, "")) &&
    folders.every((folder) => !EXPANDING_RE.test(folder.raw));
  if (!isKnown) {
    return undefined;
  }
  const roots = folders.length === 0 ? [DEFAULT_FOLDER] : folders.map((folder) => folder.value);
  return roots.map((root) => {
    const folder = plainFolder(root);
    const prefix = folder === "" ? "" : `${folder}${PATH_SEPARATOR}`;
    return `${prefix}${ANY_DEPTH}${PATH_SEPARATOR}${name.value}`;
  });
}
