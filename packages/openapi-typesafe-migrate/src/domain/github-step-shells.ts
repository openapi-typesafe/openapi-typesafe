import type { DocumentString, DocumentValue } from "./config-documents.js";
import type { DocumentPlace } from "./config-tree.js";
import {
  applyOps,
  type EnvOp,
  type EnvReads,
  type StepOutputs,
  textOps,
} from "./github-env-ops.js";
import { ANY_INPUT, officialActionWrites } from "./github-official-actions.js";
import { outputPrefix } from "./github-step-outputs.js";
import { type JobShells, PriorsByValue, type ShellTextOf, type ValuePriors } from "./job-shells.js";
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
const WITH_KEY = "with";
const ID_KEY = "id";
/** A step `id` that an expression can name: no expression or blank in it. */
const STEP_ID_RE = /^[A-Za-z_][\w-]*$/;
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
  if (hidden === undefined) {
    return prior;
  }
  // After code that may set any name, the step's own `env` still sets its names.
  const names = prior.names ?? PriorNames.afterRule(ANY_NAME_RULE);
  return { ...prior, names: PriorNames.without(names, hidden) };
}

const ANY_NAME_RULE = (_name: string): boolean => true;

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
function actionAfter(step: DocumentString, prior: PriorShell, reads: EnvReads, inputs: Inputs) {
  if (!step.value.startsWith(LOCAL_ACTION_PREFIX)) {
    const written = officialActionWrites(step.value, inputs.get(stepKeyOf(step)) ?? NO_INPUTS);
    return written === undefined
      ? OPEN_ENVIRONMENT
      : applyOps([{ kind: "rule", written }], prior, reads);
  }
  const folder = projectPathFrom(PROJECT_ROOT, step.value);
  const action = folder === undefined ? undefined : reads.files?.localAction(folder);
  if (action === undefined || action.kind === "unknown") {
    return OPEN_ENVIRONMENT;
  }
  const runs = action.kind === "read" ? action.runs : [];
  const ops = runs.flatMap((run): EnvOp[] =>
    run.kind === "action"
      ? [{ kind: "rule", written: run.written }]
      : textOps({ text: run.text, holes: [] }, reads, actionStepFolder(run.directory)),
  );
  return applyOps(ops, prior, reads);
}

const NO_INPUTS: ReadonlyMap<string, string | undefined> = new Map();
/** The inputs of the steps by their place, each by its name. */
type Inputs = ReadonlyMap<string, ReadonlyMap<string, string | undefined>>;

/** The place key of a step value (`jobs.<job>.steps[n].uses`). */
const stepKeyOf = (step: DocumentString): string => {
  const [, job, , index] = step.place.head;
  return stepKey(String(job), Number(index));
};

/**
 * The input of a step a value is in (`jobs.<job>.steps[n].with.<input>`, or deeper in a list or
 * a map), and its value: its text, `""` for none (`run_install:`), undefined for a list or map.
 */
function inputOf(value: DocumentValue): { name: string | number; value: string | undefined } {
  let input = value.place;
  for (let place: DocumentPlace | undefined = value.place; place; place = place.parent) {
    // The step's own `with` is the topmost one above the value.
    input = place.parent?.key === WITH_KEY ? place : input;
  }
  if (input !== value.place || input.key === WITH_KEY) {
    return { name: input.key === WITH_KEY ? ANY_INPUT : input.key, value: undefined };
  }
  const text = value.kind === "scalar" ? value.value : value.kind === "empty" ? "" : undefined;
  return { name: input.key, value: text };
}

/** The outputs of each step with a plain `id` (`jobs.<job>.steps[n].id`), by its place. */
function stepOutputs(values: readonly DocumentString[]): ReadonlyMap<string, StepOutputs> {
  const found = new Map<string, StepOutputs>();
  for (const value of values) {
    const [top, , list, , key] = value.place.head;
    const isId = top === JOBS_KEY && list === STEPS_KEY && key === ID_KEY;
    if (isId && value.place.head.length === 5 && STEP_ID_RE.test(value.value)) {
      found.set(stepKeyOf(value), { prefix: outputPrefix(value.value) });
    }
  }
  return found;
}

/** The inputs of each step (`jobs.<job>.steps[n].with.<input>`), by the step's place. */
function stepInputs(values: readonly DocumentValue[]) {
  const steps = new Map<string, Map<string, string | undefined>>();
  for (const value of values) {
    const [top, job, list, index, key] = value.place.head;
    const isInput = top === JOBS_KEY && list === STEPS_KEY && key === WITH_KEY;
    if (isInput && typeof job === "string" && typeof index === "number") {
      const inputs = steps.get(stepKey(job, index)) ?? new Map<string, string | undefined>();
      steps.set(stepKey(job, index), inputs);
      const input = inputOf(value);
      inputs.set(String(input.name), input.value);
    }
  }
  return steps;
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

/** What the ops of a `run` step are read with. */
interface StepReads {
  readonly shellTextOf: ShellTextOf;
  readonly reads: EnvReads;
  readonly folderOf: (step: DocumentString) => string | undefined;
  readonly outputs: ReadonlyMap<string, StepOutputs>;
}

/** A step with no `id`: no later step names its outputs. */
const NO_ID: StepOutputs = { prefix: undefined };

/** The ops of a `run` step: its writes to the environment files and its outputs. */
const stepOps = (step: DocumentString, read: StepReads): EnvOp[] =>
  textOps(
    read.shellTextOf(step),
    read.reads,
    read.folderOf(step),
    read.outputs.get(stepKeyOf(step)) ?? NO_ID,
  );

/** The steps of GitHub Actions jobs, which pass names on through `$GITHUB_ENV`. */
export const GITHUB_STEP_SHELLS: JobShells = {
  priorsOf: (values, shellTextOf, _readFile, stepFiles): ValuePriors => {
    const priors = new PriorsByValue();
    const strings = values.filter((value): value is DocumentString => value.kind === "scalar");
    const own = stepEnvironments(values);
    const inputs = stepInputs(values);
    const reads: EnvReads = { files: stepFiles, ops: new Map() };
    const folderOf = stepFolders(strings);
    const outputs = stepOutputs(strings);
    for (const steps of jobSteps(strings).values()) {
      let prior = EMPTY;
      for (const step of steps) {
        if (step.place.key === USES_KEY) {
          prior = actionAfter(step, prior, reads, inputs);
          continue;
        }
        priors.add(step, stepStart(prior, step, own));
        prior =
          prior.names === undefined
            ? prior
            : applyOps(stepOps(step, { shellTextOf, reads, folderOf, outputs }), prior, reads);
      }
    }
    return priors.found();
  },
};
