import type { DocumentPath, DocumentValue } from "./config-documents.js";
import { ExtendsAnswers, type ExtendsStep, NO_PARENTS } from "./gitlab-extends-walk.js";

/**
 * GitLab `inherit: variables` of a job: `false` keeps the file's top-level `variables` from
 * the job, a list keeps only the names it lists. A job without it takes the setting of the jobs
 * it `extends`, the last of them first. A name the job does not inherit has the value the
 * project's CI settings give, which the tool cannot read.
 */

/** Which top-level variables the job of a value's path inherits; undefined for all. */
export type VariableInheritance = (head: DocumentPath) => VariableFilter | undefined;

/** A job's filter of the top-level variables, with a key that names it. */
export interface VariableFilter {
  readonly key: string;
  readonly isInherited: (name: string) => boolean;
}

const INHERIT_KEY = "inherit";
const VARIABLES_KEY = "variables";
const EXTENDS_KEY = "extends";
const FALSE = "false";

/** A job's own `inherit: variables` (the listed names, or a boolean) and its `extends`. */
interface JobInheritance {
  said: string[] | boolean | undefined;
  readonly parents: string[];
}

/** The `inherit: variables` setting and the `extends` of each job, by name. */
function jobSettings(values: readonly DocumentValue[]): Map<string, JobInheritance> {
  const jobs = new Map<string, JobInheritance>();
  for (const value of values) {
    const [job, key, below, index] = value.place.head;
    if (typeof job !== "string" || value.kind !== "scalar") {
      continue;
    }
    const entry = jobs.get(job) ?? { said: undefined, parents: [] };
    jobs.set(job, entry);
    if (key === EXTENDS_KEY) {
      entry.parents.push(value.value);
    } else if (key === INHERIT_KEY && below === VARIABLES_KEY) {
      const listed = Array.isArray(entry.said) ? entry.said : [];
      listed.push(value.value);
      entry.said = typeof index === "number" ? listed : value.value !== FALSE;
    }
  }
  return jobs;
}

type Setting = string[] | boolean | undefined;

/** What a job says of the setting: its own, else the jobs it extends (none for no job). */
function settingStep(
  jobs: ReadonlyMap<string, JobInheritance>,
  name: string,
): ExtendsStep<Setting> {
  const job = jobs.get(name);
  if (job === undefined) {
    return NO_PARENTS;
  }
  return job.said === undefined ? { parents: job.parents } : { answer: job.said };
}

/** The top-level variables each job of a GitLab CI file inherits. */
export function gitlabVariableInheritance(values: readonly DocumentValue[]): VariableInheritance {
  const jobs = jobSettings(values);
  // The setting a job has, its own or that of the jobs it extends; undefined where none says.
  const settings = new ExtendsAnswers<Setting>(undefined, (name) => settingStep(jobs, name));
  const filters = new Map<string, VariableFilter | undefined>();
  return ([job]) => {
    if (typeof job !== "string") {
      return undefined;
    }
    if (!filters.has(job)) {
      const setting = settings.answerOf(job);
      const kept = new Set(Array.isArray(setting) ? setting : []);
      const isInherited = (name: string) => setting === true || kept.has(name);
      filters.set(
        job,
        setting === undefined || setting === true ? undefined : { key: job, isInherited },
      );
    }
    return filters.get(job);
  };
}
