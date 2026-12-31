import { describe, expect, it } from "vitest";
import { type CalledMakefiles, NO_CALLED_MAKEFILES } from "../../src/domain/make-calls.js";
import { readMakeLines } from "../../src/domain/make-lines.js";
import { folderEntriesOf } from "../../src/domain/make-wildcards.js";
import { migrateMakefile } from "../../src/domain/makefile-migration.js";

/**
 * Make joins a continued line with a blank before it reads a directive (read.c
 * `collapse_continuations`), so a backslash right after the directive's word ends the word. Each
 * case was checked against GNU make 4.4.1 (`make -n`).
 */

const lines = (...parts: string[]): string => `${parts.join("\n")}\n`;

/** The text `$(name)` of a make reference. */
const use = (name: string): string => ["$(", name, ")"].join("");

const CONTINUED = "\\\n";
const GEN_TOOL = "GEN := npx openapi-typescript";
const RECIPE = lines("gen:", `\t${use("GEN")} run -it x`);

/** The project files a Makefile can include, by path. */
const projectFiles = (files: Readonly<Record<string, string>>): CalledMakefiles => ({
  ...NO_CALLED_MAKEFILES,
  includedText: (path) => files[path],
  folderEntries: folderEntriesOf(Object.keys(files)),
  isListed: (path) => Object.hasOwn(files, path),
});

const migrated = (text: string, called: CalledMakefiles = NO_CALLED_MAKEFILES) =>
  migrateMakefile(text, "Makefile", called);

describe("readMakeLines and directives whose word a continuation ends", () => {
  it.each([
    ["include", `include${CONTINUED}  mk/local.mk`],
    ["-include", `-include${CONTINUED}mk/local.mk`],
    ["sinclude", `sinclude${CONTINUED}\tmk/local.mk`],
    ["include with a vertical tab", "include\vmk/local.mk"],
  ])("readMakeLines reads %s and its continued path", (_, written) => {
    const [include] = readMakeLines(lines(written)).includes;

    expect(include?.paths.map(({ text }) => text)).toEqual(["mk/local.mk"]);
  });

  it("readMakeLines reads continued conditional directives as make does", () => {
    const text = lines(
      ...[`ifdef${CONTINUED}CI`, "A := 1", `else${CONTINUED}ifeq (a,b)`, "A := 2"],
      ...[`endif${CONTINUED}`, ""],
    );

    expect(readMakeLines(text).conditionals.map(({ kind }) => kind)).toEqual([
      "if",
      "else-if",
      "endif",
    ]);
  });

  it.each([
    ["a name", `GEN${CONTINUED} := x`, ["GEN", ":="]],
    ["override", `override${CONTINUED}GEN := x`, ["GEN", ":="]],
    ["export", `export${CONTINUED}GEN := x`, ["GEN", ":="]],
    ["undefine", `undefine${CONTINUED}GEN`, ["GEN", "="]],
    ["define", lines(`define${CONTINUED}GEN`, "x", "endef"), ["GEN", "="]],
    ["define's operator", lines(`define GEN${CONTINUED}:=`, "x", "endef"), ["GEN", ":="]],
    ["define and a vertical tab", lines("define\vGEN", "x", "endef"), ["GEN", "="]],
    ["undefine and a form feed", "undefine\fGEN", ["GEN", "="]],
  ])("readMakeLines reads an assignment after a continued %s", (_, written, expected) => {
    const [assignment] = readMakeLines(lines(written)).assignments;

    expect([assignment?.name, assignment?.operator]).toEqual(expected);
  });

  it("readMakeLines reads a continued override as an override", () => {
    const [assignment] = readMakeLines(lines(`override${CONTINUED}GEN := x`)).assignments;

    expect(assignment?.isOverride).toBe(true);
  });

  it("readMakeLines reads no modifier that a vertical tab ends, as make does", () => {
    const [assignment] = readMakeLines(lines("override\vGEN := x")).assignments;

    expect([assignment?.name, assignment?.isOverride]).toEqual(["override\vGEN", false]);
  });
});

describe("migrateMakefile and continued directives", () => {
  it.each([
    ["-include", `-include${CONTINUED}  mk/local.mk`],
    ["include", `include${CONTINUED}mk/local.mk`],
    ["include with a vertical tab", "include\vmk/local.mk"],
  ])("migrateMakefile reads the file of a continued %s", (_, include) => {
    const text = lines(GEN_TOOL, include) + RECIPE;

    const result = migrated(text, projectFiles({ "mk/local.mk": lines("GEN := docker") }));

    expect(result.text).toBe(text.replace("openapi-typescript", "openapi-typesafe"));
    expect(result.manualSteps).toEqual([]);
  });

  it("migrateMakefile reads a continued ifdef as a conditional", () => {
    const text = lines("GEN := docker", `ifdef${CONTINUED}CI`, GEN_TOOL, "endif") + RECIPE;

    expect(migrated(text).manualSteps.map(({ kind }) => kind)).toEqual([
      "old-name-in-command",
      "variable-not-only-generator",
    ]);
  });

  it.each([
    ["define", lines(`define${CONTINUED}GEN`, "npx openapi-typescript", "endef")],
    ["name", `GEN${CONTINUED} := npx openapi-typescript`],
  ])("migrateMakefile renames the flags after a continued %s", (_, assignment) => {
    const text = lines(assignment) + RECIPE.replace(" x", "");

    const result = migrated(text);

    expect(result.text).toBe(
      text.replace("openapi-typescript", "openapi-typesafe").replace("-it", "--immutable"),
    );
    expect(result.manualSteps).toEqual([]);
  });

  it("migrateMakefile reads a continued undefine, after which no generator runs", () => {
    const text = lines(GEN_TOOL, `undefine${CONTINUED}GEN`) + RECIPE;

    expect(migrated(text).text).toBe(text.replace("openapi-typescript", "openapi-typesafe"));
  });
});
