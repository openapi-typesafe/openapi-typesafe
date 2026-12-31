import type { Dirent } from "node:fs";
import { readdir, readFile, realpath, stat } from "node:fs/promises";
import { join } from "node:path";
import type {
  FileProblem,
  FileRead,
  FileWrite,
  Logger,
  OuterFile,
  ProjectFileList,
  ProjectFiles,
  ProjectRootState,
  SkippedFile,
  UnlistedRead,
} from "../../application/ports.js";
import type { FolderListing } from "../../domain/make-wildcards.js";
import type { GitFileList } from "../git-file-list/git-file-list.js";
import type { FileReplacer } from "./file-replacement.js";
import { decodeUtf8, errorCode } from "./file-text.js";
import { readFilesAbove } from "./outer-files.js";
import {
  entryAt,
  type ListedEntry,
  pathInRoot,
  placeOfFailure,
  realPathInRoot,
} from "./paths-in-root.js";
import { isTemporaryName } from "./temporary-names.js";
import { listFolderEntries, readUnlistedFile } from "./unlisted-files.js";

/**
 * Installed packages, git metadata, build output and the output folders of frameworks and test
 * tools are not the project's own files: rewriting them only adds noise to the dry run and the
 * diff. They are skipped even when git tracks them.
 * `build` and `out` stay in, because some projects keep sources there. Links are not followed, so a
 * linked workspace package is migrated in its own project, not twice.
 */
const SKIPPED_DIRECTORIES: ReadonlySet<string> = new Set([
  "node_modules",
  ".git",
  "dist",
  ".next",
  ".nuxt",
  ".output",
  ".svelte-kit",
  ".turbo",
  "coverage",
]);

const CURRENT_DIRECTORY = ".";
const OUTSIDE_ROOT: FileProblem = { kind: "outside-root" };
const UNFINISHED_WRITE: FileProblem = { kind: "unfinished-write" };
/** The error codes that say no file is at a path: none there, or a file where a folder is. */
const MISSING_PATH_CODES: ReadonlySet<string> = new Set(["ENOENT", "ENOTDIR"]);

/** The problem of a failed file system call; an error without an error code is passed on. */
function ioProblem(error: unknown): Extract<FileProblem, { kind: "io-error" }> {
  return { kind: "io-error", code: errorCode(error) };
}

/** What the project files work with besides the file system they read. */
export interface NodeProjectFilesOptions {
  readonly git: GitFileList;
  readonly logger: Logger;
  readonly replacer: FileReplacer;
}

function isInSkippedDirectory(path: string): boolean {
  return path
    .split("/")
    .slice(0, -1)
    .some((directory) => SKIPPED_DIRECTORIES.has(directory));
}

async function listTree(root: string, relative: string): Promise<string[]> {
  const entries: Dirent[] = await readdir(join(root, relative), { withFileTypes: true });
  const nested = await Promise.all(
    entries.map((entry) => {
      const path = relative === "" ? entry.name : `${relative}/${entry.name}`;
      if (entry.isDirectory()) {
        return SKIPPED_DIRECTORIES.has(entry.name) ? [] : listTree(root, path);
      }
      return entry.isFile() ? [path] : [];
    }),
  );
  return nested.flat();
}

interface ListedPaths {
  readonly files: readonly string[];
  readonly directories: readonly string[];
  readonly skipped: readonly SkippedFile[];
}

/** The files, the nested repositories and the paths outside the root of a git listing. */
async function listedPaths(
  root: string,
  realRoot: string,
  paths: readonly string[],
): Promise<ListedPaths> {
  const candidates = paths.filter((path) => !isInSkippedDirectory(path));
  const entries = await Promise.all(candidates.map((path) => entryAt(root, realRoot, path)));
  const withEntry = (entry: ListedEntry) =>
    candidates.filter((_path, index) => entries[index] === entry);
  return {
    files: withEntry("file"),
    directories: withEntry("directory").filter((path) => !SKIPPED_DIRECTORIES.has(baseName(path))),
    skipped: withEntry("outside").map((path): SkippedFile => ({ path, reason: OUTSIDE_ROOT })),
  };
}

function baseName(path: string): string {
  return path.slice(path.lastIndexOf("/") + 1);
}

function joinRelative(directory: string, path: string): string {
  return directory === "" ? path : `${directory}/${path}`;
}

const NO_FILES: ProjectFileList = { files: [], skipped: [] };

function joinLists(lists: readonly ProjectFileList[]): ProjectFileList {
  return lists.reduce(
    (joined, list) => ({
      files: [...joined.files, ...list.files],
      skipped: [...joined.skipped, ...list.skipped],
    }),
    NO_FILES,
  );
}

class NodeProjectFiles implements ProjectFiles {
  readonly #root: string;
  readonly #options: NodeProjectFilesOptions;
  /** The temporary files of finished runs that the last listing found. */
  #leftovers: readonly string[] = [];

  constructor(root: string, options: NodeProjectFilesOptions) {
    this.#root = root;
    this.#options = options;
  }

