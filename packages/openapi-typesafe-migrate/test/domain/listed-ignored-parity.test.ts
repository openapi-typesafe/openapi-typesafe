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
];
/** Words that name no old package. */
const OTHER_WORDS = [
  "a$(X)openapi-typescript",
  "openapi-typescript$(X)/x",
  "openapi-typescriptx",
  "$(X)",
  "$(B)/openapi-typescript-x",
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
  ])("the ignored line %s names %s", (line, word) => {
    expect(oldPackageMention(".env", `${line}\n`)?.word).toBe(word);
  });

  it.each(OTHER_WORDS)("%s is named in neither kind of file", (word) => {
    expect([listedDecision(word), ignoredDecision(word)]).toEqual([undefined, undefined]);
  });
});
