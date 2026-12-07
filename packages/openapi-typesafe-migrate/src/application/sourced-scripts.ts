import { GENERATOR_COMMAND } from "../domain/package-names.js";
import type { ProgramFolders } from "../domain/shell-policy/search-path.js";
import {
  runFolders,
  sourcedCandidates,
  sourcedPathWords,
} from "../domain/shell-policy/source-paths.js";
import {
  MAX_SOURCE_DEPTH,
  type SourcedRead,
  SourcedScripts,
  type SourceSite,
} from "../domain/shell-policy/sourced-scripts.js";
import type { ShellWord } from "../domain/shell-word-parts.js";
import { isPending, isUnknown, type ReadContext, readRound } from "./makefile-read-context.js";
import { isShellScriptPath } from "./project-file-names.js";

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
}

/** No sourced file read: each source stays code the tool does not read. */
export const NO_SOURCED_SCRIPTS: ProjectSourcedScripts = {
  siteOf: () => undefined,
  sourcedFiles: new Set(),
};

/** A file to read for its sources, with the folders that its source paths start from. */
interface SourcingFile {
  readonly path: string;
  readonly folders: readonly string[];
}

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

/** The files that a level of files sources, each with its folders once over all levels. */
class SourcedLevels {
  private readonly words = new Map<string, readonly ShellWord[]>();
  private readonly seen = new Set<string>();
  private readonly context: ReadContext;

  constructor(context: ReadContext) {
    this.context = context;
  }

  /** The files the level names that no level named before, with the folders of their reader. */
  next(level: readonly SourcingFile[]): SourcingFile[] {
    const fresh: SourcingFile[] = [];
    for (const { path, folders } of level) {
      for (const word of this.wordsOf(path)) {
        fresh.push(...this.unseen(sourcedCandidates(word, folders) ?? [], folders));
      }
    }
    return fresh;
  }

  private unseen(paths: readonly string[], folders: readonly string[]): SourcingFile[] {
    return paths.flatMap((path) => {
      const key = [...folders, path].join("\n");
      const isSeen = this.seen.has(key);
      this.seen.add(key);
      return isSeen ? [] : [{ path, folders }];
    });
  }

  /** The source paths of a file, read from its text once. */
  private wordsOf(path: string): readonly ShellWord[] {
    const known = this.words.get(path) ?? sourcedPathWords(this.context.texts.get(path) ?? "");
    this.words.set(path, known);
    return known;
  }
}

/**
 * Read the files that the scripts source, a level of sources a round, as deep as the domain
 * reads them; each file with its folders is read for its sources once, so a cycle ends. Gives
 * the listed files that are sourced.
 */
async function readSourcedFiles(scripts: readonly string[], context: ReadContext) {
  const levels = new SourcedLevels(context);
  const sourced = new Set<string>();
  let level: SourcingFile[] = scripts.map((path) => ({ path, folders: runFolders(path) }));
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

/** The names of the generator a shell runs from a folder: its bin, and the Windows wrappers. */
const GENERATOR_FILES = [GENERATOR_COMMAND, `${GENERATOR_COMMAND}.cmd`, `${GENERATOR_COMMAND}.ps1`];

/** The project's listed files that the shell may run for the generator's name. */
export const programFolders = (listed: ReadonlySet<string>): ProgramFolders => ({
  holdsGenerator: (folder) =>
    GENERATOR_FILES.some((name) => listed.has(folder === "" ? name : `${folder}/${name}`)),
});

/** The files that the shell scripts of `paths` source, read through `context`. */
export async function planSourcedScripts(
  paths: readonly string[],
  context: ReadContext,
): Promise<ProjectSourcedScripts> {
  const scripts = paths.filter(isShellScriptPath);
  await readPaths(scripts, context);
  const sourcedFiles = await readSourcedFiles(scripts, context);
  const shared = new SourcedScripts((path) => readOf(path, context));
  const programs = programFolders(context.project);
  return {
    siteOf: (path) => ({ scripts: shared, folders: runFolders(path), programs }),
    sourcedFiles,
    programs,
  };
}
