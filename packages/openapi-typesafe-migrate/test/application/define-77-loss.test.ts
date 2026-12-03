import { describe, expect, it } from "vitest";
import { bash5For } from "../support/bash-oracle.js";
import { makeFor } from "../support/gnu-make.js";
import { explainDecisionChange } from "../support/intended-differences.js";
import type { FuzzCase } from "../support/shell-fuzz.js";
import { oraclePrograms } from "../support/shell-fuzz-oracle.js";

/**
 * Fuzz seed 9700 define#77 (review round 5 of ADR-048 step 2): rc.16 reports a name glued to
 * an expansion under a folder that arithmetic gives, and the tip loses it. The make oracle runs
 * the generator there whether or not an earlier recipe line fails (it runs make with `-i`, and
 * gives `chronic` and the substitutions values), so the loss is the known step 4 regression, not
 * a false report of rc.16.
 */

const DEFINES = "MV := %mv%\nF = %f$(1)%\ndefine T\ndefine U\ngen:\n";
const GENERATOR =
  "\tif true; then chronic npx /opt/bin/$$$$$$$$((1+2))/openapi-typescript$$$$$$$$(b) " +
  "a.yaml -it; fi\n";
const EVALS = "endef\nendef\n$(eval $(T))\n$(eval $(U))\n";
const REGRESSION = /^known regression \(step 4\): a name glued to an expansion under an expanded/;

/** A define fuzz case with `before` as the recipe lines around the generator line. */
const defineCase = (before: string): FuzzCase => ({
  kind: "define",
  path: "Makefile",
  text: `${DEFINES}\t${before}\n${GENERATOR}\t${before}\n${EVALS}`,
  generator: "",
  noise: [],
});

describe("the lost report of fuzz seed 9700 define#77", () => {
  it.for(["echo $$$$$$$${V", "echo ok"])(
    "is the expanded-folder regression with %j around it, where make runs the generator",
    (before, context) => {
      const fuzz = defineCase(before);
      const oracle = { bash: bash5For(context), make: makeFor(context) };
      const change = {
        ...fuzz,
        old: "reported",
        new: "nothing",
        oldWords: ["$$$$((1+2))/openapi-typescript"],
        newWords: [],
        projectText: fuzz.text,
        isOldRunEmpty: false,
      };

      expect(oraclePrograms(fuzz, oracle)).toEqual(["/opt/bin/3/openapi-typescript%b%"]);
      expect(explainDecisionChange(change)).toMatch(REGRESSION);
    },
  );
});

/** A make fuzz case of `kind` with `text` as its Makefile. */
const makeCase = (kind: "recipe" | "define", text: string): FuzzCase => ({
  kind,
  path: "Makefile",
  text,
  generator: "",
  noise: [],
});

// Fuzz seed 9900 eval#15 (review round 6): the folder is a make function call.
describe("the lost report under a folder that a make function call gives", () => {
  it.for([
    [
      "define",
      "MV := %mv%\nF = %f$(1)%\ndefine T\ngen:\n\t{ npx ./node_modules/.bin/$$(strip $$(MV))" +
        "/openapi-typescript$${MV}@1 a.yaml -it; }\nendef\n$(eval $(T))\n",
      "./node_modules/.bin/%mv%/openapi-typescript%mv%@1",
    ],
    [
      "recipe",
      "MV := %mv%\ngen:\n\t{ npx ./node_modules/.bin/$(strip $(MV))/openapi-typescript$(MV)@1 " +
        "a.yaml -it; }\n",
      "./node_modules/.bin/%mv%/openapi-typescript%mv%@1",
    ],
  ] as const)("is the expanded-folder regression for a %s case", ([kind, text, program], ctx) => {
    const fuzz = makeCase(kind, text);
    const oracle = { bash: bash5For(ctx), make: makeFor(ctx) };
    const change = {
      ...fuzz,
      old: "reported",
      new: "nothing",
      oldWords: [],
      newWords: [],
      projectText: fuzz.text,
      isOldRunEmpty: false,
    };

    expect(oraclePrograms(fuzz, oracle)).toEqual([program]);
    expect(explainDecisionChange(change)).toMatch(REGRESSION);
  });
});
