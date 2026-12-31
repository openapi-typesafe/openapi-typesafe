import { lstat, realpath } from "node:fs/promises";
import { basename, dirname, isAbsolute, join, relative, sep } from "node:path";
import { isTemporaryName } from "./temporary-names.js";

const PARENT_DIRECTORY = "..";
/**
 * Errors of a listed path that leads to no file: a tracked file deleted from the working tree
 * (ENOENT), a path through a file (ENOTDIR), and a link that is dangling or loops (ELOOP).
 */
const UNRESOLVED_PATH_CODES: ReadonlySet<string> = new Set(["ENOENT", "ENOTDIR", "ELOOP"]);

/** What a path that git lists is on disk. */
export type ListedEntry = "file" | "directory" | "other" | "outside";

/**
 * Whether `path` stays under the folder it is relative to, by its text. Git checks a path when it
 * adds it to the index, but it prints an index that it did not write (one in a planted `.git`) as
 * it is, with `../` or a leading `/`. Links are checked by the real path.
 */
export function isRelativeDownward(path: string): boolean {
  return !isAbsolute(path) && !path.split("/").includes(PARENT_DIRECTORY);
}

/** Whether the real path `target` is in the real folder `folder`, not the folder itself. */
export function isInFolder(folder: string, target: string): boolean {
  const path = relative(folder, target);
  return (
    path !== "" &&
    path !== PARENT_DIRECTORY &&
    !path.startsWith(`${PARENT_DIRECTORY}${sep}`) &&
    !isAbsolute(path)
  );
}

/** The path of a file in the real root folder, with `/` separators. */
export const pathInRoot = (realRoot: string, target: string): string =>
  relative(realRoot, target).split(sep).join("/");

/** The real path of a project path, or undefined for one that resolves outside the root. */
export async function realPathInRoot(root: string, path: string): Promise<string | undefined> {
  if (!isRelativeDownward(path)) {
    return undefined;
  }
  const realPath = await realpath(join(root, path));
  return isInFolder(await realpath(root), realPath) ? realPath : undefined;
}

const ROOT_FOLDER = ".";

/** What stands in the way of a write: another file, or the folder that takes no new file. */
export type FailurePlace = { readonly blockedBy: string } | { readonly folder: string };

/**
 * What a failed write names, by its path in the root: where a rename fails, the file it should
 * replace; where the temporary file cannot be made, its folder, since the user has no such file.
 * Undefined for an error that names nothing (a disk that fills up) or a place outside the root.
 */
export async function placeOfFailure(
  root: string,
  error: unknown,
): Promise<FailurePlace | undefined> {
  const { path, dest } = error as NodeJS.ErrnoException & { readonly dest?: string };
  const named = dest ?? path;
  const realRoot = await realpath(root);
  if (named === undefined || !isInFolder(realRoot, named)) {
    return undefined;
  }
  return isTemporaryName(basename(named))
    ? { folder: pathInRoot(realRoot, dirname(named)) || ROOT_FOLDER }
    : { blockedBy: pathInRoot(realRoot, named) };
}

/**
 * Git also lists links and tracked files deleted from the working tree; only regular files that
 * exist are the project's files. A directory is a submodule or a nested repository. A path whose
 * real path is outside the root (by `..`, a linked parent folder, or a link itself) is "outside",
 * so the report names it. A link inside the root is "other": links are not followed, and what it
 * points at is listed on its own. A path that leads to no file, a broken link included, is "other".
 */
export async function entryAt(root: string, realRoot: string, path: string): Promise<ListedEntry> {
  if (!isRelativeDownward(path)) {
    return "outside";
  }
  try {
    const stats = await lstat(join(root, path));
    const isListable = stats.isFile() || stats.isDirectory();
    if (!isListable && !stats.isSymbolicLink()) {
      return "other";
    }
    // A link to the root itself (`self -> .`) is in the project, like a link to a folder in it.
    const realPath = await realpath(join(root, path));
    if (realPath !== realRoot && !isInFolder(realRoot, realPath)) {
      return "outside";
    }
    if (!isListable) {
      return "other";
    }
    return stats.isFile() ? "file" : "directory";
  } catch (error) {
    if (UNRESOLVED_PATH_CODES.has((error as NodeJS.ErrnoException).code ?? "")) {
      return "other";
    }
    throw error;
  }
}
