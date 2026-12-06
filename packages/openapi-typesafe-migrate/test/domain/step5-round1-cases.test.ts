import { spawnSync } from "node:child_process";
import { describe, expect, it } from "vitest";
import { oldPackageMention } from "../../src/domain/ignored-makefiles.js";
import { scriptFindings } from "../../src/domain/shell-policy/script-findings.js";
import { bash5For } from "../support/bash-oracle.js";

/**
 * The cases of review round 1 of ADR-048 step 5 that no test held: the word an ignored file is
 * named by, for each kind of finding that has no word of its own, and a backslash that ends the
 * text, which bash keeps in the word.
 */

const MAKE_REFERENCE = ["$", "(GEN)"].join("");

describe("oldPackageMention and the word of an ignored file", () => {
  it.each([
    [
      "a path into the old package",
      "F = node_modules/openapi-typescript/package.json\n",
      { line: 1, word: "node_modules/openapi-typescript/package.json" },
    ],
    [
      "code of another program",
      "gen:\n\tpython3 -c \"print('openapi-typescript')\"\n",
      { line: 2, word: "openapi-typescript" },
    ],
    [
      "a pinned generator that a value and a recipe line write together",
      `GEN = cd . ; npx open\ngen:\n\t${MAKE_REFERENCE}api-typescript@6 a.yaml\n`,
      { line: 1, word: "openapi-typescript@6" },
    ],
  ])("oldPackageMention names %s", (_, text, expected) => {
    expect(oldPackageMention(".env", text)).toEqual({ path: ".env", ...expected });
  });
});

describe("scriptFindings and a backslash that ends the text", () => {
  it("scriptFindings keeps a flag that a final backslash ends, as bash passes it", (context) => {
    const text = "npx openapi-typescript a.yaml -it\\";
    const bash = bash5For(context);

    const run = spawnSync(bash, ["-c", `printf '[%s]' ${text.slice("npx ".length)}`], {
      encoding: "utf8",
    });
    const found = scriptFindings(text, String);

    expect(run.stdout).toBe("[openapi-typescript][a.yaml][-it\\]");
    expect(found.edits).toEqual([{ start: 4, end: 22, text: "openapi-typesafe" }]);
    expect(found.manualSteps).toEqual([]);
  });

  it("scriptFindings names nothing in a program word that a final backslash ends", (context) => {
    const text = "npx openapi-typescript\\";
    const bash = bash5For(context);

    const run = spawnSync(bash, ["-c", `printf '[%s]' ${text}`], { encoding: "utf8" });
    const found = scriptFindings(text, String);

    expect(run.stdout).toBe("[npx][openapi-typescript\\]");
    expect(found.edits).toEqual([]);
    expect(found.manualSteps).toEqual([]);
  });
});
