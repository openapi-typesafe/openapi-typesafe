import type { Dirent } from "node:fs";
import { constants } from "node:fs";
import { open, readdir, realpath } from "node:fs/promises";
import type { UnlistedRead } from "../../application/ports.js";
import {
  type FolderEntries,
  type FolderListing,
  UNREADABLE_FOLDER,
} from "../../domain/make-wildcards.js";
import { decodeUtf8, errorCode } from "./file-text.js";
import { realPathInRoot } from "./paths-in-root.js";

/**
 * The files on disk that the project's listing leaves out, as make reads them through an
 * include line: an ignored `.env`, or a file a wildcard matches. Make opens such a file whatever
 * it is, and a pipe (a secrets manager mounts `.env` as one) makes it wait for a writer. The tool
 * reads only a regular file in the project folder, so it never waits: anything else is
 * "unknown", and the include line is then read as one the tool cannot know.
 */

/**
 * An ignored settings file or Makefile fragment holds a few lines. A larger file is not read:
 * it stays unknown, which keeps the flags it may affect, so no value is guessed, and the report
 * names it.
 */
const MAX_UNLISTED_FILE_BYTES = 1_048_576;
const TOO_LARGE: UnlistedRead = { kind: "too-large", limitBytes: MAX_UNLISTED_FILE_BYTES };
/** The error codes that say no file is at a path: none there, or a file where a folder is. */
const MISSING_PATH_CODES: ReadonlySet<string> = new Set(["ENOENT", "ENOTDIR"]);
/**
 * Opening a pipe without a writer waits for one, unless the open does not block; Windows has no
 * such flag and no pipes in the file system.
 */
const NON_BLOCKING = constants.O_NONBLOCK ?? 0;
const MISSING: UnlistedRead = { kind: "missing" };
const UNKNOWN: UnlistedRead = { kind: "unknown" };
const NO_ENTRIES: FolderEntries = { files: [], folders: [], others: [] };

/**
 * The text of a regular file of a bounded size. What is checked is the open file itself, so a
 * path that changes between a check and the read cannot slip a pipe in.
 */
async function regularFileText(target: string): Promise<UnlistedRead> {
  const handle = await open(target, constants.O_RDONLY | NON_BLOCKING);
  try {
    const stats = await handle.stat();
    if (!stats.isFile()) {
      return UNKNOWN;
    }
    if (stats.size > MAX_UNLISTED_FILE_BYTES) {
      return TOO_LARGE;
    }
    const read = decodeUtf8(await handle.readFile());
    return read.kind === "read" ? read : UNKNOWN;
  } finally {
    await handle.close();
  }
}

/** What is at a project path that the listing leaves out (see `UnlistedRead`). */
export async function readUnlistedFile(root: string, path: string): Promise<UnlistedRead> {
  try {
    const target = await realPathInRoot(root, path);
    return target === undefined ? UNKNOWN : await regularFileText(target);
  } catch (error) {
    // A dangling link is a missing file to make too; any other refusal leaves the file unknown.
    return MISSING_PATH_CODES.has(errorCode(error)) ? MISSING : UNKNOWN;
  }
}

/** The names of the entries of a folder by kind; links are not followed. */
function entriesByKind(entries: readonly Dirent[]): FolderEntries {
  const names = (isKind: (entry: Dirent) => boolean) =>
    entries.filter(isKind).map((entry) => entry.name);
  return {
    files: names((entry) => entry.isFile()),
    folders: names((entry) => entry.isDirectory()),
    others: names((entry) => !entry.isFile() && !entry.isDirectory()),
  };
}

/** The entries of a project folder on disk, listed or not (see `ProjectFiles.listFolder`). */
export async function listFolderEntries(root: string, path: string): Promise<FolderListing> {
  try {
    const target = path === "" ? await realpath(root) : await realPathInRoot(root, path);
    return target === undefined
      ? UNREADABLE_FOLDER
      : entriesByKind(await readdir(target, { withFileTypes: true }));
  } catch (error) {
    return MISSING_PATH_CODES.has(errorCode(error)) ? NO_ENTRIES : UNREADABLE_FOLDER;
  }
}
