import { describe, expect, it } from "vitest";
import { createYamlTextReader } from "../../../src/adapters/yaml-text/yaml-text.js";
import { usedDocumentValues } from "../../../src/domain/config-documents.js";
import { migrateJustfile } from "../../../src/domain/justfile-migration.js";
import { migrateCommand } from "../../../src/domain/script-migration.js";
import { aliasUseClass } from "../../../src/domain/yaml-alias-classes.js";
import { DEFAULT_YAML_FILE } from "../../../src/domain/yaml-environments.js";
import { migrateYamlCommands } from "../../../src/domain/yaml-migration.js";

/**
 * A generator pinned with a version that an expansion or a hole gives runs a pinned generator
 * whatever the value: it gets the `versioned-command` step, as in rc.16, not the step for a
 * word the tool cannot read.
 */

const kinds = (migrated: { readonly manualSteps: readonly { kind: string }[] }): string[] =>
  migrated.manualSteps.map((step) => step.kind);
const workflow = (run: string, strategy = ""): string[] => {
  const text = `jobs:\n  a:\n${strategy}    steps:\n      - run: ${run}\n`;
  const read = createYamlTextReader().read(text);
  const strings =
    read.kind === "read"
      ? usedDocumentValues(read.documents, aliasUseClass(DEFAULT_YAML_FILE))
      : [];
  return kinds(migrateYamlCommands(text, "ci.yml", strings));
};
const VERSIONED = ["versioned-command"];
/** `${{ body }}` and `${NAME}`, built so that no plain string holds the text `${`. */
const expression = (body: string): string => ["$", "{{ ", body, " }}"].join("");
const braced = (name: string): string => ["$", "{", name, "}"].join("");

describe("a generator pinned by an expansion", () => {
  it.each([
    ["a shell variable", "npx openapi-typescript@$V api.yaml"],
    ["a braced variable after a major version", `npx openapi-typescript@7.${braced("V")} api.yaml`],
  ])("migrateCommand gives the pinned step for a version from %s", (_, line) => {
    expect(kinds(migrateCommand(`${line}\n`, "gen.sh"))).toEqual(VERSIONED);
  });

  it("migrateYamlCommands gives the pinned step for a version from an input", () => {
    expect(workflow(`npx openapi-typescript@${expression("inputs.v")} api.yaml`)).toEqual(
      VERSIONED,
    );
  });

  it("migrateYamlCommands gives one pinned step for a version from a matrix", () => {
    const strategy = "    strategy:\n      matrix:\n        v: ['7']\n";

    expect(workflow(`npx openapi-typescript@${expression("matrix.v")} api.yaml`, strategy)).toEqual(
      VERSIONED,
    );
  });

  it("migrateJustfile gives the pinned step for a version from an interpolation", () => {
    const text = "v := '7'\ngen:\n    npx openapi-typescript@{{v}} api.yaml\n";

    expect(kinds(migrateJustfile(text, "justfile"))).toEqual(VERSIONED);
  });

  it("migrateCommand gives no pinned step for another package pinned by a variable", () => {
    expect(kinds(migrateCommand("npx openapi-typescript-codegen@$V api.yaml\n", "gen.sh"))).toEqual(
      [],
    );
  });
});
