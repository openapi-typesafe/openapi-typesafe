import { relative, sep } from "node:path";
import { fileURLToPath } from "node:url";
import { describe, expect, it } from "vitest";
import {
  builtRegexes,
  RECHECK_TEST_TIMEOUT_MS,
  regexLiterals,
  slowRegexes,
  sourceFilesUnder,
} from "./support/regex-complexity.js";

/**
 * Every regular expression of the package's sources: many read text of any length from a
 * document or a callback, such as path keys (a key of 320,000 unclosed `{` once took 36 s, audit
 * B2, F3), messages that may hold URLs, raw callback types and Redocly's messages. recheck tells
 * how each grows on its worst input, by its own steps, so the verdict is the same on any machine
 * (support/regex-complexity.ts). A new expression is checked as soon as it is written.
 */

/**
 * The expressions the sources build at run time, which recheck does not read here. Those of
 * `identifier-text.ts` are one character class built from the identifier characters of a
 * TypeScript version: the start test reads one character, the global one matches one character at
 * a time, so each takes time linear in its input. Those of `url-patterns.ts` are built once from
 * constants; `domain/url-patterns.test.ts` gives recheck the built schemes, and the literals that
 * the others copy. A new one fails this test until it is argued for here.
 */
const BUILT_REGEXES = [
  ["domain/ir/identifier-text.ts", "new RegExp("],
  ["domain/ir/identifier-text.ts", "new RegExp("],
  ["domain/url-patterns.ts", `new RegExp(\`(?:\${[...SPECIAL_SCHEMES].join("|")})\`, "iy")`],
  ["domain/url-patterns.ts", `new RegExp(\`(?:\${[...READ_SCHEMES].join("|")})\`, "iy")`],
  ["domain/url-patterns.ts", 'new RegExp(FILE_SCHEME, "iy")'],
  ["domain/url-patterns.ts", 'new RegExp(AUTHORITY_END.source, "g")'],
  ["domain/url-patterns.ts", 'new RegExp(SPECIAL_AUTHORITY_END.source, "g")'],
  ["domain/url-patterns.ts", 'new RegExp(QUERY_OR_FRAGMENT.source, "g")'],
];
const SOURCE_ROOT = fileURLToPath(new URL("../src/", import.meta.url));
const SOURCES = sourceFilesUnder(SOURCE_ROOT);
/** A source file by its path from src/, with forward slashes on every system. */
const sourceName = (path: string): string => relative(SOURCE_ROOT, path).replaceAll(sep, "/");
/**
 * One test per file that has literals, so each check has its own time bound: all of them in one
 * test passed the bound on a busy machine.
 */
const FILES_WITH_LITERALS = SOURCES.filter((path) => regexLiterals(path).length > 0).map(
  (path) => [sourceName(path), path] as const,
);

describe("regular expressions of the sources", () => {
  it.for(FILES_WITH_LITERALS)(
    "src/%s keeps every regular expression linear on its worst input",
    { timeout: RECHECK_TEST_TIMEOUT_MS },
    ([_name, path]) => {
      expect(slowRegexes([path])).toEqual([]);
    },
  );

  it("the sources build no regular expression at run time but the two character classes", () => {
    const built = SOURCES.flatMap((path) => builtRegexes(path).map((line) => [sourceName(path), line]));

    expect(built).toEqual(BUILT_REGEXES);
  });

  it("sourceFilesUnder finds the regular expressions of the scanning sources", () => {
    const literals = SOURCES.filter((path) => path.endsWith("url-secrets.ts")).flatMap(regexLiterals);

    expect(literals.length).toBeGreaterThan(0);
  });
});
