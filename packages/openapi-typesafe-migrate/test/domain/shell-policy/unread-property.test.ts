import { describe, expect, it } from "vitest";
import { scriptFindings } from "../../../src/domain/shell-policy/script-findings.js";
import { bash5For, isRejectedByBash } from "../../support/bash-oracle.js";
import { fuzzCases } from "../../support/shell-fuzz.js";

/**
 * Text that bash does not run is never silent (ADR-048): for any script that bash rejects and
 * that holds an old package's name as a piece of a word (between blanks, path separators,
 * quotes or operators), the tool renames or reports something. bash 5 decides which texts
 * it rejects.
 */

const SEEDS = [41, 42];
const COUNT = 200;
const OLD_NAME = "openapi-(?:typescript-helpers|typescript|fetch|react-query)";
/** The old name as a word piece: after a blank, `/`, `=`, an operator or quotes after them. */
const NAME_PIECE_RE = new RegExp(`(?:^|[\\s/=;|&(\`])["']*${OLD_NAME}(?=$|[\\s/;|&)\`@.:"'])`, "m");
const SYNTAX_ERRORS = ["echo )\n", 'echo "\n', "if then\n", "echo $(\n"];

/** Texts that bash may reject: a fuzz script after a line with a syntax error, or one quote. */
function rejectedVariants(text: string): string[] {
  return [
    ...SYNTAX_ERRORS.map((line) => `${line}${text}`),
    text.replace("openapi-", "'openapi-"),
    text.replace("openapi-", '"openapi-'),
  ];
}

describe("text that bash rejects", () => {
  it("is never silent where it names an old package as a word piece", (context) => {
    const bash = bash5For(context);
    const silent = SEEDS.flatMap((seed) => fuzzCases("script", seed, COUNT))
      .flatMap(({ text }) => rejectedVariants(text))
      .filter((text) => NAME_PIECE_RE.test(text) && isRejectedByBash(bash, text))
      .filter((text) => {
        const found = scriptFindings(text, String);
        return found.edits.length === 0 && found.manualSteps.length === 0;
      });

    expect(silent).toEqual([]);
  }, 300_000);
});
