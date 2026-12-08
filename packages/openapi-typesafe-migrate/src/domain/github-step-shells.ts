import type { StepFiles } from "./ci-step-files.js";
import { commandRoles } from "./command-roles.js";
import type { DocumentString, DocumentValue } from "./config-documents.js";
import { runScripts } from "./github-env-scripts.js";
import {
  type JobShells,
  PriorsByValue,
  type ShellText,
  type ShellTextOf,
  type ValuePriors,
} from "./job-shells.js";
import { projectPathFrom } from "./relative-references.js";
import type { Invocation } from "./shell-invocations/found-invocations.js";
import { findInvocations } from "./shell-invocations/invocation-finder.js";
import { type LeftName, PriorNames, type PriorShell } from "./shell-policy/prior-names.js";

/**
 * GitHub Actions runs each step in a shell of its own, but a step that writes `NAME=value` to
 * the file `$GITHUB_ENV` sets NAME for the later steps of its job. A write of one literal
 * `NAME=value` by `echo` is read; any other write to the file may set any name. A folder that a
 * step writes to `$GITHUB_PATH` comes first in PATH in the later steps (search-path.ts). The
 * runner puts the names `$GITHUB_ENV` passes over the workflow's and the job's `env`, and a
 * step's own `env` over them (actions/runner StepsRunner.cs: the global environment, then the
 * step's), so a step reads a passed name, unless its own `env` sets the name.
 */

