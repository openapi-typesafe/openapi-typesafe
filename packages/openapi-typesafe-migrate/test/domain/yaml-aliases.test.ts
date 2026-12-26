import { describe, expect, it } from "vitest";
import { createJsonTextReader } from "../../src/adapters/json-text/json-text.js";
import { createYamlTextReader } from "../../src/adapters/yaml-text/yaml-text.js";
import { fileMigrationFor } from "../../src/application/file-migrations.js";
import { NO_SOURCED_SCRIPTS } from "../../src/application/sourced-scripts.js";
import { NO_YAML_REACH } from "../../src/application/yaml-file-reach.js";
import { NO_CATALOG_PLAN } from "../../src/domain/catalog-plan.js";
import { type TreeNode, usedDocumentValues } from "../../src/domain/config-documents.js";
import { NO_CALLED_MAKEFILES } from "../../src/domain/make-calls.js";
import { makefileMigrator } from "../../src/domain/makefile-migration.js";
import { aliasUseClass } from "../../src/domain/yaml-alias-classes.js";
import { DEFAULT_YAML_FILE, GITLAB_CI_FILE } from "../../src/domain/yaml-environments.js";
import { migrateYamlCommands } from "../../src/domain/yaml-migration.js";
import { QuotedStringScanner } from "../fakes/quoted-string-scanner.js";
import { StubCallbackRewriter } from "../fakes/stub-callback-rewriter.js";

const yaml = createYamlTextReader();
const context = {
  version: "1.0.0",
  catalogs: NO_CATALOG_PLAN,
  manifests: [],
  aliases: [],
  apiDescriptionParts: new Set<string>(),
  yamlReach: NO_YAML_REACH,
  makefiles: makefileMigrator(NO_CALLED_MAKEFILES),
  linkedFiles: new Set<string>(),
  keptBodies: new Map(),
  heldValues: new Map(),
  sourcedScripts: NO_SOURCED_SCRIPTS,
  rewriter: new StubCallbackRewriter(),
  scanner: new QuotedStringScanner(),
  readers: { json: createJsonTextReader(), yaml },
};
const lines = (...parts: string[]): string => `${parts.join("\n")}\n`;

function documentsOf(text: string): readonly TreeNode[] {
  const read = yaml.read(text);
  if (read.kind !== "read") {
    throw new Error(`expected ${text} to be read`);
  }
  return read.documents;
}

const renamedAll = (text: string): string =>
  text.replace("openapi-typescript", "openapi-typesafe").replace("-it", "--immutable");

const migrated = (text: string): ReturnType<typeof migrateYamlCommands> =>
  migrateYamlCommands(
    text,
    ".gitlab-ci.yml",
    usedDocumentValues(documentsOf(text), aliasUseClass(GITLAB_CI_FILE)),
    GITLAB_CI_FILE,
  );

describe("migrateYamlCommands and YAML aliases", () => {
  // An alias that refers to an earlier place gives its variables to its own part of the file.
  it("migrateYamlCommands gives a later step the variables of an aliased env map", () => {
    const text = lines(
      "jobs:",
      "  a:",
      "    steps:",
      "      - env: &e",
      "          GEN: npx openapi-typescript",
      "        run: echo",
      "      - env: *e",
      "        run: $GEN api.yaml -it",
    );

    const result = migrateYamlCommands(
      text,
      "ci.yml",
      usedDocumentValues(documentsOf(text), aliasUseClass(DEFAULT_YAML_FILE)),
    );

    expect(result.text).toBe(renamedAll(text));
    expect(result.manualSteps).toEqual([]);
  });

  it("migrateYamlCommands gives every job that merges an anchor its variables", () => {
    const text = lines(
      ".d: &d",
      "  variables:",
      "    GEN: npx openapi-typescript",
      "job1:",
      "  <<: *d",
      "  script: [echo]",
      "job2:",
      "  <<: *d",
      "  script: [$GEN api.yaml -it]",
    );

    expect(migrated(text).text).toBe(renamedAll(text));
  });

  it("migrateYamlCommands migrates a script anchor where its text is", () => {
    const text = lines(
      ".gen_scripts: &gen_scripts",
      "  - npx openapi-typescript api.yaml -it",
      "types:",
      "  script:",
      "    - *gen_scripts",
      "    - git diff --exit-code",
    );

    expect(migrated(text).text).toBe(
      text.replace("openapi-typescript api.yaml -it", "openapi-typesafe api.yaml --immutable"),
    );
  });

  it("migrateYamlCommands migrates a script that two command keys use once", () => {
    const text = lines(
      "a:",
      "  script: &gen [npx openapi-typescript api.yaml -it]",
      "b: { script: *gen }",
      "c: { before_script: *gen }",
    );

    const result = migrated(text);

    expect(result.text).toBe(
      text.replace("typescript api.yaml -it", "typesafe api.yaml --immutable"),
    );
    expect(result.changes).toHaveLength(2);
  });

  it("migrateYamlCommands reads an env map that an alias uses once", () => {
    const text = lines(
      ".env: &env { GEN: npx openapi-typescript }",
      "jobs:",
      "  a: { env: *env, steps: [{ run: $GEN a.yaml -it }] }",
      "  b: { env: *env }",
    );

    expect(migrated(text).text).toBe(
      lines(
        ".env: &env { GEN: npx openapi-typesafe }",
        "jobs:",
        "  a: { env: *env, steps: [{ run: $GEN a.yaml --immutable }] }",
        "  b: { env: *env }",
      ),
    );
  });

  it("migrateYamlCommands leaves an anchor that no command key uses", () => {
    const text = lines(".notes: &notes [made by openapi-typescript -it]", "about: *notes");

    expect(migrated(text).text).toBe(text);
  });
});

describe("fileMigrationFor and YAML aliases", () => {
  it("fileMigrationFor migrates the anchors that a CI file and a Taskfile use as commands", () => {
    const ci = lines(".s: &s [npx openapi-typescript a.yaml]", "job: { script: *s }");
    const task = lines(".c: &c npx openapi-typescript a.yaml", "tasks: { gen: { cmds: [*c] } }");

    const files = [
      [".gitlab-ci.yml", ci],
      ["Taskfile.yml", task],
    ] as const;

    for (const [name, text] of files) {
      const migrated = fileMigrationFor(name)?.(text, name, context).text;
      expect(migrated).toBe(text.replace("openapi-typescript", "openapi-typesafe"));
    }
  });
});
