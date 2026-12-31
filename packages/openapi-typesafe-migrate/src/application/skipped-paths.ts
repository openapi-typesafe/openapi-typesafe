import type { FileProblem, Logger } from "./ports.js";

/** The files that the migration left as they were, and why. */

/** Why a file was left as it was: it was not read, or a bug of the tool stopped its migration. */
export type SkipReason =
  | FileProblem
  | { readonly kind: "migration-bug"; readonly message: string }
  /** A file the project does not list that a reader needed, larger than the tool reads. */
  | { readonly kind: "unlisted-too-large"; readonly limitBytes: number };

/** A file that the migration left as it was, and why. */
export interface SkippedPath {
  readonly path: string;
  readonly reason: SkipReason;
}

/** Adds a skipped file to those found, and logs it. */
export function skip(skipped: SkippedPath[], found: SkippedPath, logger: Logger): void {
  skipped.push(found);
  logger.warn("file_skipped", { path: found.path, reason: found.reason });
}

/** The skipped paths, with the temporary files of other runs that the listing did not have. */
export function withUnfinished(
  skipped: readonly SkippedPath[],
  unfinished: readonly string[],
  logger: Logger,
): SkippedPath[] {
  const all = [...skipped];
  const known = new Set(skipped.map(({ path }) => path));
  for (const path of unfinished.filter((one) => !known.has(one))) {
    skip(all, { path, reason: { kind: "unfinished-write" } }, logger);
  }
  return all;
}
