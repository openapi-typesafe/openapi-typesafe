import { describe, expect, it } from "vitest";
import { createYamlTextReader } from "../../src/adapters/yaml-text/yaml-text.js";
import {
  type DocumentString,
  type DocumentValue,
  documentStrings,
  usedDocumentValues,
} from "../../src/domain/config-documents.js";
import { NO_VARIABLES } from "../../src/domain/file-variables.js";
import { OPEN_MATRIX_VALUE } from "../../src/domain/job-matrices.js";
import { matrixWords, withMatrixValues } from "../../src/domain/matrix-holes.js";
import { WORKFLOW_MATRIX, workflowMatrices } from "../../src/domain/workflow-matrix.js";
import { aliasUseClass } from "../../src/domain/yaml-alias-classes.js";
import { DEFAULT_YAML_FILE, GITLAB_CI_FILE } from "../../src/domain/yaml-environments.js";
import { migrateYamlCommands } from "../../src/domain/yaml-migration.js";

/** `${{ body }}`, built so that no template literal holds the text `${`. */
const expression = (body: string): string => ["$", "{{ ", body, " }}"].join("");

const yaml = createYamlTextReader();
function usedValuesOf(text: string): DocumentValue[] {
  const read = yaml.read(text);
  return read.kind === "read"
    ? usedDocumentValues(read.documents, aliasUseClass(DEFAULT_YAML_FILE))
    : [];
}
function stringsOf(text: string): DocumentString[] {
  const read = yaml.read(text);
  return read.kind === "read" ? documentStrings(read.documents) : [];
}

/** A workflow with one job whose `strategy` is `strategy` and whose step runs `run`. */
const workflow = (strategy: readonly string[], run: string): string =>
  [
    "jobs:",
    "  gen:",
    "    runs-on: ubuntu-latest",
    "    strategy:",
    ...strategy.map((line) => `      ${line}`),
    "    steps:",
    `      - run: ${run}`,
    "",
  ].join("\n");
const migrate = (text: string) => migrateYamlCommands(text, "ci.yml", stringsOf(text));
const word = (raw: string) => ({ start: 0, end: raw.length, value: raw, raw });

describe("workflowMatrices", () => {
  it("workflowMatrices gives the list, scalar and include values of the job's keys", () => {
    const text = workflow(
      [
        "matrix:",
        "  tool: [a, b]",
        "  one: c",
        "  include: [{ tool: d }]",
        "  exclude: [{ tool: a }]",
        `  dynamic: ${expression("fromJSON(x)")}`,
      ],
      "x",
    );
    const matrix = workflowMatrices(stringsOf(text))(["jobs", "gen", "steps", 0, "run"]);

    // An `exclude` only takes combinations away: it is no key and adds no value. An expression
    // may give any value: the open mark, which its readers read as "may hold anything".
    expect([matrix("tool"), matrix("one"), matrix("dynamic"), matrix("exclude")]).toEqual([
      ["a", "b", "d"],
      ["c"],
      [OPEN_MATRIX_VALUE],
      [],
    ]);
  });

  it("workflowMatrices gives no values outside a job or for another job", () => {
    const matrices = workflowMatrices(stringsOf(workflow(["matrix:", "  tool: [a]"], "x")));

    expect(matrices(["jobs", "other", "steps"])("tool")).toEqual([]);
    expect(matrices(["on", "push"])("tool")).toEqual([]);
  });

  // A later alias of a class refers to where its values are given (ADR-048, review round 5).
  it.each([
    ["matrix", ["      matrix: &m", "        tool: [a, b]"], "      matrix: *m"],
    ["strategy", ["    strategy: &s", "      matrix:", "        tool: [a, b]"], "    strategy: *s"],
    ["key", ["      matrix:", "        tool: &t [a, b]"], "      matrix:\n        tool: *t"],
  ])("workflowMatrices gives a job the values of an aliased %s", (kind, first, alias) => {
    const strategy = kind === "strategy" ? [] : ["    strategy:"];
    const text = [
      "jobs:",
      "  a:",
      ...strategy,
      ...first,
      "  b:",
      ...strategy,
      ...alias.split("\n"),
      "  c:",
      ...strategy,
      ...alias.split("\n"),
      "",
    ].join("\n");

    const matrices = workflowMatrices(usedValuesOf(text));

    expect(["a", "b", "c"].map((job) => matrices(["jobs", job])("tool"))).toEqual([
      ["a", "b"],
      ["a", "b"],
      ["a", "b"],
    ]);
  });

  it("workflowMatrices reads no `matrix` key outside the job's strategy", () => {
    const text = ["jobs:", "  gen:", "    with:", "      matrix:", "        tool: [a]", ""].join(
      "\n",
    );

    expect(workflowMatrices(stringsOf(text))(["jobs", "gen"])("tool")).toEqual([]);
  });

  it("workflowMatrices gives each key of a matrix that is one expression the open mark", () => {
    const text = workflow([`matrix: ${expression("fromJSON(needs.a.outputs.m)")}`], "x");

    expect(workflowMatrices(stringsOf(text))(["jobs", "gen"])("tool")).toEqual([OPEN_MATRIX_VALUE]);
  });
});

