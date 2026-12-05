import type { CommandMigration } from "./command-migration.js";
import { ignoredSourceStep } from "./ignored-sources.js";
import { type CalledMakefiles, NO_CALLED_MAKEFILES } from "./make-calls.js";
import { withIncludedFiles } from "./make-includes.js";
import {
  type FilePlace,
  type JoinedMakefile,
  joinedMakefile,
  splitPlaceFindings,
} from "./makefile-reading.js";
import type { FileFindings } from "./makefile-reads.js";
import { agreedMigration, type MakefileRead } from "./makefile-reads.js";
import { lineLocator } from "./text-lines.js";

/**
 * The migration of the Makefiles of a project (makefile-reading.ts reads one). A file that
 * Makefiles include is read in each Makefile that make runs and that includes it
 * (makefile-reads.ts); each such Makefile is read once for all the files it includes, so a
 * Makefile with hundreds of includes is not read again for each of them.
 */

/** Migrates the Makefiles of one project. */
export interface MakefileMigrator {
  migrate(text: string, file: string): CommandMigration;
}

/** Where the reads of one migrated file come from. */
interface ReadsContext {
  readonly called: CalledMakefiles;
  /** The Makefile at a project path read with its includes, or undefined for none. */
  readonly joinedOf: (path: string) => JoinedMakefile | undefined;
  readonly lineOf: (offset: number) => number;
  readonly place: PlaceFindings;
}

/** How a joined Makefile finds what is in one read of the migrated file. */
export type PlaceFindings = (joined: JoinedMakefile, place: FilePlace) => FileFindings;

/** The reads of the file at `file` in the Makefile `reader` that includes it. */
function readsBy(reader: string, file: string, context: ReadsContext): MakefileRead[] {
  const joined = context.joinedOf(reader);
  if (joined === undefined) {
    return [];
  }
  return joined.source.readsOf(file).map((read) => ({
    reader,
    ...context.place(joined, { read, file, lineOf: context.lineOf }),
  }));
}

/**
 * What each Makefile that make runs finds in the file at `file`: each read of it in the
 * Makefiles that include it, and the file read alone when make runs it or nothing includes it.
 */
function readsOfFile(text: string, file: string, context: ReadsContext): MakefileRead[] {
  const readers = context.called.readersOf(file);
  const reads = readers
    .filter((reader) => reader !== file)
    .flatMap((reader) => readsBy(reader, file, context));
  if (reads.length > 0 && !readers.includes(file)) {
    return reads;
  }
  const isPlanned = context.called.includedText(file) === text;
  const joined =
    (isPlanned ? context.joinedOf(file) : undefined) ??
    joinedMakefile(withIncludedFiles(text, file, context.called), file, context.called);
  const place = { read: joined.source.own, file, lineOf: context.lineOf };
  return [{ reader: file, ...context.place(joined, place) }, ...reads];
}

/** The Makefile at a project path joined with its includes, as planned or joined now. */
function plannedSource(path: string, called: CalledMakefiles) {
  const text = called.includedText(path);
  return text === undefined
    ? undefined
    : (called.joinedSource(path) ?? withIncludedFiles(text, path, called));
}

/**
 * The steps for the ignored files that name an old package, on each Makefile that make runs
 * and that includes them, not on the files it includes.
 */
function ignoredSteps(file: string, called: CalledMakefiles) {
  const isRun = called.readersOf(file).includes(file);
  return isRun ? called.ignoredSources(file).map(ignoredSourceStep) : [];
}

/** The Makefile migration of a project whose Makefiles `called` gives. */
export function makefileMigrator(
  called: CalledMakefiles,
  place: PlaceFindings = splitPlaceFindings,
): MakefileMigrator {
  const joined = new Map<string, JoinedMakefile | undefined>();
  const joinedOf = (path: string): JoinedMakefile | undefined => {
    if (!joined.has(path)) {
      const source = plannedSource(path, called);
      joined.set(path, source === undefined ? undefined : joinedMakefile(source, path, called));
    }
    return joined.get(path);
  };
  return {
    migrate: (text, file) => {
      const lineOf = lineLocator(text);
      const reads = readsOfFile(text, file, { called, joinedOf, lineOf, place });
      const migration = agreedMigration(text, reads, (offset) => `${file}:${lineOf(offset)}`);
      const steps = ignoredSteps(file, called);
      return { ...migration, manualSteps: [...migration.manualSteps, ...steps] };
    },
  };
}

/** Migrate one Makefile; each finding names its `file:line`. */
export const migrateMakefile = (
  text: string,
  file: string,
  called: CalledMakefiles = NO_CALLED_MAKEFILES,
): CommandMigration => makefileMigrator(called).migrate(text, file);
