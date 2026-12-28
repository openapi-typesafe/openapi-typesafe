import type { IgnoredSource } from "../domain/ignored-sources.js";
import { appendAll } from "../domain/list-append.js";
import { commandLineNamesByFile } from "../domain/make-call-names.js";
import type { CalledMakefiles } from "../domain/make-calls.js";
import type { OutsideMakeCall } from "../domain/make-command-line-overrides.js";
import {
  folderOf,
  type IncludedFiles,
  type MakefileSource,
  withIncludedFiles,
} from "../domain/make-includes.js";
import { commandLineReplacements } from "../domain/makefile-reading.js";
import { outsideCommandLineNames } from "./make-command-line-callers.js";
import {
  isPending,
  isUnknown,
  keepText,
  projectReadContext,
  type ReadContext,
  readRound,
} from "./makefile-read-context.js";
import type { ProjectFiles } from "./ports.js";
import type { ProjectCommandIndex } from "./project-command-index.js";
import { baseName, isMakefilePath, MAKEFILE_NAMES } from "./project-file-names.js";
import { readingFile, readingFileAsync } from "./tool-bugs.js";

/**
 * What the Makefiles of a project give one another: the text of each file a Makefile includes
 * (`include tools.mk`), the Makefiles that read each file, and what each one gives the recipes
 * that run make on it (`$(MAKE) -C api GEN+=-it`), the variables it sets by `override` in place
 * of a value from the command line. Read once before any file is migrated, as a recipe can call
 * any Makefile of the project. Only files under the project root are read. The files a Makefile
 * includes are found by the rule its migration reads them with (make-includes.ts), so an include
 * of a wildcard or a variable reaches the same files in both. A file the project does not list
 * (an ignored `.env`) is read from disk when it is a regular file, for the values it sets; one
 * that names an old package is not (ignored-sources.ts).
 */

/** The Makefiles of a project, and the files they include, which are Makefiles too. */
export interface ProjectMakefiles extends CalledMakefiles {
  /** The project files that a Makefile includes, whatever their name (`config.make`). */
  readonly includedFiles: ReadonlySet<string>;
  /**
   * The Makefiles that include a file the tool does not read: one it cannot know (a variable
   * without a known value), or one outside the project or missing from it. Such a file may set
   * any variable, so these Makefiles are read whatever they name.
   */
  readonly unreadIncludes: ReadonlySet<string>;
  /** The Makefiles a make call outside them gives a value naming the generator. */
  readonly fedGenerator?: ReadonlySet<string>;
}

export { isMakefilePath };

/** The files make reads with the Makefile at `path`, and whether it includes unread files. */
interface MakefileReach {
  readonly files: ReadonlySet<string>;
  readonly ignored: readonly IgnoredSource[];
  readonly hasUnreadInclude: boolean;
}

/** The files that Makefiles include, as reading has found them so far. */
function filesSoFar(context: ReadContext): IncludedFiles {
  return {
    includedText: (one) => context.texts.get(one) ?? (isPending(one, context) ? "" : undefined),
    folderEntries: (folder) => context.folders.get(folder),
    isListed: (one) => context.project.has(one),
    missingPaths: context.missing,
  };
}

/**
 * The sources make reads from the Makefile at `path`: the Makefile with the files it includes,
 * and each project file an include line names that it does not put in (a line with another file
 * the tool cannot read), whose own include lines still name files make may read. A project file
 * not read yet is read as empty, so the values after it are those before it: one round then
 * finds every file those values name, not one file a round. Once every named file is read, no
 * file is read as empty, and the sources are what make reads.
 */
function sourcesOf(path: string, context: ReadContext): MakefileSource[] {
  const included = filesSoFar(context);
  const folder = folderOf(path);
  const sourceOf = (one: string, text = context.texts.get(one)): MakefileSource[] =>
    text === undefined
      ? []
      : [readingFile(one, () => withIncludedFiles(text, one, included, folder))];
  const [main] = sourceOf(path);
  const sources = main === undefined ? [] : [main];
  const named = new Set([path]);
  for (const source of sources) {
    const others = [...source.requestedPaths].filter((one) => !named.has(one));
    for (const one of others) {
      named.add(one);
      appendAll(sources, main?.readsOf(one).length === 0 ? sourceOf(one) : []);
    }
  }
  return sources;
}

