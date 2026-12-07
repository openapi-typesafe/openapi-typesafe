import { describe, expect, it } from "vitest";
import { createYamlTextReader } from "../../src/adapters/yaml-text/yaml-text.js";
import { type DocumentValue, usedDocumentValues } from "../../src/domain/config-documents.js";
import { GITLAB_MATRIX } from "../../src/domain/gitlab-matrix.js";
import { jobMatrices } from "../../src/domain/job-matrices.js";
import { aliasUseClass } from "../../src/domain/yaml-alias-classes.js";
import { GITLAB_CI_FILE } from "../../src/domain/yaml-environments.js";
import { migrateYamlCommands } from "../../src/domain/yaml-migration.js";

/**
 * A GitLab `parallel: matrix:` gives its job variables with several values (ADR-048, step 3
 * review round 7). It was not read at all: `npx $TOOL` with `TOOL: [openapi-typescript]` was
 * silent. Its values are read by the rules of a GitHub Actions matrix.
 */

const yaml = createYamlTextReader();
function valuesOf(text: string): DocumentValue[] {
  const read = yaml.read(text);
  return read.kind === "read"
    ? usedDocumentValues(read.documents, aliasUseClass(GITLAB_CI_FILE))
    : [];
}

const lines = (...parts: string[]): string => `${parts.join("\n")}\n`;
const migrate = (text: string) =>
  migrateYamlCommands(text, ".gitlab-ci.yml", valuesOf(text), GITLAB_CI_FILE);
const OLD_NAME = "old-name-in-command";
/** `${TOOL}`, built so that no plain string holds the text `${`. */
const BRACED = ["$", "{TOOL}"].join("");
/** A job whose matrix is `matrix` and whose script is `script`. */
const job = (matrix: readonly string[], script: string): string =>
  lines(
    "gen:",
    "  parallel:",
    "    matrix:",
    ...matrix.map((line) => `      ${line}`),
    `  script:`,
    `    - ${script}`,
  );

describe("jobMatrices of a GitLab CI file", () => {
  it("jobMatrices gives each job the values of its matrix variables", () => {
    const text = lines(
      "a:",
      "  parallel:",
      "    matrix:",
      "      - { TOOL: [x, y], SPEC: a.yaml }",
      "      - { TOOL: z }",
      "b:",
      "  script: [echo]",
    );

    const matrices = jobMatrices(valuesOf(text), GITLAB_MATRIX.layout);

    expect([matrices(["a", "script"])("TOOL"), matrices(["a"])("SPEC")]).toEqual([
      ["x", "y", "z"],
      ["a.yaml"],
    ]);
    expect(matrices(["b", "script"])("TOOL")).toEqual([]);
  });

  it.each([
    ["the parallel map", lines(".p: &p", "  matrix: [{ TOOL: [x] }]", "a:", "  parallel: *p")],
    ["the matrix", lines(".m: &m [{ TOOL: [x] }]", "a:", "  parallel: { matrix: *m }")],
    ["an item", lines(".i: &i { TOOL: [x] }", "a:", "  parallel: { matrix: [*i] }")],
    ["a value", lines(".v: &v x", "a:", "  parallel: { matrix: [{ TOOL: *v }] }")],
  ])("jobMatrices gives the values of an aliased %s to each job", (_, head) => {
    const text = `${head}b:\n${head.slice(head.indexOf("  parallel"))}`;

    const matrices = jobMatrices(valuesOf(text), GITLAB_MATRIX.layout);

    expect([matrices(["a"])("TOOL"), matrices(["b"])("TOOL")]).toEqual([["x"], ["x"]]);
  });

  it("jobMatrices reads no job in a file whose top is a list", () => {
    const text = lines("- parallel: { matrix: [{ TOOL: [x] }] }");

    expect(jobMatrices(valuesOf(text), GITLAB_MATRIX.layout)([0])("TOOL")).toEqual([]);
  });

  it("jobMatrices reads no matrix outside `parallel`", () => {
    const text = lines("a:", "  matrix: [{ TOOL: [x] }]", "  variables: { matrix: [x] }");

    expect(jobMatrices(valuesOf(text), GITLAB_MATRIX.layout)(["a"])("TOOL")).toEqual([]);
  });
});

describe("migrateYamlCommands and a GitLab matrix variable", () => {
  it.each([
    ["the program", "npx $TOOL a.yaml", "$TOOL"],
    ["a braced program", `${BRACED} a.yaml`, BRACED],
    ["a glued name", "npx openapi-$SUFFIX a.yaml", "openapi-$SUFFIX"],
  ])("migrateYamlCommands gives a step for a matrix value that makes %s", (_, script, word) => {
    const text = job(["- TOOL: [openapi-typescript, other]", "  SUFFIX: typescript"], script);

    const migrated = migrate(text);

    expect(migrated.text).toBe(text);
    expect(migrated.manualSteps).toEqual([{ kind: OLD_NAME, location: ".gitlab-ci.yml:7", word }]);
  });

  it("migrateYamlCommands leaves the flags after a matrix program to the user", () => {
    const text = job(["- TOOL: [openapi-typescript]"], "npx $TOOL a.yaml -it");

    const migrated = migrate(text);

    expect(migrated.text).toBe(text);
    // One step per word: the step that names the program points to the line of its flags.
    expect(migrated.manualSteps.map(({ kind }) => kind)).toEqual([OLD_NAME]);
  });

  it("migrateYamlCommands blocks the rename on a flags variable of the matrix", () => {
    const text = job(["- FLAGS: [-it, --alphabetize]"], "npx openapi-typescript a.yaml $FLAGS");

    const migrated = migrate(text);

    expect(migrated.text).toBe(text);
    expect(migrated.manualSteps).toEqual([
      expect.objectContaining({ kind: OLD_NAME, blockedBy: "$FLAGS" }),
    ]);
  });

  // A variable the matrix does not list is the shell's to expand, so the word keeps it: the
  // matrix value still makes the program the generator (`openapi-typescript@$VER`).
  it("migrateYamlCommands keeps a variable the matrix does not list in a matrix word", () => {
    const word = `${BRACED}@$VER`;
    const text = job(["- TOOL: [openapi-typescript]"], `npx ${word} a.yaml`);

    expect(migrate(text).manualSteps).toEqual([
      { kind: OLD_NAME, location: ".gitlab-ci.yml:6", word },
    ]);
  });

  // A matrix value gives the job the variable, so it is read before a variable of the job.
  it("migrateYamlCommands reads a matrix variable before a job variable of that name", () => {
    const text = lines(
      "gen:",
      "  variables: { TOOL: other }",
      "  parallel: { matrix: [{ TOOL: [openapi-typescript] }] }",
      "  script: [npx $TOOL a.yaml]",
    );

    expect(migrate(text).manualSteps.map(({ kind }) => kind)).toEqual([OLD_NAME]);
  });

  it.each([
    ["a value that names another program", ["- TOOL: [other]"], "npx $TOOL a.yaml"],
    ["a variable the matrix does not list", ["- TOOL: [openapi-typescript]"], "npx $HOME/a"],
    ["a matrix of another job", [], "npx $TOOL a.yaml"],
  ])("migrateYamlCommands changes nothing for %s", (_, matrix, script) => {
    const head =
      matrix.length === 0
        ? lines("other:", "  parallel:", "    matrix:", "      - TOOL: [openapi-typescript]")
        : "";
    const text = `${head}${matrix.length === 0 ? lines("gen:", `  script: [${script}]`) : job(matrix, script)}`;

    expect(migrate(text)).toEqual({ text, changes: [], manualSteps: [] });
  });
});
