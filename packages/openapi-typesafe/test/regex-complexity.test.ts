import { fileURLToPath } from "node:url";
import { describe, expect, it } from "vitest";
import { RECHECK_TEST_TIMEOUT_MS, regexLiterals, regexVerdict } from "./support/regex-complexity.js";

/**
 * The regular expressions that read text of any length from a document or a callback: path keys
 * (a key of 320,000 unclosed `{` once took 36 s, audit B2, F3), messages that may hold URLs, raw
 * callback types and Redocly's messages. recheck tells how each grows on its worst input, by its
 * own steps, so the verdict is the same on any machine (support/regex-complexity.ts).
 */
const SCANNING_SOURCES = [
  "../src/application/transform/document/path-template-key.ts",
  "../src/application/transform/document/path-template-replace.ts",
  "../src/application/transform/document/parameters.ts",
  "../src/domain/openapi/path-templates.ts",
  "../src/domain/url-secrets.ts",
  "../src/domain/location-text.ts",
  "../src/application/transform/document/printed-places.ts",
  "../src/adapters/redocly-loader/query-named-components.ts",
].map((path) => fileURLToPath(new URL(path, import.meta.url)));

describe("scanning regular expressions", () => {
  it.each(SCANNING_SOURCES)(
    "every regular expression of %s stays linear on its worst input",
    (path) => {
      const slow = regexLiterals(path)
        .map((literal) => ({ literal, verdict: regexVerdict(literal) }))
        .filter(({ verdict }) => verdict !== "safe");

      expect(slow).toEqual([]);
    },
    RECHECK_TEST_TIMEOUT_MS,
  );
});
