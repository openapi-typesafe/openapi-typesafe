import { oldPackageMention } from "../domain/ignored-makefiles.js";
import type { IgnoredSource } from "../domain/ignored-sources.js";
import type { MakefileSource } from "../domain/make-includes.js";
import type { FolderListing } from "../domain/make-wildcards.js";
import { forEachBounded } from "./bounded-tasks.js";
import type { FileRead, ProjectFiles, UnlistedRead } from "./ports.js";

/**
 * What reading the files that a project's files name has found so far, and one round of reads:
 * the files Makefiles include and the files scripts source are read through one context, so
 * each file is read once per project.
 */

/**
 * How many files or folders one round of reading opens at a time: the reads of a round wait on
 * the disk together, and a Makefile with thousands of includes does not run out of open files.
 */
const READS_AT_ONCE = 16;

/** What one round of reading wants: listed files, paths outside the listing, and folders. */
export interface RoundWants {
  readonly pending: readonly string[];
  readonly unknown: readonly string[];
  readonly folders: readonly string[];
}

/** What reading the project's Makefiles needs: its files, and what is read so far. */
export interface ReadContext {
  readonly project: ReadonlySet<string>;
  readonly files: ProjectFiles;
  readonly texts: Map<string, string>;
  /** The paths read so far, whether the read gave a text or not. */
  readonly tried: Set<string>;
  /** The paths outside the listing looked for on disk so far, and those where no file is. */
  readonly lookedFor: Set<string>;
  readonly missing: Set<string>;
  /** The files outside the listing that name an old package, which are not read. */
  readonly ignored: Map<string, IgnoredSource>;
  /** The folders on disk listed so far for a wildcard. */
  readonly folders: Map<string, FolderListing>;
  /** Each Makefile joined with its includes once every file it names is read. */
  readonly joined: Map<string, MakefileSource>;
}

/** A context that has read nothing yet, for the files of `paths`. */
export const projectReadContext = (paths: readonly string[], files: ProjectFiles): ReadContext => ({
  ...{ project: new Set(paths), files, texts: new Map(), tried: new Set() },
  ...{ lookedFor: new Set(), missing: new Set(), ignored: new Map() },
  ...{ folders: new Map(), joined: new Map() },
});

/** Put the read of a project file in the context. */
export function keepText(path: string, read: FileRead, context: ReadContext): void {
  context.tried.add(path);
  if (read.kind === "read") {
    context.texts.set(path, read.text);
  }
}

/** Whether a path names a project file that is not read yet. */
export const isPending = (path: string, context: ReadContext): boolean =>
  context.project.has(path) && !context.tried.has(path);

/** Whether a path names no listed file and is not looked for on disk yet. */
export const isUnknown = (path: string, context: ReadContext): boolean =>
  !context.project.has(path) && !context.lookedFor.has(path);

/**
 * Put what is on disk at a path outside the listing in the context: an ignored file (`.env`) may
 * be there, and make reads it, so the text of a regular file is read for the values it sets (it
 * is not migrated, as the project does not list it), unless it names an old package; where no
 * file is, an include of it reads nothing. Anything else stays unknown: a pipe, a link out of
 * the project.
 */
function keepUnlisted(path: string, read: UnlistedRead, context: ReadContext): void {
  context.lookedFor.add(path);
  if (read.kind === "missing") {
    context.missing.add(path);
  } else if (read.kind === "read") {
    const mention = oldPackageMention(path, read.text);
    if (mention === undefined) {
      context.texts.set(path, read.text);
    } else {
      context.ignored.set(path, mention);
    }
  }
}

/**
 * A round of reading that found nothing new: the next round would want the same paths again,
 * forever. Each round must add a path or a folder to the context, so a plan takes at most one
 * round per distinct path and folder, and one more; only a bug of the tool breaks that.
 */
export class MakefileReadStalledError extends Error {
  override readonly name = "MakefileReadStalledError";
}

/** How many paths and folders the context holds a read of. */
const readCount = ({ tried, lookedFor, folders }: ReadContext): number =>
  tried.size + lookedFor.size + folders.size;

/**
 * Read the files and list the folders that one round wants, many at a time, and put each in the
 * context in the order wanted, so the context is the same however the reads end. Throws
 * MakefileReadStalledError when the round adds no read to the context.
 */
export async function readRound(wanted: RoundWants, context: ReadContext): Promise<void> {
  const before = readCount(context);
  await readAll(wanted, context);
  if (readCount(context) === before) {
    const paths = [...wanted.pending, ...wanted.unknown, ...wanted.folders].join(", ");
    throw new MakefileReadStalledError(`a read round found nothing new in ${paths}`);
  }
}

/** Read and list what a round wants, in order. */
async function readAll(wanted: RoundWants, context: ReadContext): Promise<void> {
  const { files, folders } = context;
  await forEachBounded(
    wanted.pending,
    READS_AT_ONCE,
    (one) => files.read(one),
    (one, read) => keepText(one, read, context),
  );
  await forEachBounded(
    wanted.unknown,
    READS_AT_ONCE,
    (one) => files.readUnlisted(one),
    (one, read) => keepUnlisted(one, read, context),
  );
  await forEachBounded(
    wanted.folders,
    READS_AT_ONCE,
    (one) => files.listFolder(one),
    (one, listing) => {
      folders.set(one, listing);
    },
  );
}
