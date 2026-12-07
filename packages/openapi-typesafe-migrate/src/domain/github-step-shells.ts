import { commandRoles } from "./command-roles.js";
import type { DocumentString } from "./config-documents.js";
import {
  type JobShells,
  PriorsByValue,
  priorsAlong,
  type ShellText,
  type ShellTextOf,
  type ValuePriors,
} from "./job-shells.js";
import type { Invocation } from "./shell-invocations/found-invocations.js";
import { findInvocations } from "./shell-invocations/invocation-finder.js";
import { type LeftName, PriorNames, type PriorShell } from "./shell-policy/prior-names.js";

/**
 * GitHub Actions runs each step in a shell of its own, but a step that writes `NAME=value` to
 * the file `$GITHUB_ENV` sets NAME for the later steps of its job. A write of one literal
 * `NAME=value` by `echo` is read; any other write to the file may set any name.
 */

const ENVIRONMENT_FILE = "GITHUB_ENV";
const ECHO = "echo";
const JOBS_KEY = "jobs";
const STEPS_KEY = "steps";
const RUN_KEY = "run";
/** A `NAME=value` line, as `$GITHUB_ENV` reads it. */
const ENVIRONMENT_LINE = /^([A-Za-z_][A-Za-z0-9_]*)=(.*)$/s;
/** Characters of a written word whose value the shell computes. */
const EXPANDING = /[$`\\]/;

/** The `run` steps of each job, in order: the values at `jobs.<job>.steps[n].run`. */
function jobSteps(values: readonly DocumentString[]): Map<string, DocumentString[]> {
  const jobs = new Map<string, DocumentString[]>();
  for (const value of values) {
    const [top, job, steps, , key] = value.place.head;
    const isStep = top === JOBS_KEY && steps === STEPS_KEY && key === RUN_KEY;
    if (isStep && typeof job === "string" && value.place.head.length === 5) {
      jobs.set(job, [...(jobs.get(job) ?? []), value]);
    }
  }
  return jobs;
}

/**
 * The name and value one write to the file at `at` sets: an `echo` of one `NAME=value` word,
 * redirected to the file. Undefined for any other write, which the tool cannot read.
 */
function writtenName(text: ShellText, invocations: readonly Invocation[], at: number) {
  const writer = invocations.findLast((invocation) => (invocation.words[0]?.start ?? at) <= at);
  const words = writer?.words ?? [];
  const index = commandRoles(words).program ?? words.length;
  const [argument, ...rest] = words.slice(index + 1);
  const isRedirect = (words.at(-1)?.end ?? at) <= at;
  const line = ENVIRONMENT_LINE.exec(argument?.value ?? "");
  if (words[index]?.value !== ECHO || rest.length > 0 || !isRedirect || line === null) {
    return undefined;
  }
  const [, name = "", value = ""] = line;
  const isInHole = text.holes.some(
    (hole) => hole.start < (argument?.end ?? 0) && hole.end > (argument?.start ?? 0),
  );
  const isLiteral = !EXPANDING.test(argument?.raw ?? "") && !isInHole;
  return { name, values: isLiteral ? [value] : undefined, isWhole: true } satisfies LeftName;
}

/** What `$GITHUB_ENV` holds after a step's text, from what it held before. */
function environmentAfter(shell: ShellText, prior: PriorShell): PriorShell {
  const { text } = shell;
  if (!text.includes(ENVIRONMENT_FILE) || prior.names === undefined) {
    return prior;
  }
  const { invocations } = findInvocations(text);
  const own = new Map<string, LeftName>();
  for (let at = text.indexOf(ENVIRONMENT_FILE); at >= 0; ) {
    const written = writtenName(shell, invocations, at);
    if (written === undefined) {
      return OPEN_ENVIRONMENT;
    }
    own.set(written.name, written);
    at = text.indexOf(ENVIRONMENT_FILE, at + ENVIRONMENT_FILE.length);
  }
  return { names: PriorNames.after(own, prior.names), isFolderChanged: false, isSure: false };
}

/** An environment file that holds what the tool cannot read: any name may be set. */
const OPEN_ENVIRONMENT: PriorShell = { names: undefined, isFolderChanged: false, isSure: false };
const EMPTY: PriorShell = { names: PriorNames.after(new Map()), isFolderChanged: false };

/** The steps of GitHub Actions jobs, which pass names on through `$GITHUB_ENV`. */
export const GITHUB_STEP_SHELLS: JobShells = {
  priorsOf: (values, shellTextOf: ShellTextOf): ValuePriors => {
    const priors = new PriorsByValue();
    const strings = values.filter((value): value is DocumentString => value.kind === "scalar");
    const after = (value: DocumentString, prior: PriorShell | undefined) =>
      environmentAfter(shellTextOf(value), prior ?? EMPTY);
    for (const steps of jobSteps(strings).values()) {
      priorsAlong(steps, EMPTY, after, priors);
    }
    return priors.found();
  },
};
