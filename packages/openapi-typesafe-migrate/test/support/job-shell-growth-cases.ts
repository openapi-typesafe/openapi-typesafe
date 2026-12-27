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

const BARE_USE = "openapi-typescript a.yaml -it";

/** One GitHub job whose steps each add a folder to `$GITHUB_PATH` and run a bare name. */
const githubPathSteps = (size: number) =>
  stepsOf({
    ".github/workflows/a.yml":
      "on: push\njobs:\n  a:\n    steps:\n" +
      items(size, (index) => `run: echo "$PWD/d${index}" >> $GITHUB_PATH; ${BARE_USE}`, "      "),
  });

/** One GitLab job whose items each add to PATH and run a bare name. */
const gitlabPathItems = (size: number) =>
  stepsOf({
    ".gitlab-ci.yml": `job:\n  script:\n${items(size, (index) => `export PATH="$PWD/d${index}:$PATH"; ${BARE_USE}`, "    ")}`,
  });

/** `size` Compose services that each read one env file of `size` lines. */
const composeEnvFile = (size: number) => {
  const services = Array.from(
    { length: size },
    (_, index) =>
      `  s${index}:\n    image: node\n    env_file: app.env\n    command: sh -c '${USE.replaceAll("$", () => "$$")}'\n`,
  );
  const lines = Array.from({ length: size }, (_, index) => `V${index}=x${index}\n`).join("");
  return stepsOf({
    "compose.yaml": `services:\n${services.join("")}`,
    "app.env": `${lines}FLAGS=--alphabetize\n`,
  });
};

/**
 * One GitLab job whose `section` items each set one name again and use it: each item's prior is
 * what the item before it left, not a chain back to the first (review round 8: 65 s at 8,000).
 */
const gitlabSameName = (size: number, section: "script" | "before_script") => {
  const sets = items(size, (index) => `FLAGS=--a${index}\n    - ${USE}`, "    ");
  const tail = section === "before_script" ? `  script:\n    - ${USE}\n` : "";
  return stepsOf({ ".gitlab-ci.yml": `job:\n  ${section}:\n${sets}${tail}` });
};

/**
 * One GitHub job whose steps each run a package script that writes `$GITHUB_ENV`, then use the
 * flags: each step asks for the manifest's scripts, which are read once.
 */
const githubScriptSteps = (size: number) =>
  stepsOf({
    "package.json": JSON.stringify({
      devDependencies: { "openapi-typescript": "^7.0.0" },
      scripts: Object.fromEntries(
        Array.from({ length: size }, (_, index) => [
          `s${index}`,
          `echo FLAGS=--a${index} >> $GITHUB_ENV`,
        ]),
      ),
    }),
    ".github/workflows/a.yml":
      "on: push\njobs:\n  a:\n    steps:\n" +
      items(size, (index) => `run: npm run s${index}\n      - run: ${USE}`, "      "),
  });

/** One GitHub job whose steps each write one name again to `$GITHUB_ENV` and use it. */
const githubSameName = (size: number) =>
  stepsOf({
    ".github/workflows/a.yml":
      "on: push\njobs:\n  a:\n    steps:\n" +
      items(
        size,
        (index) => `run: echo "FLAGS=--a${index}" >> $GITHUB_ENV\n      - run: ${USE}`,
        "      ",
      ),
  });

/**
 * One GitLab job whose items each add to the flags and use them (`FLAGS="$FLAGS --a1"`): the
 * texts of the name keep one per class, not one per set before it (review round 13: 105 s at
 * 4,000 items, each use read every earlier text).
 */
const gitlabGrowingFlags = (size: number) =>
  stepsOf({
    ".gitlab-ci.yml": `job:\n  script:\n${items(
      size,
      (index) => `export FLAGS="$FLAGS --a${index}"\n    - ${USE}`,
      "    ",
    )}`,
  });

export const JOB_SHELL_GROWTH_CASES: Readonly<Record<string, GrowthCase>> = {
  "GitLab items that each add to the flags and use them": {
    base: 500,
    run: gitlabGrowingFlags,
  },
  "GitLab script items that each set one name again": {
    base: 500,
    run: (size) => gitlabSameName(size, "script"),
  },
  "GitLab before_script items that each set one name again": {
    base: 500,
    run: (size) => gitlabSameName(size, "before_script"),
  },
  "GitHub steps that each write one name again to $GITHUB_ENV": {
    base: 500,
    run: githubSameName,
  },
  "GitHub steps that each add to $GITHUB_PATH": { base: 500, run: githubPathSteps },
  "GitLab items that each add to PATH": { base: 500, run: gitlabPathItems },
  "Compose services that share one large env file": { base: 250, run: composeEnvFile },
  "a GitLab job of many items": { base: 500, run: gitlabJob },
  "GitLab jobs that run one default before_script": { base: 250, run: gitlabJobsOfDefault },
  "GitHub steps that each write $GITHUB_ENV": { base: 500, run: githubSteps },
  "GitHub steps that each run a package script that writes $GITHUB_ENV": {
    base: 250,
    run: githubScriptSteps,
  },
};
