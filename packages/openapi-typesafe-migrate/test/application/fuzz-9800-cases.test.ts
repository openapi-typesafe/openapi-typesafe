import { describe, expect, it } from "vitest";
import { bash5For } from "../support/bash-oracle.js";
import { explainCheckedChange } from "../support/checked-changes.js";
import { makeFor } from "../support/gnu-make.js";
import { caseFile } from "../support/shell-fuzz.js";
import { decisionOf, toolResult } from "../support/shell-fuzz-tool.js";

/**
 * Fuzz seed 9800 just#5, #17 and #24 (review round 5 of ADR-048 step 2): a just recipe line with
 * a quote that never closes (`echo don't`) made rc.16 read the next lines as quoted text. just
 * gives each recipe line to a shell of its own, so the tip reads them one by one, as in make.
 */

const RULE = "ADR-015: recipe lines are read one by one";

describe("a just recipe line with a quote that never closes", () => {
  it.for([
    ["case x in (x) openapi-typescript a.yaml -it;; esac", "renamed"],
    ['(npx "openapi-typescript" a.yaml -it)', "renamed"],
  ] as const)("does not hide the next line %s", async ([generator, now], context) => {
    const oracle = { bash: bash5For(context), make: makeFor(context) };
    const fuzz = caseFile("just", { generator, noise: ["echo don't"] });
    const tool = await toolResult(fuzz);
    const change = {
      ...fuzz,
      old: "nothing",
      new: decisionOf(tool),
      oldWords: [],
      newWords: tool.words,
      projectText: fuzz.text,
      isOldRunEmpty: false,
    };

    const rule = await explainCheckedChange(change, { fuzz, oracle, tool });

    expect(change.new).toBe(now);
    expect(rule).toBe(RULE);
  });

  it("is not the key where the quote closes", async () => {
    const fuzz = caseFile("just", {
      generator: '(npx "openapi-typescript" a.yaml -it)',
      noise: ['echo "don\'t"'],
    });
    const change = {
      ...fuzz,
      old: "nothing",
      new: "renamed",
      oldWords: [],
      newWords: [],
      projectText: fuzz.text,
      isOldRunEmpty: false,
    };

    const rule = await explainCheckedChange(change);

    expect(rule).not.toBe(RULE);
  });
});