/** What the sources of a Makefile name that is not read, looked for or listed yet. */
function wantedBy(sources: readonly MakefileSource[], context: ReadContext) {
  const named = new Set(sources.flatMap((source) => [...source.requestedPaths]));
  const folders = sources.flatMap((source) => [...source.requestedFolders]);
  return {
    named,
    pending: [...named].filter((one) => isPending(one, context)),
    unknown: [...named].filter((one) => isUnknown(one, context)),
    folders: [...new Set(folders)].filter((one) => !context.folders.has(one)),
  };
}

/** What the Makefile at `path` reaches once every file its sources name is read. */
function reachOf(path: string, sources: readonly MakefileSource[], context: ReadContext) {
  const [main] = sources;
  if (main !== undefined) {
    context.joined.set(path, main);
  }
  const named = [...new Set(sources.flatMap((source) => [...source.requestedPaths]))];
  return {
    files: new Set([path, ...named].filter((one) => context.texts.has(one))),
    ignored: named.flatMap((one) => context.ignored.get(one) ?? []),
    hasUnreadInclude: sources.some((source) => source.hasUnreadInclude),
  };
}

/**
 * Read the Makefile at `path` and the files it includes, however deep, into the texts. Each
 * round reads the files that the include lines of the sources name and are not read yet, and
 * lists the folders their wildcards need; a variable that an included file sets can name the
 * next file.
 */
async function readWithIncludes(path: string, context: ReadContext): Promise<MakefileReach> {
  if (!context.tried.has(path)) {
    keepText(path, await context.files.read(path), context);
  }
  for (;;) {
    const sources = sourcesOf(path, context);
    const wanted = wantedBy(sources, context);
    const { pending, unknown, folders } = wanted;
    if (pending.length === 0 && unknown.length === 0 && folders.length === 0) {
      return reachOf(path, sources, context);
    }
    await readRound(wanted, context);
  }
}

/**
 * The Makefiles that make runs, by the files each one reads. A Makefile that another one
 * includes is not run, unless it has a name make runs in its folder (`api/Makefile`).
 */
function readersByFile(reached: ReadonlyMap<string, ReadonlySet<string>>, included: Set<string>) {
  const readers = new Map<string, string[]>();
  for (const [path, files] of reached) {
    const isRun = !included.has(path) || MAKEFILE_NAMES.has(baseName(path));
    for (const file of isRun ? files : []) {
      readers.set(file, [...(readers.get(file) ?? []), path]);
    }
  }
  return readers;
}

/**
 * The names that a Makefile replaces by `override` in place of a command-line value, read the
 * first time a recipe calls make on it: most Makefiles are never called so.
 */
function replacedNamesOf(sourceOf: (path: string) => MakefileSource | undefined) {
  const found = new Map<string, ReadonlySet<string>>();
  return (path: string): ReadonlySet<string> | undefined => {
    const source = found.has(path) ? undefined : sourceOf(path);
    if (source !== undefined && !found.has(path)) {
      found.set(
        path,
        readingFile(path, () => commandLineReplacements(source)),
      );
    }
    return found.get(path);
  };
}

/** Whether make runs a Makefile by its name alone (`Makefile`, `GNUmakefile`), not a `.mk` file. */
const hasRunName = (path: string): boolean => MAKEFILE_NAMES.has(baseName(path));

/**
 * Each Makefile of `paths` read with its includes: what it reaches, and what is unread. The
 * Makefiles with a run name come first; a `.mk` file that one read before includes is not read on
 * its own, since make reads it only through that one (ADR-048, step 4): reading each file of a
 * chain of includes on its own would read the rest of the chain again, square work.
 */
async function readMakefiles(paths: readonly string[], context: ReadContext) {
  const reached = new Map<string, ReadonlySet<string>>();
  const ignored = new Map<string, readonly IgnoredSource[]>();
  const included = new Set<string>();
  const unreadIncludes = new Set<string>();
  const makefiles = paths.filter(isMakefilePath);
  const ordered = [...makefiles.filter(hasRunName), ...makefiles.filter((one) => !hasRunName(one))];
  for (const path of ordered) {
    if (!hasRunName(path) && included.has(path)) {
      continue;
    }
    const reach = await readingFileAsync(path, () => readWithIncludes(path, context));
    reached.set(path, reach.files);
    ignored.set(path, reach.ignored);
    for (const file of [...reach.files].filter((one) => one !== path)) {
      included.add(file);
    }
    if (reach.hasUnreadInclude) {
      unreadIncludes.add(path);
    }
  }
  return { reached, ignored, included, unreadIncludes };
}

