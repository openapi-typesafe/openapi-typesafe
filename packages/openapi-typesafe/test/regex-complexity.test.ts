import { relative } from "node:path";
import { fileURLToPath } from "node:url";
import { describe, expect, it } from "vitest";
import { RECHECK_TEST_TIMEOUT_MS, regexLiterals, slowRegexes, sourceFilesUnder } from "./support/regex-complexity.js";

/**
 * Every regular expression of the package's sources: many read text of any length from a
 * document or a callback, such as path keys (a key of 320,000 unclosed `{` once took 36 s, audit
 * B2, F3), messages that may hold URLs, raw callback types and Redocly's messages. recheck tells
 * how each grows on its worst input, by its own steps, so the verdict is the same on any machine
 * (support/regex-complexity.ts). A new expression is checked as soon as it is written.
 */
const SOURCE_ROOT = fileURLToPath(new URL("../src/", import.meta.url));
const SOURCES = sourceFilesUnder(SOURCE_ROOT);
/**
 * One test per file that has literals, so each check has its own time bound: all of them in one
 * test passed the bound on a busy machine.
 */
const FILES_WITH_LITERALS = SOURCES.filter((path) => regexLiterals(path).length > 0).map(
  (path) => [relative(SOURCE_ROOT, path), path] as const,
);

describe("regular expressions of the sources", () => {
  it.for(FILES_WITH_LITERALS)(
    "src/%s keeps every regular expression linear on its worst input",
    { timeout: RECHECK_TEST_TIMEOUT_MS },
    ([_name, path]) => {
      expect(slowRegexes([path])).toEqual([]);
    },
  );

  it("sourceFilesUnder finds the regular expressions of the scanning sources", () => {
    const literals = SOURCES.filter((path) => path.endsWith("url-secrets.ts")).flatMap(regexLiterals);

    expect(literals.length).toBeGreaterThan(0);
  });
});
