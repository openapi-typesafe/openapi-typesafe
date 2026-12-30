import type { StepFiles } from "../domain/ci-step-files.js";
import type { JustSource } from "../domain/just-source.js";
import type { ProgramFolders } from "../domain/shell-policy/search-path.js";
import type { ScriptCallerGraph } from "../domain/shell-policy/shell-effects.js";
import { runFolders } from "../domain/shell-policy/source-paths.js";
import { definesFunction } from "../domain/shell-policy/sourced-functions.js";
import {
  type SourcedRead,
  SourcedScripts,
  type SourceSite,
} from "../domain/shell-policy/sourced-scripts.js";
import {
  envrcStartPathIn,
  envrcStartPaths,
  programFolders,
  readEnvrcLoads,
} from "./direnv-start-paths.js";
import { makeNameScripts, type PassesMakeNames } from "./make-name-scripts.js";
import { isPending, isUnknown, type ReadContext, readRound } from "./makefile-read-context.js";
import { namingSourcersOf } from "./naming-sourcers.js";
import type { ProjectCommandIndex } from "./project-command-index.js";
import { baseName, isShellScriptPath, MANIFEST_FILE } from "./project-file-names.js";

/** The folder a CI command runs in: the project's root. */
const PROJECT_ROOT = "";

import {
  type ProjectCallerGraphs,
  projectCallerGraphs,
  type RunCallerFiles,
} from "./project-caller-graph.js";
import { type SegmentIndex, segmentIndex } from "./segment-index.js";
import {
  type SourcingGraph,
  sourcedFunctionCallers,
  withCallers,
} from "./sourced-function-callers.js";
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
  /** Where the shell of a CI file's commands runs: the project's root, with the same files. */
  ciSiteOf?(path: string): SourceSite | undefined;
  /** The listed files that a script sources. */
  readonly sourcedFiles: ReadonlySet<string>;
  /** The project's files the shell may run for the generator's name; unknown without. */
  readonly programs?: ProgramFolders;
  /**
   * The same, for a shell a user starts in a folder of the project (a recipe make runs): with
   * the PATH direnv gives it there (direnv-path.ts).
   */
  readonly userPrograms?: ProgramFolders;
  /** A shell script of the project, by its path, as the plan read it; none without. */
  readonly readScript?: (path: string) => SourcedRead | undefined;
  /**
   * The scripts that source, up a chain of sources, a file that names an old package: read
   * whatever they name, since the program that file sets runs at their uses (`$CMD -it`).
   */
  readonly namingSourcers?: ReadonlySet<string>;
  /** The project files a CI step may run (ci-step-files.ts); none without. */
  readonly stepFiles?: StepFiles;
  /** The call graph a script of a manifest is read in (project-caller-graph.ts). */
  readonly scriptGraphOf?: (
    manifest: string,
    name: string,
    text: string,
  ) => ScriptCallerGraph | undefined;
  /** The module text a justfile is read in (just-source.ts). */
  readonly justSourceOf?: (path: string) => JustSource | undefined;
  /** The call graph a shell run of a justfile's recipe is read in. */
  readonly recipeGraphOf?: (
    path: string,
    at: number,
    text: string,
  ) => ScriptCallerGraph | undefined;
  /** The callees whose words reach a renamed generator (project-caller-graph.ts); none without. */
  readonly calleesOf?: ProjectCallerGraphs["calleesOf"];
  /** Whether callers pass a script words that set names of its make call; none without. */
  readonly passesMakeNames?: PassesMakeNames;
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
 * Read the files that the scripts source, a level of sources a round, as deep as they
 * go; each file with its folders is read for its sources once, so a cycle ends. Gives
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
  while (level.length > 0) {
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

/** Who sources each file: the scripts of its level, and the CI files that source it. */
const zeroSources = (levels: SourcedLevels, ciFiles: ReadonlyMap<string, string[]>) => ({
  sourcersOf: (path: string) => levels.sourcers.get(path),
  isCiSourced: (path: string) => ciFiles.has(path),
});

/** The project's files, read through `context`, for the runs of its scripts. */
const runCallerFiles = (
  context: ReadContext,
  commandIndex: (() => Promise<ProjectCommandIndex>) | undefined,
): RunCallerFiles => ({
  ...{ project: context.project, texts: context.texts, commandIndex },
  read: (paths) => readPaths(paths, context),
});

/** The shell scripts of `paths` and the files they and the CI files source, read. */
async function sourcedReading(
  paths: readonly string[],
  context: ReadContext,
  ciCallers: CiCallers | undefined,
) {
  const scripts = paths.filter(isShellScriptPath);
  await readPaths(scripts, context);
  const levels = new SourcedLevels(context);
  const sourcedFiles = await readSourcedFiles(scripts, context, levels);
  const ciFiles = await ciSourcedFiles(paths, context, ciCallers);
  return { scripts, levels, sourcedFiles, ciFiles, programs: programFolders(context.project) };
}

/** The search paths that `.envrc` files start their folders' commands with. */
async function envrcPaths(context: ReadContext, programs: ProgramFolders) {
  await readEnvrcLoads(context, readPaths);
  const startPathIn = envrcStartPathIn(context, programs, (path) => readOf(path, context));
  return { startPathIn, startPathOf: envrcStartPaths(startPathIn) };
}

/** What the shell scripts' callers are read from beside the scripts. */
export interface SourcedCallerReads {
  readonly commandIndex?: (() => Promise<ProjectCommandIndex>) | undefined;
  /**
   * The files a shell runs whole that have no shell script name (`bash ci/cmds.txt -it`;
   * shell-run-files.ts): the places that run them are their callers as well (round 24).
   */
  readonly runFiles?: ReadonlySet<string>;
}

/** Where the script at a path runs, for the files it sources. */
const sourceSites =
  (scripts: SourcedScripts, zeroOf: ReturnType<typeof zeroFolders>) =>
  (path: string): SourceSite => ({
    ...{ scripts, folders: runFolders(path), zeroFolders: zeroOf(path) },
  });

/** The files that the shell scripts of `paths` source, read through `context`. */
export async function planSourcedScripts(
  paths: readonly string[],
  context: ReadContext,
  ciCallers?: CiCallers,
  { commandIndex, runFiles = new Set() }: SourcedCallerReads = {},
): Promise<ProjectSourcedScripts> {
  const reading = await sourcedReading(paths, context, ciCallers);
  const { levels, sourcedFiles, ciFiles, programs } = reading;
  const scripts = [...reading.scripts, ...[...runFiles].filter((path) => !isShellScriptPath(path))];
  await readPaths(scripts, context);
  const shared = new SourcedScripts((path) => readOf(path, context), programs);
  const isExpanded = sourcerExpansions({ scripts: levels.sourcers, ciFiles }, context.texts);
  const zeroOf = zeroFolders(zeroSources(levels, ciFiles));
  const { startPathIn, startPathOf } = await envrcPaths(context, programs);
  const siteAt = sourceSites(shared, zeroOf);
  const callerFiles = runCallerFiles(context, commandIndex);
  const callerGraphs = await projectCallerGraphs(scripts, callerFiles, siteAt);
  const manifests = paths.filter((path) => baseName(path) === MANIFEST_FILE);
  const passesMakeNames = await makeNameScripts(manifests, context.texts, commandIndex);
  const plainSite = (path: string) => ({
    ...{ ...siteAt(path), programs, callerGraph: callerGraphs.ofFile(path) },
    isUsedBySourcers: (name: string) => isExpanded(path, name),
    ...startPathOf(path),
  });
  const withCi = new Set([...sourcedFiles, ...ciFiles.keys()]);
  const graph = await sourcingGraph(withCi, levels, context, ciCallers);
  const callers = sourcedFunctionCallers(withCi, graph, plainSite);
  return {
    ciSiteOf: (path) => ({ ...plainSite(path), folders: [PROJECT_ROOT] }),
    siteOf: (path) => withCallers(plainSite(path), callers.get(path)),
    ...{ sourcedFiles, programs },
    namingSourcers: namingSourcersOf(levels.sourcers, ciFiles, context.texts),
    userPrograms: { ...programs, startPathIn },
    readScript: (path) => (isShellScriptPath(path) ? readOf(path, context) : undefined),
    ...{ scriptGraphOf: callerGraphs.ofScript, calleesOf: callerGraphs.calleesOf },
    ...{ justSourceOf: callerGraphs.justSourceOf, recipeGraphOf: callerGraphs.ofRecipe },
    passesMakeNames,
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
