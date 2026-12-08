import { isQuietAction } from "./ci-step-files.js";
import type { DocumentString, DocumentValue } from "./config-documents.js";
import { applyOps, type EnvReads, textOps } from "./github-env-ops.js";
import { type JobShells, PriorsByValue, type ValuePriors } from "./job-shells.js";
import { projectPathFrom } from "./relative-references.js";
import { pathText } from "./shell-invocations/path-tree.js";
import { PriorNames, type PriorShell } from "./shell-policy/prior-names.js";
import { workflowDirectories } from "./workflow-directories.js";

/**
 * GitHub Actions runs each step in a shell of its own, but a step that writes `NAME=value` to
 * the file `$GITHUB_ENV` sets NAME for the later steps of its job. A write of one literal
 * `NAME=value` by `echo` is read; any other write to the file may set any name. A folder that a
 * step writes to `$GITHUB_PATH` comes first in PATH in the later steps (search-path.ts). The
 * runner puts the names `$GITHUB_ENV` passes over the workflow's and the job's `env`, and a
 * step's own `env` over them (actions/runner StepsRunner.cs: the global environment, then the
 * step's), so a step reads a passed name, unless its own `env` sets the name. What a step's
 * text and the scripts it runs write is read by github-env-ops.ts.
 */

const PROJECT_ROOT = "";
/** The folder the project is checked out to, which workflow-directories.ts reads paths from. */
const WORKSPACE = "/github/workspace";
const WORKSPACE_PREFIX = `${WORKSPACE}/`;
const JOBS_KEY = "jobs";
const STEPS_KEY = "steps";
const RUN_KEY = "run";
const USES_KEY = "uses";
/** How a step names an action in a folder of the project. */
const LOCAL_ACTION_PREFIX = "./";
const ENV_KEY = "env";
/** Stands for any name, which no name of a shell is (a name has no blank). */
const ANY_NAME = " ";
/** A folder with an expansion, an expression, a glob, a tilde or an absolute path. */
const NOT_PLAIN_FOLDER_RE = /^\/|[$`*?[\]{}~\\]/;
const TRAILING_SEPARATOR_RE = /\/$/;

/** A step's place: its job and its index. */
const stepKey = (job: string, index: number): string => JSON.stringify([job, index]);

/** The names that the own `env` of each step sets (`jobs.<job>.steps[n].env.<NAME>`). */
function stepEnvironments(values: readonly DocumentValue[]): Map<string, Set<string>> {
  const steps = new Map<string, Set<string>>();
  for (const value of values) {
    const [top, job, list, index, key] = value.place.head;
    const isEnv = top === JOBS_KEY && list === STEPS_KEY && key === ENV_KEY;
    // An `env` that one expression gives (`env: ${{ fromJSON(…) }}`) may set any name.
    const name = value.place.parent?.key === ENV_KEY ? String(value.place.key) : ANY_NAME;
    if (isEnv && typeof job === "string" && typeof index === "number") {
      const names = steps.get(stepKey(job, index)) ?? new Set<string>();
      steps.set(stepKey(job, index), names);
      names.add(name);
    }
  }
  return steps;
}

/** What a step starts with: what `$GITHUB_ENV` passed it, but the names its own `env` sets. */
function stepStart(prior: PriorShell, step: DocumentString, own: StepEnvironments): PriorShell {
  const [, job, , index] = step.place.head;
  const hidden = own.get(stepKey(String(job), Number(index)));
  if (hidden?.has(ANY_NAME) === true) {
    return OPEN_ENVIRONMENT;
  }
  return hidden === undefined || prior.names === undefined
    ? prior
    : { ...prior, names: PriorNames.without(prior.names, hidden) };
}

type StepEnvironments = ReadonlyMap<string, ReadonlySet<string>>;

/**
 * The `run` steps of each job and those that run an action, in order: the values at
 * `jobs.<job>.steps[n].run` and `jobs.<job>.steps[n].uses` (`./.github/actions/setup`).
 */
function jobSteps(values: readonly DocumentString[]): Map<string, DocumentString[]> {
  const jobs = new Map<string, DocumentString[]>();
  for (const value of values) {
    const [top, job, steps, , key] = value.place.head;
    const isStep = top === JOBS_KEY && steps === STEPS_KEY && (key === RUN_KEY || key === USES_KEY);
    if (isStep && typeof job === "string" && value.place.head.length === 5) {
      jobs.set(job, [...(jobs.get(job) ?? []), value]);
    }
  }
  return jobs;
}

/**
 * What the environment files hold after a step that runs an action: the writes of the `run`
 * steps of a local composite action, in order; nothing new after a quiet remote action
 * (ci-step-files.ts); any name for an action the tool cannot read, as any other remote one.
 */
function actionAfter(step: DocumentString, prior: PriorShell, reads: EnvReads): PriorShell {
  if (!step.value.startsWith(LOCAL_ACTION_PREFIX)) {
    return isQuietAction(step.value) ? prior : OPEN_ENVIRONMENT;
  }
  const folder = projectPathFrom(PROJECT_ROOT, step.value);
  const action = folder === undefined ? undefined : reads.files?.localAction(folder);
  if (action === undefined || action.kind === "unknown") {
    return OPEN_ENVIRONMENT;
  }
  const runs = action.kind === "read" ? action.runs : [];
  const ops = runs.flatMap(({ text, directory }) =>
    textOps({ text, holes: [] }, reads, actionStepFolder(directory)),
  );
  return applyOps(ops, prior, reads);
}

/**
 * The project folder a `run` step of a composite action runs in: its plain relative
 * `working-directory`, the root without one; undefined for any other (an expression, an
 * absolute path), which the tool does not know.
 */
function actionStepFolder(directory: string | undefined): string | undefined {
  if (directory === undefined) {
    return PROJECT_ROOT;
  }
  if (NOT_PLAIN_FOLDER_RE.test(directory)) {
    return undefined;
  }
  return projectPathFrom(PROJECT_ROOT, `${directory}/`)?.replace(TRAILING_SEPARATOR_RE, "");
}

/**
 * The project folder each step runs in: its `working-directory`, its job's or the workflow's
 * default (workflow-directories.ts), the root without one; undefined for one outside the
 * workspace or with an expression.
 */
function stepFolders(strings: readonly DocumentString[]) {
  const directories = workflowDirectories(strings);
  return (step: DocumentString): string | undefined => {
    const node = directories.of(step);
    const path = node === undefined ? undefined : pathText(node);
    if (path === WORKSPACE) {
      return PROJECT_ROOT;
    }
    return path?.startsWith(WORKSPACE_PREFIX) === true
      ? path.slice(WORKSPACE_PREFIX.length)
      : undefined;
  };
}

/** An environment file that holds what the tool cannot read: any name may be set. */
const OPEN_ENVIRONMENT: PriorShell = { names: undefined, isFolderChanged: false, isSure: false };
const EMPTY: PriorShell = { names: PriorNames.after(new Map()), isFolderChanged: false };

/** The steps of GitHub Actions jobs, which pass names on through `$GITHUB_ENV`. */
export const GITHUB_STEP_SHELLS: JobShells = {
  priorsOf: (values, shellTextOf, _readFile, stepFiles): ValuePriors => {
    const priors = new PriorsByValue();
    const strings = values.filter((value): value is DocumentString => value.kind === "scalar");
    const own = stepEnvironments(values);
    const reads: EnvReads = { files: stepFiles, ops: new Map() };
    const folderOf = stepFolders(strings);
    for (const steps of jobSteps(strings).values()) {
      let prior = EMPTY;
      for (const step of steps) {
        if (step.place.key === USES_KEY) {
          prior = actionAfter(step, prior, reads);
          continue;
        }
        priors.add(step, stepStart(prior, step, own));
        prior =
          prior.names === undefined
            ? prior
            : applyOps(textOps(shellTextOf(step), reads, folderOf(step)), prior, reads);
      }
    }
    return priors.found();
  },
};
