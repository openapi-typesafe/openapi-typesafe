import {
  type ActionRead,
  actionRuns,
  type FolderPackage,
  type MakefileRead,
  packageName,
  packageScriptTexts,
  type StepFiles,
  type TurboTasks,
  turboDependencies,
  type WorkspaceScript,
} from "../domain/ci-step-files.js";
import { MakefileRecipes } from "../domain/make-step-recipes.js";
import type { ProgramFolders } from "../domain/shell-policy/search-path.js";
import type { SourcedRead } from "../domain/shell-policy/sourced-scripts.js";
import { isPending, type ReadContext, readRound } from "./makefile-read-context.js";
import type { DocumentReaders } from "./ports.js";
import { MANIFEST_FILE } from "./project-file-names.js";
import { readingFile } from "./tool-bugs.js";

/**
 * The project files that CI steps run besides shell scripts, read in one round before any file
 * is migrated: the root `package.json`, whose scripts a package manager runs, the other
 * manifests, whose script names a call across the workspace may run, and the listed
 * `action.yml` files of local actions (ci-step-files.ts).
 */

const ACTION_FILES: readonly string[] = ["action.yml", "action.yaml"];
/** The names GNU make looks for a Makefile under, in its order. */
const MAKEFILE_NAMES: readonly string[] = ["GNUmakefile", "makefile", "Makefile"];
const TURBO_FILES: readonly string[] = ["turbo.json", "turbo.jsonc"];
const PATH_SEPARATOR = "/";
const MISSING: SourcedRead = { kind: "missing" };

/** Whether a listed path is the `action.yml` of an action folder. */
const isActionFile = (path: string): boolean =>
  ACTION_FILES.some((name) => path === name || path.endsWith(`${PATH_SEPARATOR}${name}`));

/** The scripts of a `package.json`: none for no such file, undefined for one unread. */
function packageScripts(path: string, context: ReadContext, readers: DocumentReaders) {
  const text = context.texts.get(path);
  if (text === undefined) {
    return context.project.has(path) ? undefined : new Map<string, string>();
  }
  return readingFile(path, () => {
    const read = readers.json.read(text);
    return read.kind === "read" ? packageScriptTexts(read.documents[0]) : undefined;
  });
}

/** The `name` of a read `package.json`, or undefined. */
function manifestName(path: string, context: ReadContext, readers: DocumentReaders) {
  const text = context.texts.get(path);
  return readingFile(path, () => {
    const read = text === undefined ? undefined : readers.json.read(text);
    return read?.kind === "read" ? packageName(read.documents[0]) : undefined;
  });
}

/** Whether a listed path is a `package.json`. */
const isManifest = (path: string): boolean =>
  path === MANIFEST_FILE || path.endsWith(`${PATH_SEPARATOR}${MANIFEST_FILE}`);

/** The script names of every manifest, which a call across the workspace may run. */
function workspaceScripts(
  manifests: readonly string[],
  read: (path: string) => ReadonlyMap<string, string> | undefined,
): Set<string> {
  const workspace = new Set<string>();
  for (const path of manifests) {
    for (const name of read(path)?.keys() ?? []) {
      workspace.add(name);
    }
  }
  return workspace;
}

/** The folder above a project folder, or undefined for the root. */
const parentOf = (folder: string): string | undefined =>
  folder === "" ? undefined : folder.slice(0, Math.max(folder.lastIndexOf(PATH_SEPARATOR), 0));

/** The nearest `package.json` at or above a folder, as a manager there finds it. */
function nearestManifest(folder: string, context: ReadContext): string {
  for (let at: string | undefined = folder; at !== undefined; at = parentOf(at)) {
    const path = at === "" ? MANIFEST_FILE : `${at}${PATH_SEPARATOR}${MANIFEST_FILE}`;
    if (context.project.has(path)) {
      return path;
    }
  }
  return MANIFEST_FILE;
}

/** The scripts of one manifest: its own names, the workspace's, and its texts. */
function folderPackage(scripts: ReadonlyMap<string, string>, workspace: ReadonlySet<string>) {
  const script = (name: string): SourcedRead => {
    const text = scripts.get(name);
    return text === undefined ? MISSING : { kind: "read", text };
  };
  return { scripts: { own: new Set(scripts.keys()), workspace }, script } satisfies FolderPackage;
}

/** What the local action in a folder runs, by its listed `action.yml`. */
function actionOf(folder: string, context: ReadContext, readers: DocumentReaders): ActionRead {
  const prefix = folder === "" ? "" : `${folder}${PATH_SEPARATOR}`;
  const path = ACTION_FILES.map((name) => `${prefix}${name}`).find((one) =>
    context.project.has(one),
  );
  const text = path === undefined ? undefined : context.texts.get(path);
  if (path === undefined || text === undefined) {
    return path === undefined ? { kind: "missing" } : { kind: "unknown" };
  }
  return readingFile(path, (): ActionRead => {
    const read = readers.yaml.read(text);
    return read.kind === "read" ? actionRuns(read.documents[0]) : { kind: "unknown" };
  });
}

/**
 * The scripts of a manifest by its path, each manifest read once: each step of a long workflow
 * asks for its scripts again.
 */
function manifestReader(context: ReadContext, readers: DocumentReaders) {
  const scriptsOf = new Map<string, ReadonlyMap<string, string> | undefined>();
  return (path: string): ReadonlyMap<string, string> | undefined => {
    const found = scriptsOf.has(path)
      ? scriptsOf.get(path)
      : packageScripts(path, context, readers);
    scriptsOf.set(path, found);
    return found;
  };
}

