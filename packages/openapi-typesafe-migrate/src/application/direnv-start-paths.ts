import { GENERATOR_COMMAND } from "../domain/package-names.js";
import { envrcLoads, envrcPathChange } from "../domain/shell-policy/direnv-path.js";
import type { ProgramFolders, SearchPathChange } from "../domain/shell-policy/search-path.js";
import { runFolders } from "../domain/shell-policy/source-paths.js";
import type { SourcedRead } from "../domain/shell-policy/sourced-scripts.js";
import type { ReadContext } from "./makefile-read-context.js";
import { readingFile } from "./tool-bugs.js";

/**
 * What the PATH a shell starts with does to the generator's name, where direnv loads the
 * nearest `.envrc` at or above the folder it starts in (direnv-path.ts), with the files the
 * `.envrc` loads, read before any file is migrated.
 */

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

const folderOf = (path: string): string => parentOf(path) ?? "";

const baseNameOf = (path: string): string => path.slice(path.lastIndexOf(PATH_SEPARATOR) + 1);

const isChange = (change: SearchPathChange | undefined): change is SearchPathChange =>
  change !== undefined;

/** Reads the paths not read yet, as the plan reads every file (sourced-scripts.ts). */
export type ReadPaths = (paths: readonly string[], context: ReadContext) => Promise<void>;

/**
 * Read the files the project's `.envrc` files load, and those the loaded `.envrc` files load,
 * so the PATH of each `.envrc` is read from texts; each file once.
 */
export async function readEnvrcLoads(context: ReadContext, readPaths: ReadPaths): Promise<void> {
  const seen = new Set<string>();
  let level = [...context.texts.keys()].filter((path) => baseNameOf(path) === DIRENV_FILE);
  while (level.length > 0) {
    for (const path of level) {
      seen.add(path);
    }
    const loads = level.flatMap((path) =>
      readingFile(path, () => envrcLoads(context.texts.get(path) ?? "", folderOf(path))),
    );
    await readPaths(
      loads.map(({ path }) => path),
      context,
    );
    const next = loads.filter(({ kind, path }) => kind === "envrc" && !seen.has(path));
    level = [...new Set(next.map(({ path }) => path))].filter((path) => context.texts.has(path));
  }
}

/** What reading a path gave, for the files an `.envrc` loads. */
export type ReadOf = (path: string) => SourcedRead;

/**
 * What the PATH a shell starts with in a folder does to the generator's name: that of the
 * nearest `.envrc` at or above it; each `.envrc` is read once.
 */
export function envrcStartPathIn(context: ReadContext, programs: ProgramFolders, readOf: ReadOf) {
  const changes = new Map<string, SearchPathChange | undefined>();
  return (folder: string): SearchPathChange | undefined => {
    for (let at: string | undefined = folder; at !== undefined; at = parentOf(at)) {
      const path = at === "" ? DIRENV_FILE : `${at}${PATH_SEPARATOR}${DIRENV_FILE}`;
      const text = context.texts.get(path);
      if (text !== undefined) {
        const found = changes.has(path)
          ? changes.get(path)
          : readingFile(path, () => envrcPathChange(text, at, { programs, readOf }));
        changes.set(path, found);
        return found;
      }
    }
    return undefined;
  };
}

/**
 * The start PATH of the shell script at `path`, from the folders it may run from. An `.envrc`
 * itself runs with the PATH from before it.
 */
export function envrcStartPaths(startPathIn: (folder: string) => SearchPathChange | undefined) {
  return (path: string): { startPath?: SearchPathChange } => {
    const found = baseNameOf(path) === DIRENV_FILE ? [] : runFolders(path).map(startPathIn);
    const startPath = found.includes("wrapper") ? "wrapper" : found.find(isChange);
    return startPath === undefined ? {} : { startPath };
  };
}
