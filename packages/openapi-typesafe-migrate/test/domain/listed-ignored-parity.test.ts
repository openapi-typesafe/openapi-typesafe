import { describe, expect, it } from "vitest";
import { oldPackageMention } from "../../src/domain/ignored-makefiles.js";
import { NO_CALLED_MAKEFILES } from "../../src/domain/make-calls.js";
import { migrateMakefile } from "../../src/domain/makefile-migration.js";
import type { ManualStep } from "../../src/domain/migration-findings.js";

/**
 * A word means the same in a file the tool lists and in one it ignores: an ignored file is read
 * as a listed Makefile is (ignored-makefiles.ts), so the same command line, in a recipe of a
 * listed file or in a value of an ignored one, names the same whole word.
 */

/** Words that name the old package as a program or a package file. */
const NAMING_WORDS = [
  "$(X)openapi-typescript",
  '"$(X)"/openapi-typescript',
  ["${", "X}openapi-typescript"].join(""),
  "$(X)$(Y)openapi-typescript",
  "openapi-typescript$(V)",
  "$(B)/openapi-typescript",
  "$(NM)/openapi-typescript/bin/cli.js",
  "./$(NM)/openapi-typescript/bin/cli.js",
  "/opt/bin/openapi-typescript",
  '"my dir"/openapi-typescript',
  // Shell substitutions and parameters are part of the word, in front or behind.
  "$$(X)openapi-typescript",
  "`X`openapi-typescript",
  ["$${", "X}openapi-typescript"].join(""),
  "openapi-typescript$$(V)",
  "openapi-typescript`v`",
  ["openapi-typescript$${", "V}"].join(""),
  ["openapi-typescript${", "V}"].join(""),
  "`npm bin`/openapi-typescript",
  "$$(npm bin)/openapi-typescript",
  // A quote ends the shell parameter's name, so the old name after it is glued to it.
  '"$$X"openapi-typescript',
  "$$X''openapi-typescript",
  // Quoted words that do not end in a path: the quotes are part of the word as written.
  '"openapi-typescript"',
  'ope"napi-typescript"',
  "'openapi-fetch'$(V)",
  "'openapi-fetch'$(V)",
  // The folder is the old package's when the expansion is empty (ADR-015).
  "openapi-typescript$(X)/x",
  "openapi-typescript$(V)/x",
  "openapi-typescript`v`/x",
];
/** Words that name no old package. */
const OTHER_WORDS = [
  "a$(X)openapi-typescript",
  "openapi-typescriptx",
  "$(X)",
  "$(B)/openapi-typescript-x",
  "a`X`openapi-typescript",
  "'openapi-typescript'x",
  "\\openapi-typescriptx",
];
const namedWord = (step: ManualStep): string | undefined =>
  step.kind === "old-name-in-command"
    ? step.word
    : step.kind === "old-package-file"
      ? step.path
      : undefined;

/** The word a recipe line `foo <word> a.yaml` of a listed Makefile names, or undefined. */
function listedDecision(word: string): string | undefined {
  const text = `gen:\n\tfoo ${word} a.yaml\n`;
  const steps = migrateMakefile(text, "Makefile", NO_CALLED_MAKEFILES).manualSteps;
  return steps.map(namedWord).find((named) => named !== undefined);
}

/** The word a value `GEN := foo <word> a.yaml` of an ignored file is reported by, or undefined. */
const ignoredDecision = (word: string): string | undefined =>
  oldPackageMention(".env", `GEN := foo ${word} a.yaml\n`)?.word;

describe("one rule for listed and ignored files", () => {
  it.each(NAMING_WORDS)("%s is named whole in both kinds of file", (word) => {
    expect([listedDecision(word), ignoredDecision(word)]).toEqual([word, word]);
  });

  it.each([
    ["GEN := 'npx openapi-typescript'", "'npx openapi-typescript'"],
    ["GEN=openapi-typescript", "openapi-typescript"],
    ["GEN:=openapi-typescript", "openapi-typescript"],
    // Bash makes a word of each alternative of a brace list, so the list names the program.
    ["GEN := {openapi-typescript,x}", "{openapi-typescript,x}"],
  ])("the ignored line %s names %s", (line, word) => {
    expect(oldPackageMention(".env", `${line}\n`)?.word).toBe(word);
  });

  // A pinned package step named no word of its own, so the ignored step showed an empty word.
  it.each([
    ["GEN := npm i openapi-typescript@6", "openapi-typescript"],
    ["GEN := npm i 'openapi-type'\"script@6\"", "openapi-typescript"],
    ["GEN := npx openapi-typescript@6 a.yaml", "openapi-typescript@6"],
    ["GEN := npx 'openapi-type'\"script@6\" a.yaml", "'openapi-type'\"script@6\""],
    // Make rejects a recipe line indented by spaces, so the line is uncertain text.
    ["gen:\n    npx openapi-typescript a.yaml", "openapi-typescript"],
  ])("the ignored text %s is reported by %s", (text, word) => {
    expect(oldPackageMention(".env", `${text}\n`)?.word).toBe(word);
  });

  // A recipe line outside a rule is uncertain; it renames only the flag, as the old name is in
  // the assignment after it.
  it("an uncertain line that renames only flags is passed over for the line that names", () => {
    const text = "$(HEAD)\n\t$(GEN) a.yaml -it\nGEN = npx openapi-typescript\n";

    expect(oldPackageMention(".env", text)).toEqual({
      path: ".env",
      line: 3,
      word: "openapi-typescript",
    });
  });

  // The steps of uncertain lines come before their renames; the first mention is by place.
  it.each([
    "$(HEAD)\n\tnpx openapi-typescript a.yaml\n\tnpx openapi-typescript@6 a.yaml\n",
    // The flag of the first command is renamed before the old name of the second.
    "$(HEAD)\n\t$(GEN) -it; npx openapi-typescript a.yaml\nGEN = npx openapi-typescript\n",
  ])("the first mention in %j is the old name on line 2", (text) => {
    expect(oldPackageMention(".env", text)).toEqual({
      path: ".env",
      line: 2,
      word: "openapi-typescript",
    });
  });

  it("an uncertain line that renames only flags names no old package", () => {
    expect(
      oldPackageMention(".env", "gen:\n    npx openapi-typesafe a.yaml -it\n"),
    ).toBeUndefined();
  });

  it.each(OTHER_WORDS)("%s is named in neither kind of file", (word) => {
    expect([listedDecision(word), ignoredDecision(word)]).toEqual([undefined, undefined]);
  });
});