  /** Git's view of the project when it is in a git repository, so ignored files stay out. */
  async listFiles(): Promise<ProjectFileList> {
    const { files, skipped } = await this.#listDirectory(await realpath(this.#root), "");
    const isTemporary = (path: string): boolean => isTemporaryName(baseName(path));
    const isLeftover = (path: string): boolean =>
      isTemporary(path) && this.#options.replacer.isFinished(baseName(path));
    this.#leftovers = files.filter(isLeftover);
    // The others may be in use.
    const unfinished = files.filter((path) => isTemporary(path) && !isLeftover(path));
    const left = unfinished.map((path): SkippedFile => ({ path, reason: UNFINISHED_WRITE }));
    for (const file of left) {
      this.#options.logger.warn("file_skipped", { ...file });
    }
    return {
      files: files.filter((path) => !isTemporary(path)),
      skipped: [...skipped, ...left],
    };
  }

  /**
   * One directory, by the git repository it is in. Git lists a submodule or a nested repository
   * as one entry, so each of those is listed the same way, by its own repository and ignore rules.
   */
  async #listDirectory(realRoot: string, directory: string): Promise<ProjectFileList> {
    const { git, logger } = this.#options;
    const listing = await git.list(join(this.#root, directory));
    const logged = { directory: directory === "" ? CURRENT_DIRECTORY : directory };
    if (listing.kind === "unavailable") {
      // Not a git repository, no git, or ignored by the repository around it: walk the tree; only
      // the skipped folders stay out.
      const files = await listTree(this.#root, directory);
      logger.info("files_listed", {
        ...logged,
        source: "tree",
        fileCount: files.length,
        reason: listing.reason,
      });
      return { files, skipped: [] };
    }
    const paths = listing.paths.map((path) => joinRelative(directory, path));
    const { files, directories, skipped } = await listedPaths(this.#root, realRoot, paths);
    logger.info("files_listed", { ...logged, source: "git", fileCount: files.length });
    for (const file of skipped) {
      logger.warn("file_skipped", { ...file });
    }
    const nested = await Promise.all(
      directories.map((path) => this.#listDirectory(realRoot, path)),
    );
    return joinLists([{ files, skipped }, ...nested]);
  }

  async read(path: string): Promise<FileRead> {
    try {
      const target = await realPathInRoot(this.#root, path);
      return target === undefined
        ? { kind: "skipped", reason: OUTSIDE_ROOT }
        : decodeUtf8(await readFile(target));
    } catch (error) {
      return { kind: "skipped", reason: ioProblem(error) };
    }
  }

  readUnlisted(path: string): Promise<UnlistedRead> {
    return readUnlistedFile(this.#root, path);
  }

  listFolder(path: string): Promise<FolderListing> {
    return listFolderEntries(this.#root, path);
  }

  async readAbove(names: readonly string[]): Promise<readonly OuterFile[]> {
    return readFilesAbove(this.#root, await this.#options.git.workTree(this.#root), names);
  }

  async removeLeftovers(): Promise<readonly string[]> {
    const kept: string[] = [];
    for (const path of this.#leftovers) {
      if (!(await this.#options.replacer.removeFinished(join(this.#root, path)))) {
        kept.push(path);
      }
    }
    return kept;
  }

  async write(path: string, text: string): Promise<FileWrite> {
    try {
      const target = await realPathInRoot(this.#root, path);
      if (target === undefined) {
        return { kind: "failed", reason: OUTSIDE_ROOT };
      }
      const realRoot = await realpath(this.#root);
      // A hard link to a file outside the root keeps its old text, and is reported in the log.
      const { linkCount, unsureFiles } = await this.#options.replacer.replace(target, text);
      if (linkCount > 1) {
        this.#options.logger.warn("hard_link_separated", { path, linkCount });
      }
      const unfinished = unsureFiles.map((file) => pathInRoot(realRoot, file));
      return unfinished.length === 0 ? { kind: "written" } : { kind: "written", unfinished };
    } catch (error) {
      const place = await placeOfFailure(this.#root, error);
      const problem = ioProblem(error);
      const isTheFile = place !== undefined && "blockedBy" in place && place.blockedBy === path;
      return { kind: "failed", reason: isTheFile ? problem : { ...problem, ...place } };
    }
  }
}

/** The files of the project in the directory `root`, by `/`-separated relative paths. */
export function createNodeProjectFiles(
  root: string,
  options: NodeProjectFilesOptions,
): ProjectFiles {
  return new NodeProjectFiles(root, options);
}

/**
 * Whether `root` is a folder the migration can list, by its real path (a link to a folder is
 * one). Asked before anything is listed, so `--root` naming a file or nothing fails with a clear
 * message instead of git's or the file system's.
 */
export async function inspectProjectRoot(root: string): Promise<ProjectRootState> {
  try {
    return (await stat(root)).isDirectory() ? "directory" : "not-a-directory";
  } catch (error) {
    if (MISSING_PATH_CODES.has((error as NodeJS.ErrnoException).code ?? "")) {
      return "missing";
    }
    throw error;
  }
}
