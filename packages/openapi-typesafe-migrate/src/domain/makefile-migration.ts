import type { CommandMigration } from "./command-migration.js";
import { ignoredSourceStep } from "./ignored-sources.js";
import { type CalledMakefiles, NO_CALLED_MAKEFILES } from "./make-calls.js";
import { commandLineRecipeSteps } from "./make-command-line-recipes.js";
import { headerNameFindings } from "./make-header-findings.js";
import { type HeaderNames, headerNames } from "./make-header-names.js";
import { withIncludedFiles } from "./make-includes.js";
import { referencedNames } from "./make-referenced-names.js";
import { type JoinedMakefile, joinedMakefile, placeFindings } from "./makefile-reading.js";
import { agreedMigration, type MakefileRead } from "./makefile-reads.js";
import type { ManualStep } from "./migration-findings.js";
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
}

/** The reads of the file at `file` in the Makefile `reader` that includes it. */
function readsBy(reader: string, file: string, context: ReadsContext): MakefileRead[] {
  const joined = context.joinedOf(reader);
  if (joined === undefined) {
    return [];
  }
  return joined.source.readsOf(file).map((read) => ({
    reader,
    ...placeFindings(joined, { read, file, lineOf: context.lineOf }),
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
  return [{ reader: file, ...placeFindings(joined, place) }, ...reads];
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

/** The steps of a Makefile that keep the generator's flags where a value may change. */
const KEPT_FLAG_KINDS: ReadonlySet<ManualStep["kind"]> = new Set([
  "variable-not-only-generator",
  "flags-in-variable",
  "uncertain-make-text",
  "old-name-in-command",
]);

/**
 * The steps at the places outside the Makefiles that give a Makefile's variables values, where
 * the file kept generator flags (ADR-048, nineteenth review): `make gen V0=x` in a CI step, a
 * `MAKEFLAGS` a Dockerfile, justfile or Compose service sets. Each names the place and the names
 * it sets that the file assigns, so the reader sees where the other value comes from.
 */
function outsideValueSteps(
  file: string,
  steps: readonly ManualStep[],
  context: Pick<ReadsContext, "called" | "joinedOf">,
): ManualStep[] {
  if (!steps.some(({ kind }) => KEPT_FLAG_KINDS.has(kind))) {
    return [];
  }
  return context.called.readersOf(file).flatMap((reader) => {
    // A name the file only references counts too: the caller's value is the only one there
    // (round 25, `make gen ARGS=-it` with `npx openapi-typescript a.yaml $(ARGS)`).
    const joined = context.joinedOf(reader);
    const assigned = new Set([
      ...(joined?.reading.assignments ?? []).map(({ name }) => name),
      ...referencedNames(joined?.source.text ?? "").names,
    ]);
    return (context.called.outsideCalls?.(reader) ?? []).flatMap(({ location, names, isAny }) => {
      const set = [...names].filter((name) => assigned.has(name));
      return isAny || set.length > 0
        ? [{ kind: "outside-make-value" as const, location, makefile: reader, names: set }]
        : [];
    });
  });
}

/** A function of a path that computes its value once. */
function cachedByPath<T>(compute: (path: string) => T): (path: string) => T {
  const known = new Map<string, T>();
  return (path) => {
    if (!known.has(path)) {
      known.set(path, compute(path));
    }
    return known.get(path) as T;
  };
}

/** The Makefile migration of a project whose Makefiles `called` gives. */
export function makefileMigrator(called: CalledMakefiles): MakefileMigrator {
  const joinedOf = cachedByPath((path): JoinedMakefile | undefined => {
    const source = plannedSource(path, called);
    return source === undefined ? undefined : joinedMakefile(source, path, called);
  });
  // The header names of each reading Makefile, its includes joined in, read once.
  const headerOf = cachedByPath((reader): HeaderNames | undefined => {
    const text = joinedOf(reader)?.source.text;
    return text === undefined ? undefined : headerNames(text);
  });
  return {
    migrate: (text, file) => {
      const lineOf = lineLocator(text);
      const locate = (offset: number) => `${file}:${lineOf(offset)}`;
      const reads = readsOfFile(text, file, { called, joinedOf, lineOf }).map((read) => ({
        ...read,
        findings: headerNameFindings(text, read.findings, {
          header: headerOf(read.reader) ?? headerNames(text),
          locate,
        }),
      }));
      const calls = called.readersOf(file).flatMap((reader) => called.outsideCalls?.(reader) ?? []);
      const recipeSteps = commandLineRecipeSteps(text, file, calls, lineOf);
      const agreed = agreedMigration(text, reads, locate);
      const migration = { ...agreed, manualSteps: [...agreed.manualSteps, ...recipeSteps] };
      const steps = [
        ...ignoredSteps(file, called),
        ...outsideValueSteps(file, migration.manualSteps, { called, joinedOf }),
      ];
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
