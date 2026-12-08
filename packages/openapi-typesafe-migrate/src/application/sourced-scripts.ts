import type { StepFiles } from "../domain/ci-step-files.js";
import { GENERATOR_COMMAND } from "../domain/package-names.js";
import { envrcPathChange } from "../domain/shell-policy/direnv-path.js";
import type { ProgramFolders, SearchPathChange } from "../domain/shell-policy/search-path.js";
import { runFolders } from "../domain/shell-policy/source-paths.js";
import { definesFunction } from "../domain/shell-policy/sourced-functions.js";
import {
  MAX_SOURCE_DEPTH,
  type SourcedRead,
  SourcedScripts,
  type SourceSite,
} from "../domain/shell-policy/sourced-scripts.js";
import { isPending, isUnknown, type ReadContext, readRound } from "./makefile-read-context.js";
import { isShellScriptPath } from "./project-file-names.js";
import { type SourcingGraph, sourcedFunctionCallers } from "./sourced-function-callers.js";
import { SourcedLevels, type SourcingFile } from "./sourced-levels.js";
import { sourcerExpansions } from "./sourcer-expansions.js";
import type { CiCallers } from "./yaml-callers-reach.js";
import { zeroFolders } from "./zero-folders.js";

/**
 * The files that the project's shell scripts source (`. ./.env`), read before any file is
 * migrated, through the context that reads the files Makefiles include: a file both name is
 * read once. A file outside the listing (an ignored `.env`) is read for its values; a listed one
 * that no kind reads by its name is migrated as a shell script.
 */

/** What the scripts of a project source. */
export interface ProjectSourcedScripts {
  /**
   * Where the script at `path` runs: the sourced files, and the folders it may run from;
   * undefined where no sourced file is read.
   */
  siteOf(path: string): SourceSite | undefined;
  /** The listed files that a script sources. */
  readonly sourcedFiles: ReadonlySet<string>;
  /** The project's files the shell may run for the generator's name; unknown without. */
  readonly programs?: ProgramFolders;
  /** A shell script of the project, by its path, as the plan read it; none without. */
  readonly readScript?: (path: string) => SourcedRead | undefined;
  /** The project files a CI step may run (ci-step-files.ts); none without. */
  readonly stepFiles?: StepFiles;
}

/** No sourced file read: each source stays code the tool does not read. */
export const NO_SOURCED_SCRIPTS: ProjectSourcedScripts = {
  siteOf: () => undefined,
  sourcedFiles: new Set(),
};

/** What reading a path gave, as the domain reads it. */
function readOf(path: string, context: ReadContext): SourcedRead {
  const text = context.texts.get(path);
  if (text !== undefined) {
    return { kind: "read", text };
  }
  return context.missing.has(path) ? { kind: "missing" } : { kind: "unknown" };
}

/** Read the paths not read or looked for yet, in one round. */
async function readPaths(paths: readonly string[], context: ReadContext): Promise<void> {
  const unique = [...new Set(paths)];
  const pending = unique.filter((path) => isPending(path, context));
  const unknown = unique.filter((path) => isUnknown(path, context));
  if (pending.length > 0 || unknown.length > 0) {
    await readRound({ pending, unknown, folders: [] }, context);
  }
}

/**
 * Read the files that the scripts source, a level of sources a round, as deep as the domain
 * reads them; each file with its folders is read for its sources once, so a cycle ends. Gives
 * the listed files that are sourced.
 */
async function readSourcedFiles(
  scripts: readonly string[],
  context: ReadContext,
  levels: SourcedLevels,
) {
  const sourced = new Set<string>();
  let level: SourcingFile[] = scripts.map((path) => ({
    path,
    from: { folders: runFolders(path) },
  }));
  for (let depth = 0; depth <= MAX_SOURCE_DEPTH && level.length > 0; depth += 1) {
    const named = levels.next(level);
    await readPaths(
      named.map(({ path }) => path),
      context,
    );
    level = named.filter(({ path }) => context.texts.has(path));
    for (const { path } of level.filter((one) => context.project.has(one.path))) {
      sourced.add(path);
    }
  }
  return sourced;
}

