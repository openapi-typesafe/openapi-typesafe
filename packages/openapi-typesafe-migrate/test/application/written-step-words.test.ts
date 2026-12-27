import { describe, expect, it } from "vitest";
import { createJsonTextReader } from "../../src/adapters/json-text/json-text.js";
import { createYamlTextReader } from "../../src/adapters/yaml-text/yaml-text.js";
import { migrateProject } from "../../src/application/migrate-project.js";
import { migrateJustfile } from "../../src/domain/justfile-migration.js";
import { migrateMakefile } from "../../src/domain/makefile-migration.js";
import { InMemoryProjectFiles } from "../fakes/in-memory-project-files.js";
import { QuotedStringScanner } from "../fakes/quoted-string-scanner.js";
import { RecordingLogger } from "../fakes/recording-logger.js";
import { StubCallbackRewriter } from "../fakes/stub-callback-rewriter.js";

/**
 * A Makefile and a justfile are read with each expansion masked (`$(BIN)` as `$_____`). Steps
 * once named the masked word; they name the word as the file writes it.
 */

/** The text `$(name)` of a make reference. */
const use = (name: string): string => ["$(", name, ")"].join("");
/** The text `${name}` of a braced reference. */
const braced = (name: string): string => ["${", name, "}"].join("");
const lines = (...parts: string[]): string => `${parts.join("\n")}\n`;
const oldName = (location: string, word: string) => ({
  kind: "old-name-in-command",
  location,
  word,
});
const BINARY = "openapi-typescript";
const OLD_FILE = "node_modules/openapi-typescript/bin/cli.js";

describe("migrateMakefile and the words its steps name", () => {
  it.each([
    ["a make reference", `${use("BIN")}/${BINARY} a.yaml`, `${use("BIN")}/${BINARY}`],
    ["a braced reference", `${braced("BIN")}/${BINARY} a.yaml`, `${braced("BIN")}/${BINARY}`],
    ["make's $$", `$$X/${BINARY} a.yaml`, `$$X/${BINARY}`],
    ["a quoted reference", `"${use("BIN")}"/${BINARY} a.yaml`, `"${use("BIN")}"/${BINARY}`],
    ["an argument", `chronic ${use("BIN")}/${BINARY}`, `${use("BIN")}/${BINARY}`],
    // The shared policy reads a value with an expansion as a command line, as in gen.sh.
    ["a passed variable", `make GEN=${use("B")}/${BINARY}`, `${use("B")}/${BINARY}`],
    ["a glued reference", `${BINARY}${use("V")} a.yaml -it`, `${BINARY}${use("V")}`],
    ["a glued braced reference", `chronic ${BINARY}${braced("V")}`, `${BINARY}${braced("V")}`],
  ])("migrateMakefile names %s as written", (_, command, word) => {
    const result = migrateMakefile(lines("gen:", `\t${command}`), "Makefile");

    expect(result.manualSteps).toEqual([oldName("Makefile:2", word)]);
  });

  it("migrateMakefile names a word of a command line in a string as written", () => {
    // The word is named by its own span: a read from its start in the masked text would run on
    // past the closing quote. The quoted line holds the command, so only the inner word counts.
    const text = lines("gen:", `\tsh -c "${use("BIN")}/${BINARY}"`);

    const result = migrateMakefile(text, "Makefile");

    expect(result.manualSteps).toEqual([oldName("Makefile:2", `${use("BIN")}/${BINARY}`)]);
  });

  it("migrateMakefile names a reference in a variable's value as written", () => {
    const text = lines(`GEN = ${use("BIN")}/${BINARY}`, "gen:", `\t${use("GEN")} a.yaml`);

    const result = migrateMakefile(text, "Makefile");

    expect(result.manualSteps).toEqual([oldName("Makefile:1", `${use("BIN")}/${BINARY}`)]);
  });

  it("migrateMakefile names the old package file as written", () => {
    const text = lines("gen:", `\t${use("ROOT")}/${OLD_FILE} a.yaml`);

    const result = migrateMakefile(text, "Makefile");

    expect(result.manualSteps).toEqual([
      { kind: "old-package-file", location: "Makefile:2", path: `${use("ROOT")}/${OLD_FILE}` },
    ]);
  });
});

describe("migrateJustfile and the words its steps name", () => {
  it.each([
    ["an interpolation", `{{BIN}}/${BINARY} a.yaml`, `{{BIN}}/${BINARY}`],
    ["an interpolation with blanks", `{{ BIN }}/${BINARY} a.yaml`, `{{ BIN }}/${BINARY}`],
    ["a glued interpolation", `chronic ${BINARY}{{V}} a.yaml`, `${BINARY}{{V}}`],
    ["a quoted interpolation", `"{{BIN}}/${BINARY}" a.yaml`, `"{{BIN}}/${BINARY}"`],
  ])("migrateJustfile names %s as written", (_, command, word) => {
    const result = migrateJustfile(lines("gen:", `    ${command}`), "justfile");

    expect(result.manualSteps).toEqual([oldName("justfile:2", word)]);
  });

  it("migrateJustfile names a word of a string as the string writes it", () => {
    const text = lines(`GEN := "chronic ${BINARY}"`, "gen:", "    {{GEN}} a.yaml");

    const result = migrateJustfile(text, "justfile");

    expect(result.manualSteps).toEqual([oldName("justfile:1", BINARY)]);
  });

  it("migrateJustfile names the old package file as written", () => {
    const text = lines("gen:", `    {{ROOT}}/${OLD_FILE} a.yaml`);

    const result = migrateJustfile(text, "justfile");

    expect(result.manualSteps).toEqual([
      { kind: "old-package-file", location: "justfile:2", path: `{{ROOT}}/${OLD_FILE}` },
    ]);
  });
});

async function stepsOf(project: Readonly<Record<string, string>>, path: string) {
  const dependencies = {
    files: new InMemoryProjectFiles(project),
    rewriter: new StubCallbackRewriter(),
    scanner: new QuotedStringScanner(),
    readers: { json: createJsonTextReader(), yaml: createYamlTextReader() },
    logger: new RecordingLogger(),
  };
  const result = await migrateProject(dependencies, { version: "1.0.0", isWrite: true });
  return result.files.find((file) => file.path === path)?.manualSteps;
}

describe("migrateProject and the words that steps in an included file name", () => {
  it("migrateProject names a word of an included file as that file writes it", async () => {
    const project = {
      Makefile: lines("ROOT := tools", "include tools.mk"),
      "tools.mk": lines("gen:", `\t${use("BIN")}/${BINARY} a.yaml`),
    };

    const steps = await stepsOf(project, "tools.mk");

    expect(steps).toEqual([oldName("tools.mk:2", `${use("BIN")}/${BINARY}`)]);
  });
});
