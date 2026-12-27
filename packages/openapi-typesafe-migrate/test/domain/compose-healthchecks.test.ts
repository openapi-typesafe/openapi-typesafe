import { describe, expect, it } from "vitest";
import { createYamlTextReader } from "../../src/adapters/yaml-text/yaml-text.js";
import { healthCheckTests } from "../../src/domain/compose-healthchecks.js";
import { type DocumentString, usedDocumentStrings } from "../../src/domain/config-documents.js";
import { aliasUseClass } from "../../src/domain/yaml-alias-classes.js";
import { COMPOSE_FILE, DEFAULT_YAML_FILE } from "../../src/domain/yaml-environments.js";
import { migrateYamlCommands } from "../../src/domain/yaml-migration.js";

const yaml = createYamlTextReader();
function stringsOf(text: string): DocumentString[] {
  const read = yaml.read(text);
  return read.kind === "read"
    ? usedDocumentStrings(read.documents, aliasUseClass(COMPOSE_FILE))
    : [];
}

const service = (test: string): string =>
  `services:\n  api:\n    image: node\n    healthcheck:\n      test: ${test}\n`;
const migrateCompose = (text: string) =>
  migrateYamlCommands(text, "compose.yaml", stringsOf(text), COMPOSE_FILE);
const renamed = (text: string): string =>
  text.replaceAll("openapi-typescript", "openapi-typesafe").replaceAll("-it", "--immutable");

describe("healthCheckTests", () => {
  it("healthCheckTests gives the shell values and the exec words of each form", () => {
    const text = [
      "services:",
      "  a: { healthcheck: { test: npx x } }",
      "  b: { healthcheck: { test: [CMD-SHELL, npx y] } }",
      "  c: { healthcheck: { test: [CMD, npx, z] } }",
      "  d: { healthcheck: { test: [NONE] } }",
      "  e: { command: [CMD, npx] }",
      "  f: { x-check: { test: npx w } }",
      "",
    ].join("\n");

    const tests = healthCheckTests(stringsOf(text));

    expect(tests.shellValues.map(({ value }) => value)).toEqual(["npx x", "npx y"]);
    expect(tests.execForms.map((words) => words.map(({ value }) => value))).toEqual([["npx", "z"]]);
  });

  // Only a `test` under a `healthcheck` is a health check: another `test` key is data.
  it("healthCheckTests reads no `test` key outside a health check", () => {
    const text = "services:\n  a: { labels: { test: npx x }, x-ci: { test: [CMD, npx, y] } }\n";

    const tests = healthCheckTests(stringsOf(text));

    expect([tests.shellValues, tests.execForms]).toEqual([[], []]);
  });

  it("healthCheckTests reads an aliased list once", () => {
    const text = [
      "x: &t [CMD, npx, z]",
      "services:",
      "  a: { healthcheck: { test: *t } }",
      "  b: { healthcheck: { test: *t } }",
      "",
    ].join("\n");

    expect(healthCheckTests(stringsOf(text)).execForms).toHaveLength(1);
  });
});

describe("migrateYamlCommands and a Compose health check", () => {
  it.each([
    ["a string", "npx openapi-typescript a.yaml -it"],
    ["a CMD-SHELL list", '["CMD-SHELL", "npx openapi-typescript a.yaml -it"]'],
    ["a CMD list", '["CMD", "npx", "openapi-typescript", "a.yaml", "-it"]'],
  ])("migrateYamlCommands migrates the generator in %s", (_, test) => {
    const text = service(test);

    expect(migrateCompose(text).text).toBe(renamed(text));
  });

  it("migrateYamlCommands reads a CMD-SHELL script with Compose's $$ as $", () => {
    const text = [
      "services:",
      "  api:",
      "    environment:",
      "      GEN: npx openapi-typescript a.yaml",
      "    healthcheck:",
      '      test: ["CMD-SHELL", "$$GEN -it"]',
      "",
    ].join("\n");

    expect(migrateCompose(text).text).toBe(renamed(text));
  });

  it.each([
    ["NONE", '["NONE", "npx openapi-typescript a.yaml"]'],
    ["a sentence in CMD", '["CMD", "echo", "openapi-typescript is used"]'],
  ])("migrateYamlCommands runs nothing for %s", (_, test) => {
    const text = service(test);

    expect(migrateCompose(text).text).toBe(text);
  });

  it("migrateYamlCommands reads a health check only in a Compose file", () => {
    const text = service("npx openapi-typescript a.yaml");

    const migrated = migrateYamlCommands(text, "x.yml", stringsOf(text), DEFAULT_YAML_FILE);

    expect(migrated.text).toBe(text);
  });
});
