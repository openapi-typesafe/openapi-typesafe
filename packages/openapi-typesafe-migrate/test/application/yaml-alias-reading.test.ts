import { describe, expect, it } from "vitest";
import { fileResult } from "../support/shell-fuzz-tool.js";

/**
 * Real configs with many YAML aliases (step 3, review round 5). A budget on the work of aliases
 * refused them: a GitLab config of 400 jobs that merge one block of 130 nodes got a step "cannot
 * be parsed", and the file its `include` names lost its kind, so its generator variable was not
 * renamed either. Each node is now read once per use class (ADR-048), so nothing is refused.
 */

const MANIFEST = JSON.stringify({ devDependencies: { "openapi-typescript": "^7.0.0" } });
const GENERATOR = "npx openapi-typescript api.yaml";

const numbered = (size: number, line: (index: number) => string): string =>
  Array.from({ length: size }, (_, index) => line(index)).join("");

/** The reviewer's GitLab config: 400 jobs that merge `.defaults`, a block of 130 nodes. */
function mergedDefaults(script: string, tail = ""): string {
  const lines = numbered(127, (index) => `    - echo step ${index}\n`);
  const jobs = numbered(400, (index) => `job${index}:\n  <<: *defaults\n  stage: test\n`);
  const defaults = ".defaults: &defaults\n  image: node:22\n  before_script:\n";
  return `${defaults}${lines}${script}${jobs}${tail}`;
}

/** Anchors of ten aliases of the one before, five levels: 10^5 values if each is copied. */
const ALIAS_BOMB = [
  'a0: &a0 ["x","x","x","x","x","x","x","x","x","x"]',
  ...[1, 2, 3, 4].map(
    (level) => `a${level}: &a${level} [${`*a${level - 1},`.repeat(9)}*a${level - 1}]`,
  ),
].join("\n");

/** What the tool does with `path` in a project of `files` and a manifest of the old package. */
const resultOf = (files: Record<string, string>, path: string) =>
  fileResult({ files: { "package.json": MANIFEST, ...files }, unlisted: {} }, path);

describe("migrateProject and configs with many YAML aliases", () => {
  it.each([
    ["the block that every job merges", mergedDefaults(`  script:\n    - ${GENERATOR}\n`)],
    ["a job of its own", mergedDefaults("", `gen:\n  script:\n    - ${GENERATOR}\n`)],
  ])("migrateProject renames the generator of %s", async (_, text) => {
    const result = await resultOf({ ".gitlab-ci.yml": text }, ".gitlab-ci.yml");

    expect(result).toMatchObject({ isRenamed: true, stepCount: 0 });
  });

  it("migrateProject gives a generator name with an escape a step in such a config", async () => {
    const tail = 'gen:\n  script:\n    - "npx openapi-\\x74ypescript api.yaml"\n';

    const result = await resultOf({ ".gitlab-ci.yml": mergedDefaults("", tail) }, ".gitlab-ci.yml");

    expect(result.words).toEqual(["openapi-\\x74ypescript"]);
  });

  it("migrateProject renames Compose services that each merge one big block", async () => {
    const variables = numbered(150, (index) => `    V${index}: "v${index}"\n`);
    const services = numbered(400, (index) => `  s${index}:\n    <<: *common\n`);
    const common = `x-common: &common\n  environment:\n${variables}  command: ${GENERATOR}\n`;
    const text = `${common}services:\n${services}`;

    const result = await resultOf({ "compose.yaml": text }, "compose.yaml");

    expect(result).toMatchObject({ isRenamed: true, stepCount: 0 });
  });

  // The kinds of the files a config includes never depend on how its aliases are read.
  it("migrateProject renames the generator variable of a file such a config includes", async () => {
    const config = `include: vars.yml\n${ALIAS_BOMB}\ngen:\n  script:\n    - $GEN api.yaml\n`;
    const files = {
      ".gitlab-ci.yml": config,
      "vars.yml": "variables:\n  GEN: npx openapi-typescript\n",
    };

    const result = await resultOf(files, "vars.yml");

    expect(result).toMatchObject({ isRenamed: true, stepCount: 0 });
  });

  it.each([
    [
      ".gitlab-ci.yml",
      `variables:\n  GEN: npx openapi-typescript\n${ALIAS_BOMB}\ngen:\n  script: [$GEN api.yaml]\n`,
    ],
    [
      ".github/workflows/ci.yml",
      `${ALIAS_BOMB}\non: push\njobs:\n  a:\n    steps:\n      - run: ${GENERATOR}\n`,
    ],
    ["docker-compose.yml", `${ALIAS_BOMB}\n---\nservices:\n  g:\n    command: ${GENERATOR}\n`],
  ])(
    "migrateProject renames the generator of %s beside anchors that multiply",
    async (path, text) => {
      const result = await resultOf({ [path]: text }, path);

      expect(result).toMatchObject({ isRenamed: true, stepCount: 0 });
    },
  );
});
