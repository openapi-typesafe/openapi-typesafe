import type { DocumentRead } from "../domain/config-documents.js";
import type { FileMigration } from "../domain/migration-findings.js";
import type { SourceString } from "../domain/source-migration.js";

/**
 * Why a file is not read or not written. "outside-root": it resolves to a place outside the
 * project folder. "not-utf-8": its bytes are not UTF-8, so its text cannot be changed without
 * changing other characters. "io-error": the file system refused, with the error code it gave.
 */
export type FileProblem =
  | { readonly kind: "outside-root" }
  | { readonly kind: "not-utf-8" }
  | { readonly kind: "io-error"; readonly code: string };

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

/** Whether a file was written, or why not. */
export type FileWrite =
  | { readonly kind: "written" }
  | { readonly kind: "failed"; readonly reason: FileProblem };

/** What the path given as the project folder is. */
export type ProjectRootState = "directory" | "missing" | "not-a-directory";

/** The project's files, by paths relative to the project root, with `/` separators. */
export interface ProjectFiles {
  /** Every file of the project, without installed packages, git metadata and build output. */
  listFiles(): Promise<ProjectFileList>;
  /** Skips a path that resolves outside the project folder, and text that is not UTF-8. */
  read(path: string): Promise<FileRead>;
  /**
   * Whether no file is at a path, listed or not: true only when the file system says there is
   * none, as a missing `-include` file that make passes over without a word.
   */
  isMissing(path: string): Promise<boolean>;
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
 * Finds the string literals of a source file and tells which of them are module specifiers, so
 * the migration renames a package where code imports it and nowhere else. Needs a parser.
 */
export interface SourceStringScanner {
  scan(text: string, path: string): SourceString[];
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
