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
 * `NAME=value` by `echo` is read; any other write to the file may set any name. A folder that a
 * step writes to `$GITHUB_PATH` comes first in PATH in the later steps (search-path.ts).
 */

const ENVIRONMENT_FILE = "GITHUB_ENV";
const PATH_FILE = "GITHUB_PATH";
const PATH_NAME = "PATH";
/** How many PATH values the writes of a job keep; past them PATH is open, so a job stays linear. */
const MAX_PATH_VALUES = 16;
/** The PATH before the job's writes, as a value that adds to it writes it. */
const OLD_PATH = "$PATH";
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

/** What `$GITHUB_ENV` and `$GITHUB_PATH` hold after a step's text, from what they held. */
function environmentAfter(shell: ShellText, prior: PriorShell): PriorShell {
  const { text } = shell;
  const isWritten = text.includes(ENVIRONMENT_FILE) || text.includes(PATH_FILE);
  if (!isWritten || prior.names === undefined) {
    return prior;
  }
  const { invocations } = findInvocations(text);
  const own = new Map<string, LeftName>();
  for (const at of placesOf(text, ENVIRONMENT_FILE)) {
    const written = writtenName(shell, invocations, at);
    if (written === undefined) {
      return OPEN_ENVIRONMENT;
    }
    own.set(written.name, written);
  }
  for (const at of placesOf(text, PATH_FILE)) {
    const before = own.get(PATH_NAME) ?? prior.names.get(PATH_NAME);
    own.set(PATH_NAME, writtenPath(shell, invocations, at, before));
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
