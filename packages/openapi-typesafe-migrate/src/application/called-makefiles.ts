import { type IgnoredSource, oldPackageMention } from "../domain/ignored-sources.js";
import type { CalledMakefiles } from "../domain/make-calls.js";
import {
  folderOf,
  type IncludedFiles,
  type MakefileSource,
  withIncludedFiles,
} from "../domain/make-includes.js";
import type { FolderListing } from "../domain/make-wildcards.js";
import { commandLineReplacements } from "../domain/makefile-reading.js";
import type { ProjectFiles } from "./ports.js";
import { baseName, extensionOf, MAKEFILE_EXTENSION, MAKEFILE_NAMES } from "./project-file-names.js";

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
}

export const NO_PROJECT_MAKEFILES: ProjectMakefiles = {
  replacedNames: () => undefined,
  includedText: () => undefined,
  folderEntries: () => undefined,
  isListed: () => false,
  missingPaths: new Set(),
  readersOf: () => [],
  ignoredSources: () => [],
  joinedSource: () => undefined,
  includedFiles: new Set(),
  unreadIncludes: new Set(),
};

/** Whether a path names a Makefile: `Makefile`, `makefile`, `GNUmakefile` or a `.mk` file. */
export const isMakefilePath = (path: string): boolean =>
  MAKEFILE_NAMES.has(baseName(path)) || extensionOf(path) === MAKEFILE_EXTENSION;

/** What reading the project's Makefiles needs: its files, and what is read so far. */
interface ReadContext {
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

/** The files make reads with the Makefile at `path`, and whether it includes unread files. */
interface MakefileReach {
  readonly files: ReadonlySet<string>;
  readonly ignored: readonly IgnoredSource[];
  readonly hasUnreadInclude: boolean;
}

/** Read the text of a project file into the context, once. */
async function readText(path: string, context: ReadContext): Promise<void> {
  if (context.tried.has(path)) {
    return;
  }
  context.tried.add(path);
  const read = await context.files.read(path);
  if (read.kind === "read") {
    context.texts.set(path, read.text);
  }
}

/** Whether a path names a project file that is not read yet. */
const isPending = (path: string, context: ReadContext): boolean =>
  context.project.has(path) && !context.tried.has(path);

/** Whether a path names no listed file and is not looked for on disk yet. */
const isUnknown = (path: string, context: ReadContext): boolean =>
  !context.project.has(path) && !context.lookedFor.has(path);

/**
 * Look for a path outside the listing on disk, once: an ignored file (`.env`) may be there, and
 * make reads it, so the text of a regular file is read for the values it sets (it is not
 * migrated, as the project does not list it), unless it names an old package; where no file is,
 * an include of it reads nothing. Anything else stays unknown: a pipe, a link out of the project.
 */
async function lookFor(path: string, context: ReadContext): Promise<void> {
  if (context.lookedFor.has(path)) {
    return;
  }
  context.lookedFor.add(path);
  const read = await context.files.readUnlisted(path);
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
    text === undefined ? [] : [withIncludedFiles(text, one, included, folder)];
  const [main] = sourceOf(path);
  const sources = main === undefined ? [] : [main];
  const named = new Set([path]);
  for (const source of sources) {
    const others = [...source.requestedPaths].filter((one) => !named.has(one));
    for (const one of others) {
      named.add(one);
      sources.push(...(main?.readsOf(one).length === 0 ? sourceOf(one) : []));
    }
  }
  return sources;
}

/** List the folders on disk that a wildcard needs and are not listed yet. */
async function listFolders(folders: readonly string[], context: ReadContext): Promise<void> {
  for (const folder of folders.filter((one) => !context.folders.has(one))) {
    context.folders.set(folder, await context.files.listFolder(folder));
  }
}

/** What the sources of a Makefile name that is not read, looked for or listed yet. */
function wantedBy(sources: readonly MakefileSource[], context: ReadContext) {
  const named = new Set(sources.flatMap((source) => [...source.requestedPaths]));
  const folders = sources.flatMap((source) => [...source.requestedFolders]);
  return {
    named,
    pending: [...named].filter((one) => isPending(one, context)),
    unknown: [...named].filter((one) => isUnknown(one, context)),
    folders: folders.filter((one) => !context.folders.has(one)),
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
  await readText(path, context);
  for (;;) {
    const sources = sourcesOf(path, context);
    const { pending, unknown, folders } = wantedBy(sources, context);
    if (pending.length === 0 && unknown.length === 0 && folders.length === 0) {
      return reachOf(path, sources, context);
    }
    for (const one of pending) {
      await readText(one, context);
    }
    for (const one of unknown) {
      await lookFor(one, context);
    }
    await listFolders(folders, context);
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
function replacedNamesOf(joined: ReadonlyMap<string, MakefileSource>) {
  const found = new Map<string, ReadonlySet<string>>();
  return (path: string): ReadonlySet<string> | undefined => {
    const source = joined.get(path);
    if (source !== undefined && !found.has(path)) {
      found.set(path, commandLineReplacements(source));
    }
    return found.get(path);
  };
}

/** Each Makefile of `paths` read with its includes: what it reaches, and what is unread. */
async function readMakefiles(paths: readonly string[], context: ReadContext) {
  const reached = new Map<string, ReadonlySet<string>>();
  const ignored = new Map<string, readonly IgnoredSource[]>();
  const included = new Set<string>();
  const unreadIncludes = new Set<string>();
  for (const path of paths.filter(isMakefilePath)) {
    const reach = await readWithIncludes(path, context);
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

/** The Makefiles of `paths`, by path, with the names they replace and the files they include. */
export async function planCalledMakefiles(
  paths: readonly string[],
  files: ProjectFiles,
): Promise<ProjectMakefiles> {
  const context: ReadContext = {
    ...{ project: new Set(paths), files, texts: new Map(), tried: new Set() },
    ...{ lookedFor: new Set(), missing: new Set(), ignored: new Map() },
    ...{ folders: new Map(), joined: new Map() },
  };
  const { reached, ignored, included, unreadIncludes } = await readMakefiles(paths, context);
  const readers = readersByFile(reached, included);
  return {
    replacedNames: replacedNamesOf(context.joined),
    includedText: (path) => context.texts.get(path),
    folderEntries: (folder) => context.folders.get(folder),
    isListed: (one) => context.project.has(one),
    missingPaths: context.missing,
    readersOf: (path) => readers.get(path) ?? [],
    ignoredSources: (path) => ignored.get(path) ?? [],
    joinedSource: (path) => context.joined.get(path),
    includedFiles: included,
    unreadIncludes,
  };
}
