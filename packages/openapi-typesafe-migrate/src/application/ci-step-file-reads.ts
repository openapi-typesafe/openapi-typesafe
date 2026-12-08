import {
  type ActionRead,
  actionRuns,
  packageScriptTexts,
  type StepFiles,
} from "../domain/ci-step-files.js";
import type { SourcedRead } from "../domain/shell-policy/sourced-scripts.js";
import { isPending, type ReadContext, readRound } from "./makefile-read-context.js";
import type { DocumentReaders } from "./ports.js";
import { MANIFEST_FILE } from "./project-file-names.js";

/**
 * The project files that CI steps run besides shell scripts, read in one round before any file
 * is migrated: the root `package.json`, whose scripts `npm run NAME` runs, and the listed
 * `action.yml` files of local actions (ci-step-files.ts).
 */

const ACTION_FILES: readonly string[] = ["action.yml", "action.yaml"];
const PATH_SEPARATOR = "/";
const MISSING: SourcedRead = { kind: "missing" };
const UNKNOWN: SourcedRead = { kind: "unknown" };

/** Whether a listed path is the `action.yml` of an action folder. */
const isActionFile = (path: string): boolean =>
  ACTION_FILES.some((name) => path === name || path.endsWith(`${PATH_SEPARATOR}${name}`));

/** The scripts of the root `package.json`: missing for no such file, unknown for one unread. */
function packageScripts(context: ReadContext, readers: DocumentReaders) {
  const text = context.texts.get(MANIFEST_FILE);
  if (text === undefined) {
    return context.project.has(MANIFEST_FILE) ? undefined : new Map<string, string>();
  }
  const read = readers.json.read(text);
  return read.kind === "read" ? packageScriptTexts(read.documents[0]) : undefined;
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
): Promise<StepFiles> {
  const wanted = [MANIFEST_FILE, ...[...context.project].filter(isActionFile)];
  const pending = wanted.filter((path) => isPending(path, context));
  if (pending.length > 0) {
    await readRound({ pending, unknown: [], folders: [] }, context);
  }
  const scripts = packageScripts(context, readers);
  const actions = new Map<string, ActionRead>();
  return {
    readScript,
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
