import { describe, expect, it } from "vitest";
import { createYamlTextReader } from "../../src/adapters/yaml-text/yaml-text.js";
import { type DocumentValue, usedDocumentValues } from "../../src/domain/config-documents.js";
import { aliasUseClass } from "../../src/domain/yaml-alias-classes.js";
import { COMPOSE_FILE } from "../../src/domain/yaml-environments.js";
import { migrateYamlCommands } from "../../src/domain/yaml-migration.js";

const yaml = createYamlTextReader();
function valuesOf(text: string): DocumentValue[] {
  const read = yaml.read(text);
  return read.kind === "read"
    ? usedDocumentValues(read.documents, aliasUseClass(COMPOSE_FILE))
    : [];
}

const lines = (...parts: string[]): string => `${parts.join("\n")}\n`;
/** A workflow expression whose value has blanks in it. */
const WORKSPACE = ["$", "{{ github.workspace }}"].join("");
const migrateCompose = (text: string) =>
  migrateYamlCommands(text, "compose.yaml", valuesOf(text), COMPOSE_FILE);
const migrateYaml = (text: string, file: string) => migrateYamlCommands(text, file, valuesOf(text));
const renamed = (text: string): string =>
  text.replaceAll("openapi-typescript", "openapi-typesafe").replaceAll("-it", "--immutable");

describe("migrateYamlCommands and merge keys", () => {
  // A later alias of a class refers to the strings where they are given (ADR-048, review round 5).
  it("migrateYamlCommands reads an aliased item of an entrypoint list in each service", () => {
    const text = lines(
      "x-tool: &tool tool",
      "services:",
      "  a: { entrypoint: [*tool, other] }",
      "  b: { entrypoint: [*tool, openapi-typescript, api.yaml, -it] }",
    );

    const migrated = migrateCompose(text);

    expect(migrated.text).toBe(text);
    expect(migrated.manualSteps).toEqual([
      { kind: "old-name-in-command", location: "compose.yaml:4", word: "openapi-typescript" },
    ]);
  });

  // A merge of a map written in place gives its keys as merged ones, which own keys override.
  it("migrateYamlCommands lets an own key override a merged map written in place", () => {
    const text = lines(
      "services:",
      "  gen:",
      '    <<: { entrypoint: ["npx", "openapi-typescript"], command: ["api.yaml", "-it"] }',
      '    command: ["other.yaml"]',
    );

    const migrated = migrateCompose(text);

    expect(migrated.text).toBe(text.replace("openapi-typescript", "openapi-typesafe"));
    expect(migrated.manualSteps).toEqual([]);
  });

  it("migrateYamlCommands pairs a merged entrypoint with the service's own command", () => {
    const text = lines(
      "x-gen: &gen",
      "  image: node:22",
      '  entrypoint: ["npx", "openapi-typescript"]',
      "services:",
      "  gen:",
      "    <<: *gen",
      '    command: ["api.yaml", "-it"]',
    );

    const migrated = migrateCompose(text);

    expect(migrated.text).toBe(renamed(text));
    expect(migrated.manualSteps).toEqual([]);
  });

  it("migrateYamlCommands renames a merged entrypoint once for each service that merges it", () => {
    const text = lines(
      "x-gen: &gen",
      '  entrypoint: ["npx", "openapi-typescript"]',
      "services:",
      "  a:",
      "    <<: *gen",
      '    command: ["a.yaml", "-it"]',
      "  b:",
      "    <<: *gen",
      '    command: ["b.yaml", "-it"]',
    );

    const migrated = migrateCompose(text);

    expect(migrated.text).toBe(renamed(text));
    expect(migrated.changes.filter((change) => change.kind === "command-renamed")).toHaveLength(1);
  });

  it("migrateYamlCommands lets the service's own entrypoint override a merged one", () => {
    const text = lines(
      "x-gen: &gen",
      '  entrypoint: ["npx", "openapi-typescript"]',
      "services:",
      "  gen:",
      "    <<: *gen",
      '    entrypoint: ["echo"]',
      '    command: ["api.yaml", "-it"]',
    );

    expect(migrateCompose(text).text).toContain('command: ["api.yaml", "-it"]');
  });

  it("migrateYamlCommands lets the service's own command override a merged one", () => {
    const text = lines(
      "x-gen: &gen",
      '  entrypoint: ["npx", "openapi-typescript"]',
      '  command: ["old.yaml"]',
      "services:",
      "  gen:",
      "    <<: *gen",
      '    command: ["api.yaml", "-it"]',
    );

    expect(migrateCompose(text).text).toBe(renamed(text));
  });
  it("migrateYamlCommands pairs the service's own keys written around its merge key", () => {
    const text = lines(
      "x-gen: &gen",
      '  command: ["old.yaml"]',
      "services:",
      "  gen:",
      '    command: ["api.yaml", "-it"]',
      "    <<: *gen",
      '    entrypoint: ["npx", "openapi-typescript"]',
    );

    expect(migrateCompose(text).text).toBe(renamed(text));
  });

  it("migrateYamlCommands takes a key from the first map of a merge list", () => {
    const text = lines(
      "x-a: &a",
      '  entrypoint: ["npx", "openapi-typescript"]',
      "x-b: &b",
      '  entrypoint: ["echo"]',
      "services:",
      "  gen:",
      "    <<: [*a, *b]",
      '    command: ["api.yaml", "-it"]',
    );

    expect(migrateCompose(text).text).toBe(renamed(text));
  });

  it.each([
    ["an empty list", "entrypoint: []"],
    ["null", "entrypoint: null"],
    ["no value", "entrypoint:"],
    ["!reset", "entrypoint: !reset []"],
    ["an empty map", "entrypoint: {}"],
    ["an empty string", 'entrypoint: ""'],
  ])("migrateYamlCommands lets an own entrypoint of %s override a merged one", (_, entrypoint) => {
    const text = lines(
      "x-gen: &gen",
      '  entrypoint: ["npx", "openapi-typescript"]',
      "services:",
      "  search:",
      "    <<: *gen",
      `    ${entrypoint}`,
      '    command: ["grep", "-it", "todo", "src"]',
    );

    const migrated = migrateCompose(text);

    expect(migrated.text).toContain('command: ["grep", "-it", "todo", "src"]');
    expect(migrated.manualSteps).toEqual([]);
  });

  it("migrateYamlCommands lets an own empty command override a merged one", () => {
    const text = lines(
      "x-args: &args",
      '  command: ["-it", "a.txt"]',
      "services:",
      "  gen:",
      "    <<: *args",
      '    entrypoint: ["npx", "openapi-typesafe"]',
      "    command: []",
    );

    expect(migrateCompose(text).text).toBe(text);
  });
});

