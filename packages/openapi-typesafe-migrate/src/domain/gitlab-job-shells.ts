import type { DocumentString, DocumentValue } from "./config-documents.js";
import {
  type JobShells,
  PriorsByValue,
  priorsAlong,
  type ShellTextOf,
  UNKNOWN_PRIOR,
  type ValuePriors,
} from "./job-shells.js";
import type { ProgramFolders } from "./shell-policy/search-path.js";
import { type PriorShell, priorShellAfter } from "./shell-policy/shell-effects.js";

/**
 * GitLab CI runs a job's `before_script` and then its `script` in one shell, and its
 * `after_script` in another. A job without its own `before_script` takes it from the jobs it
 * `extends`, the last of them first, and else from `default` (or the old top-level key),
 * unless its `inherit: default` is `false` or a list without `before_script`.
 */

const BEFORE_KEY = "before_script";
const SCRIPT_KEY = "script";
const AFTER_KEY = "after_script";
const EXTENDS_KEY = "extends";
const DEFAULT_KEY = "default";
const INHERIT_KEY = "inherit";
const FALSE = "false";
const NEEDS_KEY = "needs";
const DEPENDENCIES_KEY = "dependencies";
const ARTIFACTS_KEY = "artifacts";
const REPORTS_KEY = "reports";
const DOTENV_KEY = "dotenv";
/** Where the old top-level `before_script` stands for `default: before_script`. */
const TOP_LEVEL = "";

/** The values of one job (or `default`, or the top level), by the key below the job. */
type JobValues = Map<string, DocumentValue[]>;

/** The values of each job, by its name; the top-level keys are the job `""`. */
function jobValues(values: readonly DocumentValue[]): Map<string, JobValues> {
  const jobs = new Map<string, JobValues>();
  for (const value of values) {
    const [first, second] = value.place.head;
    const isTop = first === BEFORE_KEY || first === AFTER_KEY || first === SCRIPT_KEY;
    const job = isTop ? TOP_LEVEL : first;
    const key = isTop ? first : second;
    if (typeof job !== "string" || typeof key !== "string") {
      continue;
    }
    const keys = jobs.get(job) ?? new Map<string, DocumentValue[]>();
    jobs.set(job, keys);
    keys.set(key, [...(keys.get(key) ?? []), value]);
  }
  return jobs;
}

/** The names of the jobs whose `artifacts: reports: dotenv` pass variables to later jobs. */
function dotenvJobs(values: readonly DocumentValue[]): Set<string> {
  const jobs = new Set<string>();
  for (const { place } of values) {
    const [job, artifacts, reports, dotenv] = place.head;
    const isDotenv =
      artifacts === ARTIFACTS_KEY && reports === REPORTS_KEY && dotenv === DOTENV_KEY;
    if (isDotenv && typeof job === "string") {
      jobs.add(job);
    }
  }
  return jobs;
}

/** The texts of a job's own key, as the scalars below it. */
const textsAt = (keys: JobValues, key: string): string[] =>
  (keys.get(key) ?? []).flatMap((value) => (value.kind === "scalar" ? [value.value] : []));

/** How the jobs of one file are read: their values, and the `before_script` each one runs. */
class JobReading {
  private readonly jobs: Map<string, JobValues>;
  private readonly dotenv: Set<string>;
  private readonly after: (value: DocumentString, prior: PriorShell | undefined) => PriorShell;
  readonly priors = new PriorsByValue();
  /** What each job's own `before_script` leaves, read once for all the jobs that run it. */
  private readonly befores = new Map<string, PriorShell | undefined>();

  constructor(
    values: readonly DocumentValue[],
    shellTextOf: ShellTextOf,
    programs: ProgramFolders | undefined,
  ) {
    this.jobs = jobValues(values);
    this.dotenv = dotenvJobs(values);
    this.after = (value, prior) => {
      // A hole (a CI input) is text the run gives, which may set any name.
      const { text, holes } = shellTextOf(value);
      return holes.length > 0 ? UNKNOWN_PRIOR : priorShellAfter(text, prior, programs);
    };
  }

  /** Reads every job's shells, noting the prior of each of their values. */
  readAll(): ValuePriors {
    for (const [name, keys] of this.jobs) {
      const isJob = name !== DEFAULT_KEY && name !== TOP_LEVEL;
      const owner = keys.has(BEFORE_KEY) || !isJob ? name : this.beforeOwner(name);
      const start = this.isDotenvRead(name, keys)
        ? this.unknownBefore(owner)
        : this.ownBefore(owner);
      priorsAlong(keys.get(SCRIPT_KEY) ?? [], start, this.after, this.priors);
      priorsAlong(keys.get(AFTER_KEY) ?? [], undefined, this.after, this.priors);
    }
    return this.priors.found();
  }

