import type { GrowthCase } from "./growth-cases.js";
import { stepsOf } from "./reader-growth-cases.js";

/**
 * CI values that share a shell (job-shells.ts): each item of a GitLab job and each GitHub step
 * adds only the names it sets to what the earlier ones left, so a job of many items that each
 * set a name, or each read one, stays linear in the bytes read.
 */

const USE = "npx openapi-typescript a.yaml $FLAGS -it";

const items = (size: number, item: (index: number) => string, indent: string): string =>
  Array.from({ length: size }, (_, index) => `${indent}- ${item(index)}\n`).join("");

/** One GitLab job whose `before_script` sets `size` names, each script item a use. */
const gitlabJob = (size: number) =>
  stepsOf({
    ".gitlab-ci.yml":
      `variables:\n  FLAGS: --alphabetize\njob:\n  before_script:\n` +
      `${items(size, (index) => `V${index}=x${index}`, "    ")}  script:\n` +
      items(size, () => USE, "    "),
  });

/** `size` GitLab jobs that run one default `before_script` of `size` sets. */
const gitlabJobsOfDefault = (size: number) => {
  const jobs = Array.from({ length: size }, (_, index) => `j${index}:\n  script:\n    - ${USE}\n`);
  return stepsOf({
    ".gitlab-ci.yml":
      `variables:\n  FLAGS: --alphabetize\ndefault:\n  before_script:\n${items(size, (index) => `V${index}=x${index}`, "    ")}` +
      jobs.join(""),
  });
};

/** One GitHub job whose steps each write a name to `$GITHUB_ENV` and use the flags. */
const githubSteps = (size: number) =>
  stepsOf({
    ".github/workflows/a.yml":
      "on: push\nenv:\n  FLAGS: --alphabetize\njobs:\n  a:\n    steps:\n" +
      items(size, (index) => `run: echo V${index}=x >> $GITHUB_ENV; ${USE}`, "      "),
  });

export const JOB_SHELL_GROWTH_CASES: Readonly<Record<string, GrowthCase>> = {
  "a GitLab job of many items": { base: 500, run: gitlabJob },
  "GitLab jobs that run one default before_script": { base: 250, run: gitlabJobsOfDefault },
  "GitHub steps that each write $GITHUB_ENV": { base: 500, run: githubSteps },
};