const PATH_SEPARATOR = "/";
/** The file direnv loads in a folder and those below it. */
const DIRENV_FILE = ".envrc";

/** The names of the generator a shell runs from a folder: its bin, and the Windows wrappers. */
const GENERATOR_FILES = [GENERATOR_COMMAND, `${GENERATOR_COMMAND}.cmd`, `${GENERATOR_COMMAND}.ps1`];

/** The project's listed files that the shell may run for the generator's name. */
export const programFolders = (listed: ReadonlySet<string>): ProgramFolders => ({
  holdsGenerator: (folder) =>
    GENERATOR_FILES.some((name) => listed.has(folder === "" ? name : `${folder}/${name}`)),
});

/** The folder above a project folder, or undefined for the root. */
const parentOf = (folder: string): string | undefined =>
  folder === "" ? undefined : folder.slice(0, Math.max(folder.lastIndexOf(PATH_SEPARATOR), 0));

/**
 * What the PATH a script starts with does to the generator's name, where direnv loads the
 * nearest `.envrc` at or above a folder it runs from (direnv-path.ts); each `.envrc` is read
 * once. An `.envrc` itself runs with the PATH from before it.
 */
function envrcStartPaths(context: ReadContext, programs: ProgramFolders) {
  const changes = new Map<string, SearchPathChange | undefined>();
  const changeIn = (folder: string): SearchPathChange | undefined => {
    for (let at: string | undefined = folder; at !== undefined; at = parentOf(at)) {
      const path = at === "" ? DIRENV_FILE : `${at}${PATH_SEPARATOR}${DIRENV_FILE}`;
      const text = context.texts.get(path);
      if (text !== undefined) {
        const found = changes.has(path) ? changes.get(path) : envrcPathChange(text, at, programs);
        changes.set(path, found);
        return found;
      }
    }
    return undefined;
  };
  return (path: string): { startPath?: SearchPathChange } => {
    const found = baseNameOf(path) === DIRENV_FILE ? [] : runFolders(path).map(changeIn);
    const startPath = found.includes("wrapper") ? "wrapper" : found.find(isChange);
    return startPath === undefined ? {} : { startPath };
  };
}

const isChange = (change: SearchPathChange | undefined): change is SearchPathChange =>
  change !== undefined;

const baseNameOf = (path: string): string => path.slice(path.lastIndexOf(PATH_SEPARATOR) + 1);

/** The files that the shell scripts of `paths` source, read through `context`. */
export async function planSourcedScripts(
  paths: readonly string[],
  context: ReadContext,
  ciCallers?: CiCallers,
): Promise<ProjectSourcedScripts> {
  const scripts = paths.filter(isShellScriptPath);
  await readPaths(scripts, context);
  const levels = new SourcedLevels(context);
  const sourcedFiles = await readSourcedFiles(scripts, context, levels);
  const shared = new SourcedScripts((path) => readOf(path, context));
  const programs = programFolders(context.project);
  const ciFiles = await ciSourcedFiles(paths, context, ciCallers);
  const isExpanded = sourcerExpansions({ scripts: levels.sourcers, ciFiles }, context.texts);
  const zeroOf = zeroFolders({
    sourcersOf: (path) => levels.sourcers.get(path),
    isCiSourced: (path) => ciFiles.has(path),
  });
  const startPathOf = envrcStartPaths(context, programs);
  const plainSite = (path: string) => ({
    ...{ scripts: shared, folders: runFolders(path), zeroFolders: zeroOf(path), programs },
    isUsedBySourcers: (name: string) => isExpanded(path, name),
    ...startPathOf(path),
  });
  const withCi = new Set([...sourcedFiles, ...ciFiles.keys()]);
  const graph = await sourcingGraph(withCi, levels, context, ciCallers);
  const callers = sourcedFunctionCallers(withCi, graph, plainSite);
  return {
    siteOf: (path) => {
      const known = callers.get(path);
      return known === undefined ? plainSite(path) : { ...plainSite(path), callers: known };
    },
    sourcedFiles,
    programs,
    readScript: (path) => (isShellScriptPath(path) ? readOf(path, context) : undefined),
  };
}

