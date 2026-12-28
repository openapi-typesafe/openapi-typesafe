import { readFileSync } from "node:fs";
import { relative } from "node:path";
import { fileURLToPath } from "node:url";
import { describe, expect, it } from "vitest";
import { sourcesUnder } from "./support/regex-complexity.js";

/**
 * No list of the package's source grows by `push(...items)` (ADR-048, sixth review of stage 1):
 * the spread passes every item as an argument on the call stack, so the call sites of 8,000
 * files or the lines of one large file overflowed it and the file was skipped as a bug of the
 * tool. Lists grow by `appendAll` (domain/list-append.ts) or by a spread in an array literal.
 */
const SOURCE_ROOT = fileURLToPath(new URL("../src", import.meta.url));
const SPREAD_PUSH_RE = /\.push\(\s*\.\.\./;

describe("the lists of the package's source", () => {
  it("no list grows by a push of spread items", () => {
    const spread = sourcesUnder(SOURCE_ROOT)
      .filter((path) => {
        const code = readFileSync(path, "utf8").replace(/^\s*(?:\/\/|\*).*$/gm, "");
        return SPREAD_PUSH_RE.test(code);
      })
      .map((path) => relative(SOURCE_ROOT, path));

    expect(spread).toEqual([]);
  });
});
