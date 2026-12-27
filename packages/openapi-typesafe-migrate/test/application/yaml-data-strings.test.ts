import { describe, expect, it } from "vitest";
import { fileResult } from "../support/shell-fuzz-tool.js";

/**
 * Strings of a YAML file that no reader reads are data (step 3, review round 7). A command line
 * of the generator in one was silent under some keys (`description`, `labels`, an action's
 * `with`) and renamed under keys that hold commands elsewhere (`script`). Data is read by one
 * rule in every front-end: each command in it whose program names an old package gets a step,
 * never a rename; prose and single words get none.
 */

const MANIFEST = JSON.stringify({ devDependencies: { "openapi-typescript": "^7.0.0" } });
const DATA = '"npx openapi-typescript api.yaml"';
const WORKFLOW = ".github/workflows/ci.yml";
const STEPS = "jobs:\n  a:\n    runs-on: u\n    steps:\n";

const resultOf = (path: string, text: string) =>
  fileResult({ files: { "package.json": MANIFEST, [path]: text }, unlisted: {} }, path);

/** Each front-end with a data place, written around `value`. */
const DATA_PLACES: readonly (readonly [string, string, (value: string) => string])[] = [
  [
    "a workflow's x- block",
    WORKFLOW,
    (value) => `x-meta:\n  note: ${value}\n${STEPS}      - run: echo\n`,
  ],
  // A workflow step name is a label that GitHub reads itself (round27-low.test.ts), no data.
  [
    "a job's environment URL",
    WORKFLOW,
    (value) => `${STEPS}      - run: echo\n    environment: { name: e, url: ${value} }\n`,
  ],
  [
    "an action input",
    WORKFLOW,
    (value) => `${STEPS}      - uses: x/y@v1\n        with: { cmd: ${value} }\n`,
  ],
  [
    "a GitLab hidden job",
    ".gitlab-ci.yml",
    (value) => `.d:\n  description: ${value}\na:\n  script: [echo]\n`,
  ],
  [
    "a Compose label",
    "compose.yaml",
    (value) => `services:\n  a:\n    image: n\n    labels: { note: ${value} }\n`,
  ],
  [
    "a Taskfile desc",
    "Taskfile.yml",
    (value) => `version: "3"\ntasks:\n  gen:\n    desc: ${value}\n    cmds: [echo]\n`,
  ],
];

describe("migrateProject and data strings of YAML files", () => {
  it.each(DATA_PLACES)(
    "migrateProject gives a step for a command line in %s",
    async (_, path, file) => {
      const result = await resultOf(path, file(DATA));

      expect(result).toEqual({ isRenamed: false, words: ["openapi-typescript"], stepCount: 1 });
    },
  );

  it("migrateProject keeps quiet about a command of another program in every data place", async () => {
    const results = await Promise.all(
      DATA_PLACES.map(([, path, file]) => resultOf(path, file('"npx other api.yaml"'))),
    );

    expect(results.every((result) => !result.isRenamed && result.stepCount === 0)).toBe(true);
  });

  // Round 20 of the simplification: an old name left in a file the tool reads gets a step only
  // in a command position (application/mention-accounting.ts); prose and names in data do not.
  it.each([
    ["prose", '"Run openapi-typescript to make the types"'],
    ["a single word", "openapi-typescript"],
  ])("migrateProject keeps quiet about %s in every data place", async (_, value) => {
    const results = await Promise.all(
      DATA_PLACES.map(([, path, file]) => resultOf(path, file(value))),
    );

    expect(results.every((result) => !result.isRenamed && result.stepCount === 0)).toBe(true);
  });

  // The anchor's place is read as a command where the alias uses it, so it is no data.
  it("migrateProject renames an anchored command that an alias runs, with no data step", async () => {
    const text = `x-g: &g ${DATA}\n${STEPS}      - run: *g\n`;

    const result = await resultOf(WORKFLOW, text);

    expect(result).toEqual({ isRenamed: true, words: [], stepCount: 0 });
  });
});
