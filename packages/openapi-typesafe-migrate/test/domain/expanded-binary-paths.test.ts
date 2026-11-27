import { describe, expect, it } from "vitest";
import { migrateCommandLines } from "../../src/domain/command-migration.js";
import { maskedExpansion } from "../../src/domain/expansion-masks.js";
import { migrateJustfile } from "../../src/domain/justfile-migration.js";
import { NO_CALLED_MAKEFILES } from "../../src/domain/make-calls.js";
import { migrateMakefile } from "../../src/domain/makefile-migration.js";
import { wordNamesOldPackage } from "../../src/domain/old-package-words.js";

/**
 * A path to the generator's binary whose folder is an expansion (`$NODE_BIN/openapi-typescript`)
 * runs the generator. The tool once cut every word at its first `$` and passed over such paths;
 * an expansion now ends a name only when it is glued after name characters.
 */

const migrate = (text: string) => migrateCommandLines(text, "gen.sh");
/** The text `$(name)` of a make reference. */
const use = (name: string): string => ["$(", name, ")"].join("");
/** The text `${name}` of a braced reference. */
const braced = (name: string): string => ["${", name, "}"].join("");
const oldNameStep = (word: string) => ({ kind: "old-name-in-command", location: "gen.sh:1", word });

/** A make expansion as the reader masks it (expansion-masks.ts). */
const masked = (length: number): string => maskedExpansion(length);

describe("wordNamesOldPackage", () => {
  it.each([
    ["a name with a glued make reference", `openapi-typescript${use("V")}`],
    ["a name with a glued shell variable", "openapi-typescript$V"],
    ["a path from a shell variable", "$NODE_BIN/openapi-typescript"],
    ["a path from make's $$", "$$X/openapi-typescript"],
    ["a path from a braced variable", `${braced("X")}/openapi-typescript`],
    ["a path from a make reference", `${use("X")}/openapi-typescript`],
    ["a path from a masked make reference", `${masked(4)}/openapi-typescript`],
    ["a path whose binary has a glued reference", `$X/openapi-typescript${use("V")}`],
    ["a node_modules path from make's $$", "$$PWD/node_modules/.bin/openapi-typescript"],
    ["two expansions before the path", "$X$Y/openapi-typescript"],
    ["a path from a folder and an expansion", "./$X/openapi-typescript"],
    ["two make references before the path", `${use("X")}${use("Y")}/openapi-typescript`],
    ["make's $$ and a variable before a reference", `$$X${use("Y")}/openapi-typescript`],
    ["an automatic variable before a reference", `$@${use("Y")}/openapi-typescript`],
    ["a make reference glued before the name", `${use("X")}openapi-typescript`],
    ["a braced variable glued before the name", `${braced("X")}openapi-typescript`],
    ["a masked reference glued before the name", `${masked(4)}openapi-typescript`],
    ["a package file in a folder from a reference", `${use("NM")}/openapi-typescript/bin/cli.js`],
    ["a package file in a folder from a shell variable", "./$NM/openapi-typescript/bin/cli.js"],
    ["a package folder from a masked reference", `${masked(5)}/openapi-fetch`],
  ])("wordNamesOldPackage names a package in %s", (_, word) => {
    expect(wordNamesOldPackage(word)).toBe(true);
  });

  it.each([
    ["a shell variable", "$openapi"],
    ["make's $$ before a shell variable", "$$openapi-typescript"],
    ["a make reference", use("openapi-typescript")],
    ["a shell variable whose name runs into the name", "$Xopenapi-typescript"],
    ["a lone dollar", "$"],
    ["a path under a folder with a glued reference", `openapi-typescript${use("X")}/x`],
    ["a path under a folder with a glued shell variable", "openapi-typescript$X/x"],
    ["another package after a glued reference", `${use("X")}openapi-typescript-codegen`],
    ["a package file in a folder of two parts", `${use("NM")}x/openapi-typescript/bin/cli.js`],
    ["a package name as a folder of a path", "src/openapi-typescript/x.ts"],
  ])("wordNamesOldPackage names no package in %s", (_, word) => {
    expect(wordNamesOldPackage(word)).toBe(false);
  });
});

describe("migrateCommandLines and a binary path behind an expansion", () => {
  it.each([
    ["$X/openapi-typescript a.yaml -it", "$X/openapi-typescript"],
    [`${braced("X")}/openapi-typescript a.yaml -it`, `${braced("X")}/openapi-typescript`],
    ["ln -s $X/openapi-typescript bin/gen", "$X/openapi-typescript"],
    ["watchexec -- $NODE_BIN/openapi-typescript a.yaml -it", "$NODE_BIN/openapi-typescript"],
  ])("migrateCommandLines reports %s", (line, word) => {
    const migrated = migrate(`${line}\n`);

    expect(migrated.text).toBe(`${line}\n`);
    expect(migrated.manualSteps).toEqual([oldNameStep(word)]);
  });

  it("migrateCommandLines renames a node_modules binary behind a shell variable", () => {
    const migrated = migrate("$X/node_modules/.bin/openapi-typescript a.yaml -it\n");

    expect(migrated.text).toBe("$X/node_modules/.bin/openapi-typesafe a.yaml --immutable\n");
    expect(migrated.manualSteps).toEqual([]);
  });
});

describe("migrateMakefile and a binary path behind an expansion", () => {
  it.each([
    ["a make reference", `${use("X")}/openapi-typescript`],
    ["a shell variable", "$$X/openapi-typescript"],
    ["a braced shell variable", `$${braced("X")}/openapi-typescript`],
    ["watchexec and a shell variable", "watchexec -- $$X/openapi-typescript"],
  ])("migrateMakefile reports a recipe that runs the binary from %s", (_, command) => {
    const text = `gen:\n\t${command} a.yaml -it\n`;

    const result = migrateMakefile(text, "Makefile", NO_CALLED_MAKEFILES);

    expect(result.text).toBe(text);
    expect(result.manualSteps.map(({ kind }) => kind)).toContain("old-name-in-command");
  });
});

describe("migrateJustfile and an interpolation glued after a name", () => {
  it.each([
    ["an argument", "chronic openapi-typescript{{V}} a.yaml", "openapi-typescript{{V}}"],
    ["the program", "openapi-typescript{{V}} a.yaml -it", "openapi-typescript{{V}}"],
    [
      "an interpolation with blanks",
      "chronic openapi-typescript{{ V }}",
      "openapi-typescript{{ V }}",
    ],
  ])("migrateJustfile reports the old name before %s", (_, command, word) => {
    const text = `gen:\n    ${command}\n`;

    const result = migrateJustfile(text, "justfile");

    expect(result.text).toBe(text);
    expect(result.manualSteps).toEqual([
      { kind: "old-name-in-command", location: "justfile:2", word },
    ]);
  });
});
