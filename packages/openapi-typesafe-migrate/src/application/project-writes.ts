import { appendAll } from "../domain/list-append.js";
import type { Logger, ProjectFiles, SkippedFile } from "./ports.js";

/**
 * What happened to the changed files. A write that fails stops the writing: the files written
 * before it are named, and so are the ones that were not written. A bug of the tool in any file
 * holds every write (`held`, below).
 */
export type WriteOutcome =
  | { readonly kind: "dry-run" }
  | { readonly kind: "held"; readonly notWritten: readonly string[] }
  | { readonly kind: "written"; readonly paths: readonly string[] }
  | {
      readonly kind: "failed";
      readonly written: readonly string[];
      readonly failed: SkippedFile;
      readonly notWritten: readonly string[];
    };

/** What the writing did, and the temporary files it found that another run may still use. */
export interface WrittenFiles {
  readonly outcome: WriteOutcome;
  readonly unfinished: readonly string[];
}

/** A changed file's path and the text to write. */
export interface ChangedFile {
  readonly path: string;
  readonly text: string;
}

/** What writing the changed files needs. */
export interface WriteRequest {
  readonly changed: readonly ChangedFile[];
  /** Whether a bug of the tool left a file of the project as it was (migrate-project.ts). */
  readonly hasBug: boolean;
  readonly files: ProjectFiles;
  /** Called once before the first file is written, and not when none is. */
  readonly beforeWrite?: (() => Promise<void>) | undefined;
  readonly logger: Logger;
}

/**
 * Writes the changed files in path order and stops at the first one that fails. Nothing is
 * written when a bug of the tool skipped a file. A file the tool did not finish has renames it
 * did not make, and each rename has other ends in other files: the dependency in a manifest and
 * the imports and commands that use it, a script and the callers that pass it flags, a Makefile
 * and the files make reads with it. Which ends the skipped file holds is what the bug hid, so
 * the whole rename is kept rather than written half. The report still shows every change.
 */
export async function writeFiles(request: WriteRequest): Promise<WrittenFiles> {
  const unfinished: string[] = [];
  return { outcome: await outcomeOf(request, unfinished), unfinished };
}

/** Writes the files (above), and adds the temporary files that another run may still use. */
async function outcomeOf(request: WriteRequest, unfinished: string[]): Promise<WriteOutcome> {
  const { changed, files, logger } = request;
  if (request.hasBug) {
    const notWritten = changed.map((file) => file.path);
    logger.warn("writes_held", { notWritten });
    return { kind: "held", notWritten };
  }
  // Also where no file is written: the run that was killed may have written the last one.
  appendAll(unfinished, await files.removeLeftovers());
  if (changed.length > 0) {
    await request.beforeWrite?.();
  }
  const written: string[] = [];
  for (const [index, { path, text }] of changed.entries()) {
    const result = await files.write(path, text);
    if (result.kind === "failed") {
      logger.warn("file_write_failed", { path, reason: result.reason, written });
      const notWritten = changed.slice(index + 1).map((file) => file.path);
      return { kind: "failed", written, failed: { path, reason: result.reason }, notWritten };
    }
    written.push(path);
    appendAll(unfinished, result.unfinished ?? []);
  }
  return { kind: "written", paths: written };
}
