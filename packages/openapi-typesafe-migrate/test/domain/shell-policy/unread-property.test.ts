import { describe, expect, it } from "vitest";
import { scriptFindings } from "../../../src/domain/shell-policy/script-findings.js";
import { bash5For, isRejectedByBash } from "../../support/bash-oracle.js";
import { fuzzCases } from "../../support/shell-fuzz.js";

/**
 * Text that bash does not run gets the policy's decision word by word, in the role that the role
 * tables give each word (ADR-048): a line after a syntax error gets a step where the same line
 * that bash runs is renamed or reported, and nothing where it gets nothing, so prose and URLs
 * that name an old package give no step unless a word runs it or is a path to its bin.
 * bash 5 decides which texts it rejects.
 */

const SEEDS = [41, 42];
const COUNT = 200;
const SYNTAX_ERRORS = ["echo )\n", 'echo "x\n"\nif then\n', "echo $(\n)\nfi\n"];
const OLD_NAMES = ["openapi-typescript", "openapi-fetch", "openapi-react-query"];
/** Prose and addresses around an old name, `@N`. */
const PROSE = [
  "see https://openapi-ts.dev/@N/x",
  "https://github.com/example/@N",
  "use @N here",
  "run npx @N to generate",
  "@N-codegen is another tool",
  "my-@N wrapper",
  "@N.dev",
  "@hey-api/openapi-ts replaces @N",
];
/** Lines of prose: `@T` is the text. */
const LINES = [
  'echo "@T"',
  "echo '@T'",
  "printf '%s\\n' \"@T\"",
  "# @T",
  'MSG="@T"',
  'git commit -m "@T"',
  "curl -sSL @T",
  "echo @T",
];

/** Whether the tool renames or reports anything in a shell text. */
function isDecided(text: string): boolean {
  const found = scriptFindings(text, String);
  return found.edits.length > 0 || found.manualSteps.length > 0;
}

const proseLines = (): string[] =>
  LINES.flatMap((line) =>
    PROSE.flatMap((prose) =>
      OLD_NAMES.map((name) => `${line.replace("@T", prose.replaceAll("@N", name))}\n`),
    ),
  );

/** The texts whose decision after a syntax error differs from the decision bash runs. */
function differences(bash: string, texts: readonly string[]): string[] {
  return texts.flatMap((text) =>
    SYNTAX_ERRORS.flatMap((error) => {
      const rejected = `${error}${text}`;
      const isSame = isDecided(rejected) === isDecided(text);
      return isSame || !isRejectedByBash(bash, rejected) ? [] : [rejected];
    }),
  );
}

describe("text that bash rejects", () => {
  it("gets a step for a line where the line that bash runs is renamed or reported", (context) => {
    const bash = bash5For(context);
    const texts = SEEDS.flatMap((seed) => fuzzCases("script", seed, COUNT))
      .map(({ text }) => text)
      .filter(isDecided);

    expect(differences(bash, texts)).toEqual([]);
  }, 300_000);

  it("gets no step for prose and URLs that bash would not run either", (context) => {
    expect(differences(bash5For(context), proseLines())).toEqual([]);
  }, 300_000);
});
