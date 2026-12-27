import { describe, expect, it } from "vitest";
import { blockGrowth, superlinearSigns } from "../support/executed-blocks.js";

/**
 * The smaller run of a growth check; the larger is four times it. Each unit may start a URL, so
 * a scan that read from each start to the end of the text would take the square of its length.
 */
const LONG_RUN_UNITS = 5_000;
const TEXT_SCANS = new URL("./text-scans.ts", import.meta.url);

describe("redactUrlSecrets", () => {
  it.for([
    ["`://`", "://"],
    ["`://?`", "://?"],
    ["`:// `", ":// "],
    ["`://.`", "://."],
    ["`://. `", "://. "],
    ["`ab:`", "ab:"],
    ["`http:`", "http:"],
    ["`http:.`", "http:."],
    ["`ab:/`", "ab:/"],
    ["`1a://`", "1a://"],
    ["`a.b-`", "a.b-"],
    ["`http:!`", "http:!"],
    ["`!`", "!"],
  ] as const)(
    "redactUrlSecrets reads a long run of %s in linear steps",
    async ([_name, unit], { signal }) => {
      const scenario = { module: TEXT_SCANS, name: "redactedRun", input: unit };

      const growth = await blockGrowth(scenario, LONG_RUN_UNITS, signal);

      expect(superlinearSigns(growth)).toEqual([]);
    },
  );
});