const ENVIRONMENT_FILE = "GITHUB_ENV";
const PATH_FILE = "GITHUB_PATH";
const PATH_NAME = "PATH";
/** How many PATH values the writes of a job keep; past them PATH is open, so a job stays linear. */
const MAX_PATH_VALUES = 16;
/** The PATH before the job's writes, as a value that adds to it writes it. */
const OLD_PATH = "$PATH";
const ECHO = "echo";
const PROJECT_ROOT = "";
const JOBS_KEY = "jobs";
const STEPS_KEY = "steps";
const RUN_KEY = "run";
const USES_KEY = "uses";
/** How a step names an action in a folder of the project. */
const LOCAL_ACTION_PREFIX = "./";
const ENV_KEY = "env";
/** Stands for any name, which no name of a shell is (a name has no blank). */
const ANY_NAME = " ";
/** A `NAME=value` line, as `$GITHUB_ENV` reads it. */
const ENVIRONMENT_LINE = /^([A-Za-z_][A-Za-z0-9_]*)=(.*)$/s;
/** Characters of a written word whose value the shell computes. */
const EXPANDING = /[$`\\]/;

/**
 * How many project scripts one step reads, nested ones too; past them a script may write any
 * name, so a step whose scripts run each other many times stays linear.
 */
const MAX_SCRIPT_READS = 64;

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
 * The `run` steps of each job and those that run a local action, in order: the values at
 * `jobs.<job>.steps[n].run` and `jobs.<job>.steps[n].uses` (`./.github/actions/setup`).
 */
function jobSteps(values: readonly DocumentString[]): Map<string, DocumentString[]> {
  const jobs = new Map<string, DocumentString[]>();
  for (const value of values) {
    const [top, job, steps, , key] = value.place.head;
    const isLocal = key === USES_KEY && value.value.startsWith(LOCAL_ACTION_PREFIX);
    const isStep = top === JOBS_KEY && steps === STEPS_KEY && (key === RUN_KEY || isLocal);
    if (isStep && typeof job === "string" && value.place.head.length === 5) {
      jobs.set(job, [...(jobs.get(job) ?? []), value]);
    }
  }
  return jobs;
}

/**
 * The one word that an `echo` redirected to the file at `at` writes, and whether a hole of the
 * text is in it; undefined for any other write, which the tool cannot read.
 */
function echoedWord(text: ShellText, invocations: readonly Invocation[], at: number) {
  const writer = invocations.findLast((invocation) => (invocation.words[0]?.start ?? at) <= at);
  const words = writer?.words ?? [];
  const index = commandRoles(words).program ?? words.length;
  const [argument, ...rest] = words.slice(index + 1);
  const isRedirect = (words.at(-1)?.end ?? at) <= at;
  if (words[index]?.value !== ECHO || rest.length > 0 || !isRedirect || argument === undefined) {
    return undefined;
  }
  const isInHole = text.holes.some(
    (hole) => hole.start < argument.end && hole.end > argument.start,
  );
  return { word: argument, isInHole };
}

/** The name and value an `echo NAME=value` to `$GITHUB_ENV` sets; undefined for another write. */
function writtenName(text: ShellText, invocations: readonly Invocation[], at: number) {
  const echoed = echoedWord(text, invocations, at);
  const line = ENVIRONMENT_LINE.exec(echoed?.word.value ?? "");
  if (echoed === undefined || line === null) {
    return undefined;
  }
  const [, name = "", value = ""] = line;
  const isLiteral = !EXPANDING.test(echoed.word.raw) && !echoed.isInHole;
  return { name, values: isLiteral ? [value] : undefined, isWhole: true } satisfies LeftName;
}

/**
 * The PATH after a write to `$GITHUB_PATH`, which adds a folder before the earlier ones: its
 * text as written, which search-path.ts reads (`$PWD/bin`), beside the values PATH had, which
 * stay in it; open for a write the tool cannot read or a folder a hole gives.
 */
function writtenPath(
  text: ShellText,
  invocations: readonly Invocation[],
  at: number,
  before?: LeftName,
): LeftName {
  const echoed = echoedWord(text, invocations, at);
  const earlier = before === undefined ? [] : before.values;
  const isKept = earlier !== undefined && earlier.length < MAX_PATH_VALUES;
  const isRead = echoed !== undefined && !echoed.isInHole && isKept;
  const values = isRead ? [`${echoed.word.value}:${OLD_PATH}`, ...earlier] : undefined;
  // The runner's PATH stays after the folder, unless an earlier write gave a whole value.
  return { name: PATH_NAME, values, isWhole: before?.isWhole === true };
}

/** The offsets in `text` where it names `file`. */
function placesOf(text: string, file: string): number[] {
  const places: number[] = [];
  for (let at = text.indexOf(file); at >= 0; at = text.indexOf(file, at + file.length)) {
    places.push(at);
  }
  return places;
}

/** A part of a text, from `from` up to `until`. */
interface TextPart {
  readonly from: number;
  readonly until: number;
}

const isInPart = (at: number, { from, until }: TextPart): boolean => at >= from && at < until;

/** What `$GITHUB_ENV` and `$GITHUB_PATH` hold after the writes of a part of a text. */
function writesAfter(shell: ShellText, invocations: readonly Invocation[], prior: PriorShell) {
  return (part: TextPart): PriorShell => {
    const { text } = shell;
    if (prior.names === undefined) {
      return prior;
    }
    const own = new Map<string, LeftName>();
    for (const at of placesOf(text, ENVIRONMENT_FILE).filter((one) => isInPart(one, part))) {
      const written = writtenName(shell, invocations, at);
      if (written === undefined) {
        return OPEN_ENVIRONMENT;
      }
      own.set(written.name, written);
    }
    for (const at of placesOf(text, PATH_FILE).filter((one) => isInPart(one, part))) {
      const before = own.get(PATH_NAME) ?? prior.names.get(PATH_NAME);
      own.set(PATH_NAME, writtenPath(shell, invocations, at, before));
    }
    return own.size === 0
      ? prior
      : { names: PriorNames.after(own, prior.names), isFolderChanged: false };
  };
}

/** How the scripts a step runs are read, and how many reads its job has left. */
interface ScriptReads {
  readonly read: StepFiles | undefined;
  left: number;
}

/**
 * What `$GITHUB_ENV` and `$GITHUB_PATH` hold after a step's text, from what they held: its own
 * writes, and those of the project scripts it runs, in order (github-env-scripts.ts).
 */
function environmentAfter(shell: ShellText, prior: PriorShell, reads: ScriptReads): PriorShell {
  const { text } = shell;
  const isWritten = text.includes(ENVIRONMENT_FILE) || text.includes(PATH_FILE);
  if (prior.names === undefined || (!isWritten && reads.read === undefined)) {
    return prior;
  }
  const { invocations } = findInvocations(text);
  const scripts = reads.read === undefined ? [] : runScripts(invocations, reads.read);
  let state = prior;
  let from = 0;
  for (const script of scripts) {
    state = writesAfter(shell, invocations, state)({ from, until: script.at });
    reads.left -= 1;
    const isRead = reads.left >= 0 && state.names !== undefined && script.text !== undefined;
    state = isRead
      ? environmentAfter({ text: script.text ?? "", holes: [] }, state, reads)
      : OPEN_ENVIRONMENT;
    from = script.at;
  }
  return writesAfter(shell, invocations, state)({ from, until: Number.POSITIVE_INFINITY });
}

/**
 * What the environment files hold after a step that runs a local action: the writes of the
 * `run` steps of a composite action, in order; any name for an action the tool cannot read.
 */
function actionAfter(step: DocumentString, prior: PriorShell, reads: ScriptReads): PriorShell {
  const folder = projectPathFrom(PROJECT_ROOT, step.value);
  const action = folder === undefined ? undefined : reads.read?.localAction(folder);
  if (action === undefined || action.kind === "unknown") {
    return OPEN_ENVIRONMENT;
  }
  const runs = action.kind === "read" ? action.runs : [];
  return runs.reduce((state, text) => environmentAfter({ text, holes: [] }, state, reads), prior);
}

/** An environment file that holds what the tool cannot read: any name may be set. */
const OPEN_ENVIRONMENT: PriorShell = { names: undefined, isFolderChanged: false, isSure: false };
const EMPTY: PriorShell = { names: PriorNames.after(new Map()), isFolderChanged: false };

/** The steps of GitHub Actions jobs, which pass names on through `$GITHUB_ENV`. */
export const GITHUB_STEP_SHELLS: JobShells = {
  priorsOf: (values, shellTextOf: ShellTextOf, _readFile, stepFiles): ValuePriors => {
    const priors = new PriorsByValue();
    const strings = values.filter((value): value is DocumentString => value.kind === "scalar");
    const own = stepEnvironments(values);
    for (const steps of jobSteps(strings).values()) {
      let prior = EMPTY;
      for (const step of steps) {
        const reads = { read: stepFiles, left: MAX_SCRIPT_READS };
        if (step.place.key === USES_KEY) {
          prior = actionAfter(step, prior, reads);
          continue;
        }
        priors.add(step, stepStart(prior, step, own));
        prior = environmentAfter(shellTextOf(step), prior, reads);
      }
    }
    return priors.found();
  },
};
