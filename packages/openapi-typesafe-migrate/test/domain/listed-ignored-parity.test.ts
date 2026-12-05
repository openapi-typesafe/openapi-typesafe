import { describe, expect, it } from "vitest";
import { oldPackageMention } from "../../src/domain/ignored-sources.js";
import { NO_CALLED_MAKEFILES } from "../../src/domain/make-calls.js";
import { migrateMakefile } from "../../src/domain/makefile-migration.js";
import type { ManualStep } from "../../src/domain/migration-findings.js";

/**
 * A word means the same in a file the tool lists and in one it ignores (old-package-words.ts
 * decides for both): a recipe word that names the old package gives a step naming the whole word,
 * and a value of an ignored file with the same word is reported by that whole word.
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
  "'openapi-fetch'$$(V)",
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
/**
 * Words that a recipe names since it follows the shell script policy (ADR-048 step 4): the
 * folder is the old package's when the expansion is empty, as for `foo openapi-typescript$X/x`
 * of gen.sh. The ignored-file reader still reads words by the old rules; it moves to the policy
 * in step 5, and then these words join NAMING_WORDS.
 */
const LISTED_ONLY_WORDS = [
  "openapi-typescript$(X)/x",
  "openapi-typescript$$(V)/x",
  "openapi-typescript`v`/x",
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

/** The word a value `GEN := <word>` of an ignored file is reported by, or undefined. */
const ignoredDecision = (word: string): string | undefined =>
  oldPackageMention(".env", `GEN := ${word}\n`)?.word;

describe("one rule for listed and ignored files", () => {
  it.each(NAMING_WORDS)("%s is named whole in both kinds of file", (word) => {
    expect([listedDecision(word), ignoredDecision(word)]).toEqual([word, word]);
  });

  it.each([
    ["GEN := 'npx openapi-typescript'", "openapi-typescript"],
    ["GEN=openapi-typescript", "openapi-typescript"],
    ["GEN:=openapi-typescript", "openapi-typescript"],
    // A brace list gives each of its names as a word of its own.
    ["GEN := {openapi-typescript,x}", "openapi-typescript"],
  ])("the ignored line %s names %s", (line, word) => {
    expect(oldPackageMention(".env", `${line}\n`)?.word).toBe(word);
  });

  it.each(OTHER_WORDS)("%s is named in neither kind of file", (word) => {
    expect([listedDecision(word), ignoredDecision(word)]).toEqual([undefined, undefined]);
  });

  it.each(LISTED_ONLY_WORDS)("%s is named in a listed file, until step 5 in both", (word) => {
    expect([listedDecision(word), ignoredDecision(word)]).toEqual([word, undefined]);
  });
});
