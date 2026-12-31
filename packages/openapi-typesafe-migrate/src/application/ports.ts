import type { DocumentRead } from "../domain/config-documents.js";
import type { HostCommand } from "../domain/host-words.js";
import type { FolderListing } from "../domain/make-wildcards.js";
import type { FileMigration } from "../domain/migration-findings.js";
import type { SourceString } from "../domain/source-migration.js";

/**
 * Why a file is not read or not written. "outside-root": it resolves to a place outside the
 * project folder. "not-utf-8": its bytes are not UTF-8, so its text cannot be changed without
 * changing other characters. "io-error": the file system refused, with the error code it gave, and
 * for a write what stands in the way when it is not the file itself: another file, or the folder
 * that takes no new file (`.` is the project folder). "unfinished-write": a temporary file of
 * another run of the tool, which may still use it.
 */
export type FileProblem =
  | { readonly kind: "outside-root" }
  | { readonly kind: "not-utf-8" }
  | {
      readonly kind: "io-error";
      readonly code: string;
      readonly blockedBy?: string;
      readonly folder?: string;
    }
  | { readonly kind: "unfinished-write" };

/** A path that a listing named but the migration does not read or write. */
export interface SkippedFile {
  readonly path: string;
  readonly reason: FileProblem;
}

/** The files of a project, and the listed paths that were left out. */
export interface ProjectFileList {
  readonly files: readonly string[];
  readonly skipped: readonly SkippedFile[];
}

/** The text of a file, or why it was not read. */
export type FileRead =
  | { readonly kind: "read"; readonly text: string }
  | { readonly kind: "skipped"; readonly reason: FileProblem };

/**
 * What is on disk at a path that the project's listing leaves out (an ignored `.env`): no file,
 * the text of a regular file in the project folder, a regular file larger than the tool reads
 * ("too-large", with that limit in bytes), or "unknown" for anything else: a pipe, a socket, a
 * device or a folder, a link out of the project, or text that is not UTF-8. A file too large is
 * read as an unknown one, and the report names it (unlisted-reads.ts).
 */
export type UnlistedRead =
  | { readonly kind: "missing" }
  | { readonly kind: "read"; readonly text: string }
  | { readonly kind: "too-large"; readonly limitBytes: number }
  | { readonly kind: "unknown" };

/**
 * Whether a file was written, or why not; with the temporary files found in its folder that
 * another run of the tool may still use.
 */
export type FileWrite =
  | { readonly kind: "written"; readonly unfinished?: readonly string[] }
  | { readonly kind: "failed"; readonly reason: FileProblem };

/** What the path given as the project folder is. */
export type ProjectRootState = "directory" | "missing" | "not-a-directory";

/**
 * How many files of the project have changes that git does not hold in a commit, untracked files
 * too; none outside a git repository.
 */
export type UncommittedFiles =
  | { readonly kind: "counted"; readonly count: number }
  | { readonly kind: "unavailable"; readonly reason: string };

/** A file in a folder above the project, by its path from the project root (`../package.json`). */
export interface OuterFile {
  readonly path: string;
  readonly text: string;
}

/** The project's files, by paths relative to the project root, with `/` separators. */
export interface ProjectFiles {
  /** Every file of the project, without installed packages, git metadata and build output. */
  listFiles(): Promise<ProjectFileList>;
  /** Skips a path that resolves outside the project folder, and text that is not UTF-8. */
  read(path: string): Promise<FileRead>;
  /**
   * A path outside the listing, as an include line names it. Never waits on a pipe or a device:
   * only a regular file is read.
   */
  readUnlisted(path: string): Promise<UnlistedRead>;
  /**
   * The entries of a project folder on disk (`""` is the project folder), listed or not; no
   * entries for a missing folder, `UNREADABLE_FOLDER` for one outside the project or not readable.
   */
  listFolder(path: string): Promise<FolderListing>;
  /**
   * The files of these names in the folders above the project, up to the root of its git
   * repository, the nearest folder first; none for a project in no repository. They are read
   * only: the migration changes nothing outside the project folder.
   */
  readAbove(names: readonly string[]): Promise<readonly OuterFile[]>;
  /**
   * Removes the temporary files that finished runs of the tool left among the files that
   * `listFiles` found, and gives the paths of those it may not remove.
   */
  removeLeftovers(): Promise<readonly string[]>;
  /** Fails for a path that resolves outside the project folder. */
  write(path: string, text: string): Promise<FileWrite>;
}

/**
 * Rewrites the legacy `transform` callbacks of `openapiTS()` calls in one source file where that
 * is mechanical, and reports the ones it leaves (ENGINEERING_PLAN 10.1). Needs a parser.
 */
export interface CallbackRewriter {
  rewrite(text: string, path: string): FileMigration;
}

/**
 * A source file that nests deeper than the parser can read (thousands of parentheses), which
 * the parser of a CallbackRewriter or a SourceStringScanner throws in place of its stack
 * overflow, so the file gets a manual step and the other files are still migrated.
 */
export class SourceTooDeepError extends Error {
  override readonly name = "SourceTooDeepError";
}

/**
 * Finds the string literals of a source file and tells which of them are module specifiers, so
 * the migration renames a package where code imports it and nowhere else. Needs a parser.
 */
export interface SourceStringScanner {
  scan(text: string, path: string): SourceString[];
  /** The commands that the file starts itself, in the order of the text. */
  commands(text: string, path: string): HostCommand[];
}

/**
 * Reads a JSON or JSONC document (comments, trailing commas) whose root is an object, as a tree
 * with the offsets of its nodes (domain/config-documents.ts).
 */
export interface JsonDocumentReader {
  read(text: string): DocumentRead;
}

/** Reads a YAML stream (one document or several, separated by `---`) as trees with offsets. */
export interface YamlDocumentReader {
  read(text: string): DocumentRead;
}

/** The readers of the config formats whose commands and package names the migration edits. */
export interface DocumentReaders {
  readonly json: JsonDocumentReader;
  readonly yaml: YamlDocumentReader;
}

/** Structured log events, written to the log file (one JSON object per line). */
export interface Logger {
  info(event: string, fields?: Readonly<Record<string, unknown>>): void;
  warn(event: string, fields?: Readonly<Record<string, unknown>>): void;
}
