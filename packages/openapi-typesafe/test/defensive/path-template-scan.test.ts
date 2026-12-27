import { describe, expect, it } from "vitest";
import openapiTS, { astToString } from "../../src/index.js";
import { documentWith } from "./defensive-helpers.js";

/**
 * Path keys are scanned for `{name}` templates. A key of many `{` and no `}` made each scan
 * quadratic: 36 seconds for one key of 320,000 characters (audit B2, F3). How the scanning
 * expressions grow is checked by recheck (regex-complexity.test.ts); this test runs the key
 * through the generator.
 */
const OPEN_BRACES = 320_000;
/**
 * A linear scan takes milliseconds and a quadratic one most of a minute; this bound only stops a
 * hung run, far above a linear run on a loaded machine.
 */
const HANG_GUARD_MS = 60_000;

const responses = { 200: { description: "OK" } };

describe("path template scan", () => {
  it.each([
    ["default options", {}],
    ["--path-params-as-types", { pathParamsAsTypes: true }],
  ])(
    "a path key of unclosed `{` generates with %s",
    async (_, options) => {
      const key = `/${"{".repeat(OPEN_BRACES)}`;
      const document = documentWith({}, { [key]: { get: { responses } } });

      const output = astToString(await openapiTS(document as never, { silent: true, ...options }));

      expect(output).toContain("{{{{");
    },
    HANG_GUARD_MS,
  );
});