  /**
   * Whether a job may get the variables of a dotenv report: from the jobs it `needs` or
   * depends on, else from any job of an earlier stage, whose order the tool does not read.
   */
  private isDotenvRead(name: string, keys: JobValues): boolean {
    const named = [...textsAt(keys, NEEDS_KEY), ...textsAt(keys, DEPENDENCIES_KEY)];
    const isListed = keys.has(NEEDS_KEY) || keys.has(DEPENDENCIES_KEY);
    const sources = isListed ? named : [...this.dotenv].filter((job) => job !== name);
    return sources.some((job) => this.dotenv.has(job));
  }

  /** What a job's own `before_script` leaves, its values read once; nothing for no job. */
  private ownBefore(owner: string | undefined): PriorShell | undefined {
    if (owner === UNKNOWN_JOB) {
      return UNKNOWN_PRIOR;
    }
    if (owner !== undefined && !this.befores.has(owner)) {
      const run = this.jobs.get(owner)?.get(BEFORE_KEY) ?? [];
      this.befores.set(owner, priorsAlong(run, undefined, this.after, this.priors));
    }
    return owner === undefined ? undefined : this.befores.get(owner);
  }

  /** A `before_script` that starts where any name may be set: each of its values is unknown. */
  private unknownBefore(owner: string | undefined): PriorShell {
    const run = owner === undefined ? [] : (this.jobs.get(owner)?.get(BEFORE_KEY) ?? []);
    priorsAlong(run, UNKNOWN_PRIOR, this.after, this.priors);
    return UNKNOWN_PRIOR;
  }

  /** The job whose `before_script` a job runs: one it extends, else the default. */
  private beforeOwner(name: string): string | undefined {
    const found = this.inheritedOwner(name, new Set());
    if (found !== NOT_SET) {
      return found;
    }
    if (this.inheritedDefault(name, new Set()) === false) {
      return undefined;
    }
    return [DEFAULT_KEY, TOP_LEVEL].find((job) => this.jobs.get(job)?.has(BEFORE_KEY));
  }

  /**
   * Whether a job takes `default: before_script` by its `inherit: default`, or that of the
   * jobs it extends, the last of them first; undefined where none says.
   */
  private inheritedDefault(name: string, seen: Set<string>): boolean | undefined {
    const keys = this.jobs.get(name);
    if (keys === undefined || seen.has(name)) {
      return undefined;
    }
    seen.add(name);
    const said = (keys.get(INHERIT_KEY) ?? []).filter(
      (value): value is DocumentString =>
        value.kind === "scalar" && value.place.head[2] === DEFAULT_KEY,
    );
    if (said.length > 0) {
      const isList = said.some((value) => typeof value.place.head[3] === "number");
      const texts = said.map((value) => value.value);
      return isList ? texts.includes(BEFORE_KEY) : texts[0] !== FALSE;
    }
    for (const parent of textsAt(keys, EXTENDS_KEY).reverse()) {
      const found = this.inheritedDefault(parent, seen);
      if (found !== undefined) {
        return found;
      }
    }
    return undefined;
  }

  /** The job of the `before_script` a job or the jobs it extends have; unknown off the file. */
  private inheritedOwner(name: string, seen: Set<string>): string | typeof NOT_SET {
    const keys = this.jobs.get(name);
    if (keys === undefined || seen.has(name)) {
      return keys === undefined ? UNKNOWN_JOB : NOT_SET;
    }
    seen.add(name);
    if (keys.has(BEFORE_KEY)) {
      return name;
    }
    for (const parent of textsAt(keys, EXTENDS_KEY).reverse()) {
      const found = this.inheritedOwner(parent, seen);
      if (found !== NOT_SET) {
        return found;
      }
    }
    return NOT_SET;
  }
}

const NOT_SET = Symbol("not set");
/** A job that the file does not hold (one an include gives), whose `before_script` is unknown. */
const UNKNOWN_JOB = "\n unknown";

/** The shells of GitLab CI jobs. */
export const GITLAB_JOB_SHELLS: JobShells = {
  priorsOf: (values, shellTextOf, _readFile, stepFiles) =>
    new JobReading(values, shellTextOf, stepFiles?.programs).readAll(),
};