/** Whether a listed path's file name is one of `names`. */
const isNamed = (path: string, names: readonly string[]): boolean =>
  names.includes(path.slice(path.lastIndexOf(PATH_SEPARATOR) + 1));

/** The path of a file in a project folder (`""` for the root). */
const pathIn = (folder: string, name: string): string =>
  folder === "" ? name : `${folder}${PATH_SEPARATOR}${name}`;

/** The folder of a project path, `""` for the root. */
const folderOfPath = (path: string): string =>
  path.slice(0, Math.max(path.lastIndexOf(PATH_SEPARATOR), 0));

/** The Makefile make reads in a folder: the first of its names there, read or unknown. */
function makefileOf(folder: string, context: ReadContext): MakefileRead {
  const path = MAKEFILE_NAMES.map((name) => pathIn(folder, name)).find((one) =>
    context.project.has(one),
  );
  const text = path === undefined ? undefined : context.texts.get(path);
  if (path === undefined || text === undefined) {
    return path === undefined ? { kind: "missing" } : { kind: "unknown" };
  }
  return { kind: "read", recipes: readingFile(path, () => MakefileRecipes.of(text)) };
}

/** The Makefile of each folder, read once: each step that runs `make` asks for it again. */
function makefileReader(context: ReadContext) {
  const makefiles = new Map<string, MakefileRead>();
  return (folder: string): MakefileRead => {
    const found = makefiles.get(folder) ?? makefileOf(folder, context);
    makefiles.set(folder, found);
    return found;
  };
}

/** The tasks every `turbo.json` makes a task run with; undefined where one is not read. */
function turboTasksOf(paths: readonly string[], context: ReadContext, readers: DocumentReaders) {
  const names = new Set<string>();
  let isElsewhere = false;
  for (const path of paths) {
    const text = context.texts.get(path);
    const read = text === undefined ? undefined : readingFile(path, () => readers.json.read(text));
    if (read?.kind !== "read") {
      return undefined;
    }
    for (const task of readingFile(path, () => read.documents.flatMap(turboDependencies))) {
      names.add(task.name);
      isElsewhere ||= task.isElsewhere;
    }
  }
  return { names, isElsewhere } satisfies TurboTasks;
}

/** The `name` of each manifest by its path, read once. */
function nameReader(context: ReadContext, readers: DocumentReaders) {
  const names = new Map<string, string | undefined>();
  return (path: string): string | undefined => {
    const found = names.has(path) ? names.get(path) : manifestName(path, context, readers);
    names.set(path, found);
    return found;
  };
}

/** The files CI steps may run, which the plan reads before it gives them to the steps. */
function stepFilePaths(context: ReadContext): string[] {
  const listed = [...context.project];
  return [
    MANIFEST_FILE,
    ...listed.filter(isManifest),
    ...listed.filter(isActionFile),
    ...listed.filter((path) => isNamed(path, MAKEFILE_NAMES)),
    ...listed.filter((path) => isNamed(path, TURBO_FILES)),
  ];
}

/** Read the files that CI steps may run, and give them to the steps. */
export async function planStepFiles(
  context: ReadContext,
  readers: DocumentReaders,
  readScript: StepFiles["readScript"],
  programs?: ProgramFolders,
): Promise<StepFiles> {
  const pending = stepFilePaths(context).filter((path) => isPending(path, context));
  if (pending.length > 0) {
    await readRound({ pending, unknown: [], folders: [] }, context);
  }
  const manifests = [...new Set([MANIFEST_FILE, ...[...context.project].filter(isManifest)])];
  const read = manifestReader(context, readers);
  const packages = packagesOf(read, workspaceScripts(manifests, read));
  const actions = new Map<string, ActionRead>();
  const turbo = [...context.project].filter((path) => isNamed(path, TURBO_FILES));
  const workspace = { manifests, packages, names: nameReader(context, readers) };
  return {
    readScript,
    programs,
    packageIn: (folder) =>
      read(MANIFEST_FILE) === undefined ? undefined : packages(nearestManifest(folder, context)),
    localAction: (folder) => {
      const found = actions.get(folder) ?? actionOf(folder, context, readers);
      actions.set(folder, found);
      return found;
    },
    makefileIn: makefileReader(context),
    workspaceScripts: (name) => workspacePackages(workspace, name),
    turboTasks: turboTasksOf(turbo, context, readers),
    workspaceRuns: new Map(),
  };
}

/** The scripts of a manifest by its path, each made once; undefined for one not read. */
function packagesOf(
  read: (path: string) => ReadonlyMap<string, string> | undefined,
  workspace: ReadonlySet<string>,
) {
  const packages = new Map<string, FolderPackage>();
  return (path: string): FolderPackage | undefined => {
    const scripts = read(path);
    if (scripts === undefined) {
      return undefined;
    }
    const found = packages.get(path) ?? folderPackage(scripts, workspace);
    packages.set(path, found);
    return found;
  };
}

/** The packages that have a script of `name`; undefined where a manifest is not read. */
function workspacePackages(workspace: Workspace, name: string): WorkspaceScript[] | undefined {
  const found: WorkspaceScript[] = [];
  for (const path of workspace.manifests) {
    const scripts = workspace.packages(path);
    if (scripts === undefined) {
      return undefined;
    }
    if (scripts.scripts.own.has(name)) {
      found.push({ folder: folderOfPath(path), name: workspace.names(path), scripts });
    }
  }
  return found;
}

/** The manifests of the workspace, with their scripts and names by path. */
interface Workspace {
  readonly manifests: readonly string[];
  readonly packages: (path: string) => FolderPackage | undefined;
  readonly names: (path: string) => string | undefined;
}
