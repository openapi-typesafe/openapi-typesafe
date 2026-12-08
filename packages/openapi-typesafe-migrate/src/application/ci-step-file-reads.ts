import {
  type ActionRead,
  actionRuns,
  type FolderPackage,
  packageScriptTexts,
  type StepFiles,
} from "../domain/ci-step-files.js";
import type { ProgramFolders } from "../domain/shell-policy/search-path.js";
import type { SourcedRead } from "../domain/shell-policy/sourced-scripts.js";
import { isPending, type ReadContext, readRound } from "./makefile-read-context.js";
import type { DocumentReaders } from "./ports.js";
import { MANIFEST_FILE } from "./project-file-names.js";

/**
 * The project files that CI steps run besides shell scripts, read in one round before any file
 * is migrated: the root `package.json`, whose scripts a package manager runs, the other
 * manifests, whose script names a call across the workspace may run, and the listed
 * `action.yml` files of local actions (ci-step-files.ts).
 */

const ACTION_FILES: readonly string[] = ["action.yml", "action.yaml"];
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
  const read = readers.json.read(text);
  return read.kind === "read" ? packageScriptTexts(read.documents[0]) : undefined;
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
  const read = readers.yaml.read(text);
  return read.kind === "read" ? actionRuns(read.documents[0]) : { kind: "unknown" };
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

/** Read the files that CI steps may run, and give them to the steps. */
export async function planStepFiles(
  context: ReadContext,
  readers: DocumentReaders,
  readScript: StepFiles["readScript"],
  programs?: ProgramFolders,
): Promise<StepFiles> {
  const manifests = [...context.project].filter(isManifest);
  const wanted = [MANIFEST_FILE, ...manifests, ...[...context.project].filter(isActionFile)];
  const pending = wanted.filter((path) => isPending(path, context));
  if (pending.length > 0) {
    await readRound({ pending, unknown: [], folders: [] }, context);
  }
  const actions = new Map<string, ActionRead>();
  const packages = new Map<string, FolderPackage>();
  const read = manifestReader(context, readers);
  const root = read(MANIFEST_FILE);
  const workspace = workspaceScripts([MANIFEST_FILE, ...manifests], read);
  return {
    readScript,
    programs,
    packageIn: (folder) => {
      const path = nearestManifest(folder, context);
      const scripts = read(path);
      if (root === undefined || scripts === undefined) {
        return undefined;
      }
      const found = packages.get(path) ?? folderPackage(scripts, workspace);
      packages.set(path, found);
      return found;
    },
    localAction: (folder) => {
      const found = actions.get(folder) ?? actionOf(folder, context, readers);
      actions.set(folder, found);
      return found;
    },
  };
}