/**
 * The joined source of each Makefile: as planned, or, for an included `.mk` file not read on its
 * own (readMakefiles), joined on first use with the files read so far. A file not read then is
 * an unread include, whose values may come from outside (make-values.ts), never an empty one.
 */
function laterJoinedSources(context: ReadContext) {
  const later = new Map<string, MakefileSource | undefined>();
  const files: IncludedFiles = {
    includedText: (one) => context.texts.get(one),
    folderEntries: (folder) => context.folders.get(folder),
    isListed: (one) => context.project.has(one),
    missingPaths: context.missing,
  };
  return (path: string): MakefileSource | undefined => {
    const planned = context.joined.get(path);
    const text = context.texts.get(path);
    if (planned !== undefined || text === undefined || !isMakefilePath(path)) {
      return planned;
    }
    if (!later.has(path)) {
      later.set(
        path,
        readingFile(path, () => withIncludedFiles(text, path, files)),
      );
    }
    return later.get(path);
  };
}

const NONE: ReadonlySet<string> = new Set();

/** The names a Makefile's sub-make callers set, with those its other callers set. */
const withOutside = (own: ReadonlySet<string> | undefined, outside: ReadonlySet<string>) =>
  own === undefined ? outside : new Set([...own, ...outside]);

/** A Makefile with its joined source, or nothing when it was not read. */
function sourceEntry(path: string, sourceOf: (path: string) => MakefileSource | undefined) {
  const source = sourceOf(path);
  return source === undefined ? [] : [[path, source] as const];
}

/** The Makefiles of `paths`, by path, with the names they replace and the files they include. */
export async function planCalledMakefiles(
  paths: readonly string[],
  files: ProjectFiles,
  context: ReadContext = projectReadContext(paths, files),
  commandIndex?: () => Promise<ProjectCommandIndex>,
): Promise<ProjectMakefiles> {
  // Every listed Makefile is read anyway; reading them all first lets the first round of each
  // Makefile find a chain of included Makefiles whole, not one file a round (square work).
  const makefilePaths = paths.filter(isMakefilePath);
  if (makefilePaths.length > 0) {
    await readRound({ pending: makefilePaths, unknown: [], folders: [] }, context);
  }
  const { reached, ignored, included, unreadIncludes } = await readMakefiles(paths, context);
  const readers = readersByFile(reached, included);
  const runMakefiles = reached.size > 0 ? new Set([...makefilePaths, ...reached.keys()]) : NONE;
  const outside = await outsideCommandLineNames(runMakefiles, commandIndex);
  const joinedSource = laterJoinedSources(context);
  const callNames = commandLineNamesByFile(
    [...reached.keys()].flatMap((path) => sourceEntry(path, joinedSource)),
    (path) => isMakefilePath(path) && joinedSource(path) !== undefined,
  );
  return {
    replacedNames: replacedNamesOf(joinedSource),
    commandLineNames: (path) => withOutside(callNames.get(path), outside.namesOf(path).names),
    isAnyOnCommandLine: (path) => outside.namesOf(path).isAny,
    outsideCalls: outside.callsOf,
    includedText: (path) => context.texts.get(path),
    folderEntries: (folder) => context.folders.get(folder),
    isListed: (one) => context.project.has(one),
    missingPaths: context.missing,
    readersOf: (path) => readers.get(path) ?? [],
    ignoredSources: (path) => ignored.get(path) ?? [],
    joinedSource,
    includedFiles: included,
    unreadIncludes,
    fedGenerator: fedMakefiles(runMakefiles, outside.callsOf),
  };
}

/**
 * The Makefiles that a make call outside them gives a value naming the generator
 * (`make gen N=openapi-typescript`, round 25): their recipes may run it whatever they name.
 */
const fedMakefiles = (
  makefiles: ReadonlySet<string>,
  callsOf: (makefile: string) => readonly OutsideMakeCall[],
): ReadonlySet<string> =>
  new Set(
    [...makefiles].filter((path) =>
      callsOf(path).some(({ generatorNames }) => (generatorNames?.size ?? 0) > 0),
    ),
  );
