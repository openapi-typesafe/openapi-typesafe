import {
  type ActionRead,
  actionRuns,
  packageScriptTexts,
  type StepFiles,
} from "../domain/ci-step-files.js";
import type { CallableScripts } from "../domain/package-script-calls.js";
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
const UNKNOWN: SourcedRead = { kind: "unknown" };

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

/**
 * The script names a manager may run: the root's own, and every manifest's for a call across
 * the workspace; undefined where the root manifest is not read.
 */
function callableScripts(
  root: ReadonlyMap<string, string> | undefined,
  manifests: readonly string[],
  read: (path: string) => ReadonlyMap<string, string> | undefined,
): CallableScripts | undefined {
  if (root === undefined) {
    return undefined;
  }
  const workspace = new Set(root.keys());
  for (const path of manifests) {
    for (const name of read(path)?.keys() ?? []) {
      workspace.add(name);
    }
  }
  return { own: new Set(root.keys()), workspace };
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
  const scripts = packageScripts(MANIFEST_FILE, context, readers);
  const actions = new Map<string, ActionRead>();
  const read = (path: string) => packageScripts(path, context, readers);
  return {
    readScript,
    programs,
    scripts: callableScripts(scripts, manifests, read),
    packageScript: (name) => {
      const text = scripts?.get(name);
      if (scripts === undefined) {
        return UNKNOWN;
      }
      return text === undefined ? MISSING : { kind: "read", text };
    },
    localAction: (folder) => {
      const found = actions.get(folder) ?? actionOf(folder, context, readers);
      actions.set(folder, found);
      return found;
    },
  };
}