describe("workflowMatrices and keys the matrix writes in other forms", () => {
  const valuesOf = (strategy: readonly string[], key: string): readonly string[] =>
    workflowMatrices(stringsOf(workflow(strategy, "x")))(["jobs", "gen"])(key);

  it("workflowMatrices gives a nested key its values", () => {
    const strategy = ["matrix:", "  cfg:", "    - { tool: a, spec: s.yaml }", "    - { tool: b }"];

    expect(valuesOf(strategy, "cfg.tool")).toEqual(["a", "b"]);
  });

  it("workflowMatrices reads a key that a literal `fromJSON` text gives", () => {
    const strategy = ["matrix:", `  tool: ${expression(`fromJSON('["a", "b"]')`)}`];

    expect(valuesOf(strategy, "tool")).toEqual(["a", "b"]);
  });

  it("workflowMatrices reads a whole matrix that a literal `fromJSON` text gives", () => {
    // No blank after a `:`, which would end the plain YAML scalar.
    const json = '{"tool":["a"],"include":[{"tool":"b"}]}';

    expect(valuesOf([`matrix: ${expression(`fromJSON('${json}')`)}`], "tool")).toEqual(["a", "b"]);
  });

  it("workflowMatrices gives no values for a `fromJSON` text that is no JSON", () => {
    expect(valuesOf(["matrix:", `  tool: ${expression("fromJSON('[a')")}`], "tool")).toEqual([]);
  });
});

describe("withMatrixValues", () => {
  it("withMatrixValues leaves a word with no matrix reference to the variables", () => {
    const variables = withMatrixValues(
      NO_VARIABLES,
      matrixWords(() => ["openapi-typescript"], WORKFLOW_MATRIX.references),
    );

    expect(variables.programAt(word("openapi-typescript"))).toBeUndefined();
    expect(variables.referenceAt(word("x"))).toBeUndefined();
  });

  it("withMatrixValues reads a key written as an index", () => {
    const variables = withMatrixValues(
      NO_VARIABLES,
      matrixWords(() => ["openapi-typescript"], WORKFLOW_MATRIX.references),
    );

    expect(variables.programAt(word(expression("matrix['tool']")))?.isHoleValue).toBe(true);
  });
});

