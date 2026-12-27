import { describe, expect, it } from "vitest";
import { createYamlTextReader } from "../../src/adapters/yaml-text/yaml-text.js";
import type { DocumentValue } from "../../src/domain/config-documents.js";
import { yamlDocumentValues } from "../../src/domain/yaml-alias-classes.js";
import { DEFAULT_YAML_FILE, GITLAB_CI_FILE } from "../../src/domain/yaml-environments.js";
import { migrateYamlCommands } from "../../src/domain/yaml-migration.js";

/**
 * GitLab `!reference` (step 3, review round 7). A reference in a command list to a key that is
 * no command key (`.d.cmds`, `.d.description`, a top-level list) was silent, also in rc.16. The
 * referenced values are now commands where the reference is, whatever key holds them; a
 * reference the tool cannot read gets a step.
 */

const yaml = createYamlTextReader();
function valuesOf(text: string): DocumentValue[] {
  const read = yaml.read(text);
  return read.kind === "read" ? yamlDocumentValues(read.documents, GITLAB_CI_FILE) : [];
}

const lines = (...parts: string[]): string => `${parts.join("\n")}\n`;
const FILE = ".gitlab-ci.yml";
const migrate = (text: string) => migrateYamlCommands(text, FILE, valuesOf(text), GITLAB_CI_FILE);
const GENERATOR = "npx openapi-typescript api.yaml";
const renamed = (text: string): string => text.replace("openapi-typescript", "openapi-typesafe");
const job = (reference: string): string => lines("job:", "  script:", `    - ${reference}`);

describe("migrateYamlCommands and GitLab references", () => {
  it.each([
    [
      "a list of another key",
      lines(".d:", "  cmds:", `    - ${GENERATOR}`),
      "!reference [.d, cmds]",
    ],
    [
      "a data string",
      lines(".d:", `  description: "${GENERATOR}"`),
      "!reference [.d, description]",
    ],
    ["a top-level list", lines(".cmds:", `  - ${GENERATOR}`), "!reference [.cmds]"],
    [
      "a before_script",
      lines(".d:", "  before_script:", `    - ${GENERATOR}`),
      "!reference [.d, before_script]",
    ],
  ])("migrateYamlCommands runs %s that a script references as commands", (_, head, reference) => {
    const text = `${head}${job(reference)}`;

    const migrated = migrate(text);

    expect(migrated.text).toBe(renamed(text));
    expect(migrated.manualSteps).toEqual([]);
  });

  it("migrateYamlCommands reads a reference to a node written after it", () => {
    const text = `${job("!reference [.d, cmds]")}${lines(".d:", `  cmds: [${GENERATOR}]`)}`;

    expect(migrate(text).text).toBe(renamed(text));
  });

  it("migrateYamlCommands reads a reference inside a referenced node", () => {
    const text = lines(
      ".a:",
      `  cmds: [${GENERATOR}]`,
      ".b:",
      "  cmds: [!reference [.a, cmds]]",
      "job:",
      "  script: [!reference [.b, cmds]]",
    );

    expect(migrate(text).text).toBe(renamed(text));
  });

  it("migrateYamlCommands reads a reference cycle once", () => {
    const text = lines(
      ".a:",
      "  cmds: [!reference [.a, cmds], echo]",
      "job:",
      "  script: [!reference [.a, cmds]]",
    );

    expect(migrate(text)).toEqual({ text, changes: [], manualSteps: [] });
  });

  it.each([
    ["a node that the file does not hold", "!reference [.missing, script]"],
    ["a path through an alias", "!reference [*a, script]"],
    ["no path", "!reference []"],
  ])("migrateYamlCommands gives a step for a command reference to %s", (_, reference) => {
    const text = `.x: &a .missing\n${job(reference)}`;

    expect(migrate(text).manualSteps).toEqual([
      { kind: "reference-not-read", location: `${FILE}:4`, reference },
    ]);
  });

  it("migrateYamlCommands gives no step for an unread reference that runs nothing", () => {
    const text = lines("job:", "  variables: !reference [.missing, variables]", "  script: [echo]");

    expect(migrate(text).manualSteps).toEqual([]);
  });

  // A chain deeper than the call stack once threw a RangeError in the walk of the values: an
  // alias chain did so in rc.16 too. The walk keeps its own stack now.
  const DEEP = 5000;
  const chain = (link: (index: number) => string): string =>
    Array.from({ length: DEEP }, (_, index) => link(index)).join("");
  it.each([
    [
      "aliases",
      `a0: &a0 [${GENERATOR}]\n${chain((index) => `a${index + 1}: &a${index + 1} [*a${index}]\n`)}`,
      `*a${DEEP}`,
    ],
    [
      "references",
      `.r0: [${GENERATOR}]\n${chain((index) => `.r${index + 1}: [!reference [.r${index}]]\n`)}`,
      `[!reference [.r${DEEP}]]`,
    ],
  ])("migrateYamlCommands reads a chain of %s deeper than the call stack", (_, head, use) => {
    const text = `${head}job:\n  script: ${use}\n`;

    expect(migrate(text).text).toBe(renamed(text));
  });

  it("migrateYamlCommands reads `!reference` of GitLab files only", () => {
    const text = lines(
      ".d:",
      `  cmds: [${GENERATOR}]`,
      "job:",
      "  script: [!reference [.d, cmds]]",
    );

    const read = yaml.read(text);
    const values =
      read.kind === "read" ? yamlDocumentValues(read.documents, DEFAULT_YAML_FILE) : [];

    expect(migrateYamlCommands(text, "ci.yml", values).text).toBe(text);
  });
});
