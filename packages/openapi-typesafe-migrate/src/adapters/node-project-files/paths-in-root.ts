import { lstat, realpath } from "node:fs/promises";
import { isAbsolute, join, relative, sep } from "node:path";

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

/** The real path of a project path, or undefined for one that resolves outside the root. */
export async function realPathInRoot(root: string, path: string): Promise<string | undefined> {
  if (!isRelativeDownward(path)) {
    return undefined;
  }
  const realPath = await realpath(join(root, path));
  return isInFolder(await realpath(root), realPath) ? realPath : undefined;
}

/**
 * The file that a failed call names, by its path in the root: where a rename fails, the file it
 * should replace. Undefined for an error that names none (a full disk) or one outside the root.
 */
export async function pathOfFailure(root: string, error: unknown): Promise<string | undefined> {
  const { path, dest } = error as NodeJS.ErrnoException & { readonly dest?: string };
  const named = dest ?? path;
  const realRoot = await realpath(root);
  return named !== undefined && isInFolder(realRoot, named)
    ? relative(realRoot, named).split(sep).join("/")
    : undefined;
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