/**
 * The project's shell scripts that the commands of its YAML files source (`. ./lib.sh` in a CI
 * step), read, each with those files: their functions' callers are read as those of the files
 * scripts source.
 */
async function ciSourcedFiles(
  paths: readonly string[],
  context: ReadContext,
  ciCallers: CiCallers | undefined,
): Promise<Map<string, string[]>> {
  const byScript = new Map<string, string[]>();
  const files = ciCallers === undefined ? [] : paths.filter(ciCallers.isCiFile);
  await readPaths(files, context);
  for (const file of files) {
    const named = ciCallers?.sourced(file, context.texts.get(file) ?? "") ?? [];
    for (const path of named.filter((one) => context.project.has(one) && isShellScriptPath(one))) {
      byScript.set(path, [...(byScript.get(path) ?? []), file]);
    }
  }
  await readPaths([...byScript.keys()], context);
  return new Map([...byScript].filter(([path]) => context.texts.has(path)));
}

/**
 * What the plan read of which file sources which; every listed file is read to find the files
 * that name a sourced file only where a sourced file defines a function, which needs them.
 */
async function sourcingGraph(
  sourced: ReadonlySet<string>,
  levels: SourcedLevels,
  context: ReadContext,
  ciCallers: CiCallers | undefined,
): Promise<SourcingGraph> {
  const isNeeded = [...sourced].some((path) => definesFunction(context.texts.get(path) ?? ""));
  if (isNeeded) {
    await readPaths([...context.project], context);
  }
  const { texts } = context;
  let index: SegmentIndex | undefined;
  const textOf = (file: string) => texts.get(file);
  return {
    texts,
    ciCallers: (file, segment) => {
      const text = textOf(file);
      return text === undefined ? undefined : ciCallers?.callers(file, text, segment);
    },
    sourcersOf: (path) => levels.sourcers.get(path) ?? new Set(),
    namingFiles: (segment) => {
      index ??= segmentIndex([...context.project], texts);
      return index.namingFiles(segment);
    },
  };
}

/** The files that name each path segment, found in one pass over the project's texts. */
interface SegmentIndex {
  readonly namingFiles: (segment: string) => readonly string[];
}

/**
 * The project's files by the whole names they hold, so a segment's files cost one lookup, not
 * a pass over every text per sourced file. A file the plan could not read may name any segment.
 */
function segmentIndex(files: readonly string[], texts: ReadonlyMap<string, string>): SegmentIndex {
  const unread = files.filter((file) => !texts.has(file));
  const byName = new Map<string, string[]>();
  for (const file of files) {
    for (const name of new Set(texts.get(file)?.match(NAME_RUN_RE) ?? [])) {
      const known = byName.get(name);
      if (known === undefined) {
        byName.set(name, [file]);
      } else {
        known.push(file);
      }
    }
  }
  const scan = (segment: string) =>
    files.filter((file) => namesSegment(texts.get(file) ?? "", segment));
  return {
    // One unread file is enough to leave the callers unknown (sourced-function-callers.ts).
    namingFiles: (segment) =>
      unread.length > 0
        ? unread
        : WHOLE_NAME_RE.test(segment)
          ? (byName.get(segment) ?? [])
          : scan(segment),
  };
}

/** The characters of a file name, which a name that only ends with a segment has before it. */
const NAME_CHARACTER_RE = /[A-Za-z0-9._-]/;
/** The whole names of a text: runs of the characters of a file name. */
const NAME_RUN_RE = /[A-Za-z0-9._-]+/g;
/** A segment of only those characters, which the index finds as one whole name. */
const WHOLE_NAME_RE = /^[A-Za-z0-9._-]+$/;

/** Whether a text names a path segment whole: `lib.sh` names `b.sh` nowhere. */
function namesSegment(text: string, segment: string): boolean {
  for (let at = text.indexOf(segment); at >= 0; at = text.indexOf(segment, at + 1)) {
    const before = at === 0 ? "" : (text[at - 1] as string);
    const after = text[at + segment.length] ?? "";
    if (!NAME_CHARACTER_RE.test(before) && !NAME_CHARACTER_RE.test(after)) {
      return true;
    }
  }
  return false;
}
