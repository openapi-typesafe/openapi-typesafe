import {
  documentStrings,
  isMap,
  isScalar,
  mapsAt,
  type TreeNode,
  textEntries,
  valuesAt,
} from "./config-documents.js";
import { ANY_INPUT, officialActionWrites } from "./github-official-actions.js";
import type { MakefileRecipes } from "./make-step-recipes.js";
import type { CallableScripts } from "./package-script-calls.js";
import type { ProgramFolders } from "./shell-policy/search-path.js";
import type { SourcedRead } from "./shell-policy/sourced-scripts.js";

/**
 * The project files that a CI step runs besides shell scripts: a script of the project's
 * `package.json` (`npm run setup`), and a local action (`uses: ./.github/actions/setup`). What
 * they write to `$GITHUB_ENV` reaches the later steps (github-step-shells.ts).
 */

/**
 * A step of a composite action: a `run` step, its text and its `working-directory` as written,
 * which is read from the workspace's root, as the caller's steps are; or an official remote
 * action, with the names it writes.
 */
export type ActionRun =
  | { readonly kind: "run"; readonly text: string; readonly directory: string | undefined }
  | { readonly kind: "action"; readonly written: (name: string) => boolean };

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
  /**
   * The Makefile `make` reads in a project folder (`GNUmakefile`, `makefile`, `Makefile`, the
   * first there is); missing with none. Without it, any `make` may write any name.
   */
  readonly makefileIn?: (folder: string) => MakefileRead;
  /**
   * The packages of the workspace that have a script of a name, each with its folder, which a
   * call across the workspace runs; undefined where a manifest is not read.
   */
  readonly workspaceScripts?: (name: string) => readonly WorkspaceScript[] | undefined;
  /**
   * The tasks the project's `turbo.json` files make a task depend on (`dependsOn`), which
   * `turbo run` runs too; undefined where one is not read.
   */
  readonly turboTasks?: TurboTasks | undefined;
  /** The scripts each call across the workspace runs, kept for the next step that makes it. */
  readonly workspaceRuns?: Map<string, readonly WorkspaceRun[]>;
}

/** The Makefile make reads in a folder: its recipes, none, or one the tool cannot read. */
export type MakefileRead =
  | { readonly kind: "read"; readonly recipes: MakefileRecipes }
  | { readonly kind: "missing" }
  | { readonly kind: "unknown" };

/**
 * The tasks `turbo run` runs with any task, and whether one of them runs in other packages than
 * the task's own (`^build` in the packages it depends on, `web#build` in `web`).
 */
export interface TurboTasks {
  readonly names: ReadonlySet<string>;
  readonly isElsewhere: boolean;
}

/** A script a call across the workspace runs: its text (undefined: unknown), and its folder. */
export interface WorkspaceRun {
  readonly text: string | undefined;
  readonly folder: string | undefined;
}

/** A package of the workspace: its folder, its name, and its scripts. */
export interface WorkspaceScript {
  readonly folder: string;
  readonly name: string | undefined;
  readonly scripts: FolderPackage;
}

const SCRIPTS_FIELD = "scripts";
const NAME_FIELD = "name";
const RUNS_KEY = "runs";
const USING_KEY = "using";
const STEPS_KEY = "steps";
const RUN_KEY = "run";
const DIRECTORY_KEY = "working-directory";
const USES_KEY = "uses";
const COMPOSITE = "composite";
const LOCAL_PREFIX = "./";
const WITH_KEY = "with";
const UNKNOWN: ActionRead = { kind: "unknown" };

/** The inputs of a step (`with:`), each its scalar value or undefined for a list or a map. */
function stepInputs(step: TreeNode): Map<string, string | undefined> {
  const [inputs] = isMap(step) ? valuesAt(step, WITH_KEY) : [];
  if (inputs !== undefined && !isMap(inputs)) {
    // One expression gives every input (`with: ${{ fromJSON(x) }}`).
    return new Map([[ANY_INPUT, undefined]]);
  }
  const entries = inputs === undefined ? [] : textEntries(inputs);
  return new Map(
    entries.map(({ key, value }) => [key.value, isScalar(value) ? value.value : undefined]),
  );
}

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

/** The lists of tasks that turbo runs with a task: before it, or beside it (turbo docs). */
const TASK_LIST_KEYS: ReadonlySet<string | number | undefined> = new Set(["dependsOn", "with"]);
/** `^build` names the `build` task of the packages a package depends on. */
const UPSTREAM_RE = /^\^/;
/** `web#build` names the `build` task of the package `web`. */
const PACKAGE_TASK = "#";

/**
 * The task names a `turbo.json` makes a task run with (its `dependsOn` and `with` lists), each
 * with whether it runs in other packages.
 */
export function turboDependencies(document: TreeNode | undefined) {
  return documentStrings(document === undefined ? [] : [document])
    .filter(({ place }) => TASK_LIST_KEYS.has(place.parent?.key))
    .map(({ value }) => ({
      name: value.replace(UPSTREAM_RE, "").split(PACKAGE_TASK).at(-1) ?? "",
      isElsewhere: UPSTREAM_RE.test(value) || value.includes(PACKAGE_TASK),
    }));
}

/** The `name` of a `package.json`, which a filter (`turbo --filter=web`) selects it by. */
export function packageName(manifest: TreeNode | undefined): string | undefined {
  return manifest === undefined ? undefined : scalarAt(manifest, NAME_FIELD);
}

/** The scalar text under `key` of a map, or undefined. */
function scalarAt(node: TreeNode, key: string): string | undefined {
  const [value] = isMap(node) ? valuesAt(node, key) : [];
  return value !== undefined && isScalar(value) ? value.value : undefined;
}

/**
 * What an action's `action.yml` runs: the `run` texts of a composite action, and the names its
 * official remote actions write (github-official-actions.ts). Any other action (JavaScript,
 * Docker), or a step that runs another action, local or remote, may write any name.
 */
export function actionRuns(document: TreeNode | undefined): ActionRead {
  const [runs] = document !== undefined && isMap(document) ? mapsAt(document, RUNS_KEY) : [];
  if (runs === undefined || scalarAt(runs, USING_KEY) !== COMPOSITE) {
    return UNKNOWN;
  }
  const steps = valuesAt(runs, STEPS_KEY).flatMap((list) =>
    list.kind === "list" ? list.items : [],
  );
  const found = steps.map((step): ActionRun | undefined => {
    const uses = scalarAt(step, USES_KEY);
    if (uses !== undefined) {
      const written = uses.startsWith(LOCAL_PREFIX)
        ? undefined
        : officialActionWrites(uses, stepInputs(step));
      return written === undefined ? undefined : { kind: "action", written };
    }
    const text = scalarAt(step, RUN_KEY);
    return text === undefined
      ? NO_RUN
      : { kind: "run", text, directory: scalarAt(step, DIRECTORY_KEY) };
  });
  const isRead = (run: ActionRun | undefined): run is ActionRun => run !== undefined;
  return found.every(isRead)
    ? { kind: "read", runs: found.filter((run) => run !== NO_RUN) }
    : UNKNOWN;
}

/** A step of a composite action that writes nothing (no `run`, no `uses`). */
const NO_RUN: ActionRun = { kind: "action", written: () => false };
