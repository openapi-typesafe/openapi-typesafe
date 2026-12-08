import {
  isMap,
  isScalar,
  mapsAt,
  type TreeNode,
  textEntries,
  valuesAt,
} from "./config-documents.js";
import type { CallableScripts } from "./package-script-calls.js";
import type { ProgramFolders } from "./shell-policy/search-path.js";
import type { SourcedRead } from "./shell-policy/sourced-scripts.js";

/**
 * The project files that a CI step runs besides shell scripts: a script of the project's
 * `package.json` (`npm run setup`), and a local action (`uses: ./.github/actions/setup`). What
 * they write to `$GITHUB_ENV` reaches the later steps (github-step-shells.ts).
 */

/**
 * A `run` step of a composite action: its text, and its `working-directory` as written, which
 * is read from the workspace's root, as the caller's steps are.
 */
export interface ActionRun {
  readonly text: string;
  readonly directory: string | undefined;
}

/** What a local action runs: the `run` steps of a composite action, in order. */
export type ActionRead =
  | { readonly kind: "read"; readonly runs: readonly ActionRun[] }
  | { readonly kind: "missing" }
  | { readonly kind: "unknown" };

/** The scripts of one `package.json`, as a package manager in its folder reads them. */
export interface FolderPackage {
  /**
   * The script names a manager may run (package-script-calls.ts): the manifest's own, and
   * those of every manifest for a call across the workspace.
   */
  readonly scripts: CallableScripts;
  /** The text of a script of the manifest; missing where it has none. */
  readonly script: (name: string) => SourcedRead;
}

/** The project files a step may run, as the plan read them. */
export interface StepFiles {
  /** A shell script of the project, by its path; undefined where the plan did not read it. */
  readonly readScript: (path: string) => SourcedRead | undefined;
  /**
   * The `package.json` a package manager reads in a project folder (`""` for the root): the
   * nearest one at or above it. Undefined where it or the root manifest is not read, so any
   * manager call there may run any script.
   */
  readonly packageIn: (folder: string) => FolderPackage | undefined;
  /** What the local action in a project folder runs. */
  readonly localAction: (folder: string) => ActionRead;
  /** The project's files a bare generator name may run (search-path.ts). */
  readonly programs?: ProgramFolders | undefined;
}

const SCRIPTS_FIELD = "scripts";
const RUNS_KEY = "runs";
const USING_KEY = "using";
const STEPS_KEY = "steps";
const RUN_KEY = "run";
const DIRECTORY_KEY = "working-directory";
const USES_KEY = "uses";
const COMPOSITE = "composite";
const LOCAL_PREFIX = "./";
const UNKNOWN: ActionRead = { kind: "unknown" };

/** The scripts of a `package.json`, by name. */
export function packageScriptTexts(manifest: TreeNode | undefined): Map<string, string> {
  if (manifest === undefined || !isMap(manifest)) {
    return new Map();
  }
  const entries = valuesAt(manifest, SCRIPTS_FIELD).filter(isMap).flatMap(textEntries);
  return new Map(
    entries.flatMap(({ key, value }) => (isScalar(value) ? [[key.value, value.value]] : [])),
  );
}

/** The scalar text under `key` of a map, or undefined. */
function scalarAt(node: TreeNode, key: string): string | undefined {
  const [value] = isMap(node) ? valuesAt(node, key) : [];
  return value !== undefined && isScalar(value) ? value.value : undefined;
}

/**
 * What an action's `action.yml` runs: the `run` texts of a composite action. Any other action
 * (JavaScript, Docker), or a step that runs another local action, may write any name.
 */
export function actionRuns(document: TreeNode | undefined): ActionRead {
  const [runs] = document !== undefined && isMap(document) ? mapsAt(document, RUNS_KEY) : [];
  if (runs === undefined || scalarAt(runs, USING_KEY) !== COMPOSITE) {
    return UNKNOWN;
  }
  const steps = valuesAt(runs, STEPS_KEY).flatMap((list) =>
    list.kind === "list" ? list.items : [],
  );
  if (steps.some((step) => scalarAt(step, USES_KEY)?.startsWith(LOCAL_PREFIX) === true)) {
    return UNKNOWN;
  }
  const found = steps.flatMap((step): ActionRun[] => {
    const text = scalarAt(step, RUN_KEY);
    return text === undefined ? [] : [{ text, directory: scalarAt(step, DIRECTORY_KEY) }];
  });
  return { kind: "read", runs: found };
}
