import { describe, expect, it } from "vitest";
import { createYamlTextReader } from "../../src/adapters/yaml-text/yaml-text.js";
import { type DocumentValue, usedDocumentValues } from "../../src/domain/config-documents.js";
import { aliasUseClass } from "../../src/domain/yaml-alias-classes.js";
import {
  COMPOSE_FILE,
  DEFAULT_YAML_FILE,
  GITLAB_CI_FILE,
  type YamlCommandFile,
} from "../../src/domain/yaml-environments.js";
import { migrateYamlCommands } from "../../src/domain/yaml-migration.js";

/** Data strings of YAML files: a step for each command of an old package, never a rename. */

const yaml = createYamlTextReader();
function valuesOf(text: string, kind: YamlCommandFile): DocumentValue[] {
  const read = yaml.read(text);
  return read.kind === "read" ? usedDocumentValues(read.documents, aliasUseClass(kind)) : [];
}

const lines = (...parts: string[]): string => `${parts.join("\n")}\n`;
const migrate = (text: string, kind: YamlCommandFile = DEFAULT_YAML_FILE) =>
  migrateYamlCommands(text, "f.yml", valuesOf(text, kind), kind);
const step = (line: number, word = "openapi-typescript") => ({
  kind: "old-name-in-command",
  location: `f.yml:${line}`,
  word,
});

describe("migrateYamlCommands and data strings", () => {
  it("migrateYamlCommands gives a step for each command of an old package in data", () => {
    const text = lines("note: 'npx openapi-typescript a.yaml -it && openapi-typescript b.yaml'");

    const migrated = migrate(text);

    expect(migrated.text).toBe(text);
    expect(migrated.manualSteps).toEqual([step(1), step(1)]);
  });

  it("migrateYamlCommands reads a data string with a hole of the file's tool", () => {
    const text = lines(`name: "npx openapi-typescript ${["$", "{{ inputs.spec }}"].join("")}"`);

    expect(migrate(text).manualSteps).toEqual([step(1)]);
  });

  it("migrateYamlCommands names the Source word of an escaped data string", () => {
    const text = lines('note: "npx openapi-\\x74ypescript a.yaml"');

    expect(migrate(text).manualSteps).toEqual([step(1, "openapi-\\x74ypescript")]);
  });

  it("migrateYamlCommands gives one step for a data string that two places use", () => {
    const text = lines('.x: &a "npx openapi-typescript a.yaml"', "include:", "  - local: *a");

    expect(migrate(text, GITLAB_CI_FILE).manualSteps).toEqual([step(1)]);
  });

  it.each([
    [
      "a matrix value",
      lines(
        "jobs:",
        "  a:",
        "    strategy:",
        "      matrix:",
        "        x: [npx openapi-typescript a]",
      ),
      DEFAULT_YAML_FILE,
    ],
    [
      "a GitLab matrix value",
      lines("a:", "  parallel:", "    matrix:", "      - X: [npx openapi-typescript a]"),
      GITLAB_CI_FILE,
    ],
    [
      "a health check test",
      lines("services:", "  a:", "    healthcheck:", "      test: [CMD, npx, openapi-typescript]"),
      COMPOSE_FILE,
    ],
  ])("migrateYamlCommands reads %s by its own reader, not as data", (_, text, kind) => {
    expect(migrate(text, kind).manualSteps).toEqual([]);
  });
});