describe("migrateYamlCommands and a matrix value", () => {
  it("migrateYamlCommands gives a step for a matrix value that runs the generator", () => {
    const text = workflow(
      ["matrix:", "  tool: [openapi-typescript]"],
      `npx ${expression("matrix.tool")} a.yaml`,
    );

    const migrated = migrate(text);

    expect(migrated.text).toBe(text);
    expect(migrated.manualSteps).toEqual([
      { kind: "old-name-in-command", location: "ci.yml:8", word: expression("matrix.tool") },
    ]);
  });

  it("migrateYamlCommands gives a step for a name that a matrix value completes", () => {
    const text = workflow(
      ["matrix:", "  x: [fetch, typescript]"],
      `npx openapi-${expression("matrix.x")} a.yaml`,
    );

    expect(migrate(text).manualSteps.map(({ kind }) => kind)).toEqual(["old-name-in-command"]);
  });

  it.each([
    ["a nested key", ["matrix:", "  cfg: [{ tool: openapi-typescript }]"], "matrix.cfg.tool"],
    [
      "a literal `fromJSON` list",
      ["matrix:", `  tool: ${expression(`fromJSON('["openapi-typescript"]')`)}`],
      "matrix.tool",
    ],
  ])("migrateYamlCommands gives a step for a generator that %s gives", (_, strategy, key) => {
    const migrated = migrate(workflow(strategy, `npx ${expression(key)} a.yaml`));

    expect(migrated.manualSteps.map(({ kind }) => kind)).toEqual(["old-name-in-command"]);
  });

  it("migrateYamlCommands gives a step for a package that a matrix value installs", () => {
    const text = workflow(
      ["matrix:", "  pkg: [openapi-typescript]"],
      `npm install -D ${expression("matrix.pkg")}`,
    );

    const migrated = migrate(text);

    expect(migrated.text).toBe(text);
    expect(migrated.manualSteps.map(({ kind }) => kind)).toEqual(["old-name-in-command"]);
  });

  it("migrateYamlCommands changes nothing for a package that no matrix value names", () => {
    const text = workflow(
      ["matrix:", "  pkg: [prettier]"],
      `npm install ${expression("matrix.pkg")}`,
    );

    expect(migrate(text)).toEqual({ text, changes: [], manualSteps: [] });
  });

  // Past the cut the values not read leave the answer open: a word whose values name part of the
  // generator gets a step, and one whose values never do stays quiet.
  it.each([
    ["values that name part of the generator", "openapi-fetch", ["old-name-in-command"]],
    ["values that never do", "prettier", []],
  ])("migrateYamlCommands past the cut of combinations, with %s", (_, value, expected) => {
    const values = Array.from({ length: 9 }, (_, index) => `${value}${index}`).join(", ");
    const strategy = ["matrix:", `  a: [${values}]`, `  b: [${values}]`];
    const run = `npx ${expression("matrix.a")}${expression("matrix.b")}`;

    expect(migrate(workflow(strategy, run)).manualSteps.map(({ kind }) => kind)).toEqual(expected);
  });

  // Each reference multiplies the combinations: without the cut, 6 keys of 20 values would be
  // 64 million texts.
  it("migrateYamlCommands reads a word of many matrix references in bounded time", () => {
    const keys = ["a", "b", "c", "d", "e", "f"];
    const values = Array.from({ length: 20 }, (_, index) => `x${index}`).join(", ");
    const strategy = ["matrix:", ...keys.map((key) => `  ${key}: [${values}]`)];
    const run = `npx ${keys.map((key) => expression(`matrix.${key}`)).join("")}`;

    expect(migrate(workflow(strategy, run)).manualSteps).toEqual([]);
  });

  // Past the cut the word is also read as all its values: an old flag that only a combination
  // past the cut makes blocks the rename, as it would with every combination read.
  it("migrateYamlCommands blocks the rename on an old flag that a combination past the cut makes", () => {
    const first = [...Array.from({ length: 8 }, (_, index) => `x${index}`), "''"].join(", ");
    const second = [...Array.from({ length: 8 }, (_, index) => `y${index}`), "-it"].join(", ");
    const strategy = ["matrix:", `  a: [${first}]`, `  b: [${second}]`];
    const flags = `${expression("matrix.a")}${expression("matrix.b")}`;
    const text = workflow(strategy, `npx openapi-typescript a.yaml ${flags}`);

    const migrated = migrate(text);

    expect(migrated.text).toBe(text);
    expect(migrated.manualSteps).toEqual([
      expect.objectContaining({ kind: "old-name-in-command", blockedBy: flags }),
    ]);
  });

  it("migrateYamlCommands leaves the old flags after a matrix program to the user", () => {
    const text = workflow(
      ["matrix:", "  tool: [openapi-typescript]"],
      `npx ${expression("matrix.tool")} -it`,
    );

    const migrated = migrate(text);

    expect(migrated.text).toBe(text);
    // One step per word: the step that names the program points to the line of its flags.
    expect(migrated.manualSteps.map(({ kind }) => kind)).toEqual(["old-name-in-command"]);
  });

  it.each([
    ["a list", ["matrix:", "  flags: [-it, --alphabetize]"]],
    ["a list of the old flag only", ["matrix:", "  flags: [-it]"]],
    ["an include", ["matrix:", "  os: [a]", "  include: [{ flags: -it }]"]],
  ])("migrateYamlCommands blocks the rename on a flags word of %s", (_, strategy) => {
    const flags = expression("matrix.flags");
    const text = workflow(strategy, `npx openapi-typescript a.yaml ${flags}`);

    const migrated = migrate(text);

    // A job of each value runs: one of them passes the old flag, which no edit of the word fixes.
    expect(migrated.text).toBe(text);
    expect(migrated.manualSteps).toEqual([
      expect.objectContaining({ kind: "old-name-in-command", blockedBy: flags }),
    ]);
  });

  it.each([
    [
      "a value that is data",
      ["matrix:", "  pkg: [openapi-typescript]"],
      `npm view ${expression("matrix.pkg")}`,
    ],
    [
      "a value that runs no generator",
      ["matrix:", "  tool: [prettier]"],
      `npx ${expression("matrix.tool")}`,
    ],
    [
      "a key the job does not set",
      ["matrix:", "  tool: [openapi-typescript]"],
      `npx ${expression("matrix.x")}`,
    ],
  ])("migrateYamlCommands changes nothing for %s", (_, strategy, run) => {
    const text = workflow(strategy, run);

    expect(migrate(text)).toEqual({ text, changes: [], manualSteps: [] });
  });

  it("migrateYamlCommands reads a strategy matrix in GitHub workflows only", () => {
    const text = workflow(
      ["matrix:", "  tool: [openapi-typescript]"],
      `npx ${expression("matrix.tool")} a.yaml`,
    );

    const migrated = migrateYamlCommands(text, "ci.yml", stringsOf(text), GITLAB_CI_FILE);

    expect(migrated.manualSteps).toEqual([]);
  });
});
