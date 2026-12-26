import { describe, expect, it } from "vitest";
import { createJsonTextReader } from "../../src/adapters/json-text/json-text.js";
import { createYamlTextReader } from "../../src/adapters/yaml-text/yaml-text.js";
import { fileMigrationFor } from "../../src/application/file-migrations.js";
import { NO_SOURCED_SCRIPTS } from "../../src/application/sourced-scripts.js";
import { NO_YAML_REACH } from "../../src/application/yaml-file-reach.js";
import { NO_CATALOG_PLAN } from "../../src/domain/catalog-plan.js";
import { NO_CALLED_MAKEFILES } from "../../src/domain/make-calls.js";
import { makefileMigrator } from "../../src/domain/makefile-migration.js";
import { migrateCommandLines } from "../../src/domain/script-migration.js";
import { QuotedStringScanner } from "../fakes/quoted-string-scanner.js";
import { StubCallbackRewriter } from "../fakes/stub-callback-rewriter.js";

/**
 * The command line of `sh -c "…"` is read as a word of the outer command and as a command of
 * its own, so a binary path in it gave the same step twice, in every reader. Each step of one
 * kind, place and text is kept once.
 */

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
  readers: { json: createJsonTextReader(), yaml: createYamlTextReader() },
};

/** The text `$(name)` of a make reference. */
const use = (name: string): string => ["$(", name, ")"].join("");
const lines = (...parts: string[]): string => `${parts.join("\n")}\n`;
const oldName = (location: string, word: string) => ({
  kind: "old-name-in-command",
  location,
  word,
});
const BINARY = "openapi-typescript";

function stepsOf(path: string, text: string) {
  const migrate = fileMigrationFor(path);
  if (migrate === undefined) {
    throw new Error(`no migration reads ${path}`);
  }
  return migrate(text, path, context).manualSteps;
}

describe("fileMigrationFor and a step that one place gives twice", () => {
  it.each([
    [
      "a Makefile with sh -c",
      "Makefile",
      lines("gen:", `\tsh -c "${use("BIN")}/${BINARY}"`),
      oldName("Makefile:2", `${use("BIN")}/${BINARY}`),
    ],
    [
      "a Makefile with bash -c",
      "Makefile",
      lines("gen:", `\tbash -c '${use("BIN")}/${BINARY}'`),
      oldName("Makefile:2", `${use("BIN")}/${BINARY}`),
    ],
    [
      "a justfile with sh -c",
      "justfile",
      lines("gen:", `    sh -c "{{BIN}}/${BINARY}"`),
      oldName("justfile:2", `{{BIN}}/${BINARY}`),
    ],
    [
      "a shell script with bash -c",
      "gen.sh",
      lines(`bash -c '/opt/bin/${BINARY}'`),
      oldName("gen.sh:1", `/opt/bin/${BINARY}`),
    ],
  ])("fileMigrationFor gives one step for %s", (_, path, text, step) => {
    const steps = stepsOf(path, text);

    expect(steps).toEqual([step]);
  });

  it("fileMigrationFor keeps one step for each line that names the binary", () => {
    const text = lines(`bash -c '/opt/bin/${BINARY}'`, `bash -c '/opt/bin/${BINARY}'`);

    const steps = stepsOf("gen.sh", text);

    expect(steps).toEqual([
      oldName("gen.sh:1", `/opt/bin/${BINARY}`),
      oldName("gen.sh:2", `/opt/bin/${BINARY}`),
    ]);
  });

  it("fileMigrationFor keeps the steps of different words on one line", () => {
    const steps = stepsOf("gen.sh", lines(`chronic ${BINARY} /opt/bin/${BINARY}`));

    expect(steps).toEqual([oldName("gen.sh:1", BINARY), oldName("gen.sh:1", `/opt/bin/${BINARY}`)]);
  });

  it("fileMigrationFor gives one step for one word written twice on a line", () => {
    const text = lines(`chronic /opt/bin/${BINARY} /opt/bin/${BINARY}`);
    const step = oldName("gen.sh:1", `/opt/bin/${BINARY}`);

    const read = migrateCommandLines(text, "gen.sh").manualSteps;
    const steps = stepsOf("gen.sh", text);

    expect(read).toEqual([step, step]);
    expect(steps).toEqual([step]);
  });
});