describe("migrateYamlCommands and Docker action arguments", () => {
  it("migrateYamlCommands renames the args of a docker:// step with a quoted blank in them", () => {
    const text = lines(
      "on: push",
      "jobs:",
      "  a:",
      "    runs-on: ubuntu-latest",
      "    steps:",
      "      - uses: docker://node:22",
      "        with:",
      "          entrypoint: npx",
      `          args: openapi-typescript api.yaml -it -o "${WORKSPACE}/a.ts"`,
    );

    expect(migrateYaml(text, "ci.yml").text).toBe(renamed(text));
  });

  it("migrateYamlCommands reads a quoted command line in the args of a shell entrypoint", () => {
    const text = lines(
      "runs:",
      "  using: docker",
      "  image: docker://node:22",
      "  entrypoint: sh",
      '  args: -c "npx openapi-typescript api.yaml -it"',
    );

    expect(migrateYaml(text, "action.yml").text).toBe(renamed(text));
  });

  it("migrateYamlCommands reads a string command with a quoted blank after its entrypoint", () => {
    const text = lines(
      "services:",
      "  echo:",
      '    entrypoint: ["sh", "-c", "echo \\"$0\\""]',
      '    command: openapi-typescript -it "a b.txt"',
    );

    expect(migrateCompose(text).text).toBe(text);
  });

  it("migrateYamlCommands renames the args of a Docker action after its entrypoint", () => {
    const text = lines(
      "name: gen",
      "runs:",
      "  using: docker",
      "  image: docker://node:22",
      "  entrypoint: npx openapi-typescript",
      '  args: ["api.yaml", "-it"]',
    );

    expect(migrateYaml(text, "action.yml").text).toBe(renamed(text));
  });

  it("migrateYamlCommands renames the args of a docker:// step after its entrypoint", () => {
    const text = lines(
      "on: push",
      "jobs:",
      "  a:",
      "    runs-on: ubuntu-latest",
      "    steps:",
      "      - uses: docker://node:22",
      "        with:",
      "          entrypoint: npx",
      "          args: openapi-typescript api.yaml -it",
    );

    expect(migrateYaml(text, "ci.yml").text).toBe(renamed(text));
  });

  it("migrateYamlCommands renames the args of a Kubernetes command written after them", () => {
    const text = lines(
      "spec:",
      "  containers:",
      "    - name: gen",
      '      args: ["api.yaml", "-it"]',
      '      command: ["npx", "openapi-typescript"]',
    );

    expect(migrateYaml(text, "pod.yaml").text).toBe(renamed(text));
  });
});
