import { describe, expect, it } from "vitest";
import { NO_CALLED_MAKEFILES } from "../../src/domain/make-calls.js";
import {
  evaluatedMakeText,
  expansionLevels,
} from "../../src/domain/make-scripts/evaluated-text.js";
import { makefileMigrator } from "../../src/domain/makefile-migration.js";
import { sourceRange } from "../../src/domain/source/source-map.js";

/** The text a Makefile has once the recipe scripts read it (ADR-048 step 4). */
const migrated = (text: string) => makefileMigrator(NO_CALLED_MAKEFILES).migrate(text, "Makefile");

const DOLLAR = "$";
/** A run of `count` dollars, which biome would read as a template in a literal. */
const dollars = (count: number): string => DOLLAR.repeat(count);

describe("evaluatedMakeText", () => {
  it.for([
    [1, 2, 1],
    [1, 3, 2],
    [2, 4, 1],
    [2, 2, 1],
    [0, 2, 2],
  ] as const)(
    "evaluatedMakeText expands %i levels of %i dollars to %i",
    ([levels, count, left]) => {
      const text = `a${dollars(count)}b`;
      const expanded = Array.from({ length: levels }, () => ({ start: 0, end: text.length }));

      const derived = evaluatedMakeText(
        text,
        { start: 0, end: text.length },
        expansionLevels(expanded),
      );

      expect(derived.text).toBe(`a${dollars(left)}b`);
    },
  );

  it("evaluatedMakeText maps each dollar left to the dollars it comes from", () => {
    const text = `x ${dollars(4)}GEN y`;

    const levels = expansionLevels([
      { start: 0, end: text.length },
      { start: 1, end: text.length },
    ]);

    const derived = evaluatedMakeText(text, { start: 2, end: text.length }, levels);

    expect(derived.text).toBe(`${DOLLAR}GEN y`);
    expect(sourceRange(derived.map, { start: 0, end: 4 })).toEqual({ start: 2, end: 9 });
  });

  // An eval argument that starts with `$$` is expanded at its first offset, and not after its end.
  it("evaluatedMakeText expands a run at the start of an expanded range, not one at its end", () => {
    const text = `${dollars(2)}G ${dollars(2)}H`;
    const end = text.indexOf("H") - 2;

    const derived = evaluatedMakeText(
      text,
      { start: 0, end: text.length },
      expansionLevels([{ start: 0, end }]),
    );

    expect(derived.text).toBe(`${DOLLAR}G ${dollars(2)}H`);
  });
});

describe("migrateMakefile and the rules that eval makes", () => {
  it("migrateMakefile renames the generator in the recipe of a rule a literal eval makes", () => {
    const text = `${DOLLAR}(eval a: ; npx openapi-typescript a.yaml -it)\n`;

    const result = migrated(text);

    expect(result.text).toBe(`${DOLLAR}(eval a: ; npx openapi-typesafe a.yaml --immutable)\n`);
    expect(result.manualSteps).toEqual([]);
  });

  it("migrateMakefile reads $$$$ in eval text as the $$ of the recipe eval makes", () => {
    const text = `${DOLLAR}(eval a: ; ${dollars(4)}(b)openapi-typescript a.yaml)\n`;

    const result = migrated(text);

    expect(result.text).toBe(text);
    expect(result.manualSteps).toEqual([
      {
        kind: "old-name-in-command",
        location: "Makefile:1",
        word: `${dollars(4)}(b)openapi-typescript`,
      },
    ]);
  });

  it("migrateMakefile renames the recipe of a rule that eval makes inside foreach", () => {
    const text = `${DOLLAR}(foreach t,a b,${DOLLAR}(eval ${dollars(2)}(t): ; npx openapi-typescript a.yaml -it))\n`;

    const result = migrated(text);

    expect(result.text).toBe(
      text.replace("openapi-typescript a.yaml -it", "openapi-typesafe a.yaml --immutable"),
    );
    expect(result.manualSteps).toEqual([]);
  });

  it("migrateMakefile reads $$(GEN) of eval text as the make variable the recipe runs", () => {
    const text = `GEN := npx openapi-typescript\n${DOLLAR}(eval a: ; ${dollars(2)}(GEN) a.yaml -it)\n`;

    const result = migrated(text);

    expect(result.text).toBe(
      text.replace("openapi-typescript", "openapi-typesafe").replace("-it", "--immutable"),
    );
  });

  it("migrateMakefile reads a $$$$(B) template recipe once, as the recipe eval makes", () => {
    const text = `define T\ngen:\n\tnpx ${dollars(4)}(B)openapi-typescript a.yaml\nendef\n${DOLLAR}(eval ${DOLLAR}(T))\n`;

    const words = migrated(text).manualSteps.map((step) =>
      step.kind === "old-name-in-command" ? step.word : step.kind,
    );

    expect(words).toEqual([`${dollars(4)}(B)openapi-typescript`]);
  });

  it("migrateMakefile renames the recipe of a template that eval reads through call", () => {
    const template = ["define TPL", "$(1): ; npx openapi-typescript a.yaml -it", "endef"].join(
      "\n",
    );
    const text = `${template}\n${DOLLAR}(eval ${DOLLAR}(call TPL,a))\n`;

    const result = migrated(text);

    expect(result.text).toBe(
      text.replace("openapi-typescript a.yaml -it", "openapi-typesafe a.yaml --immutable"),
    );
    expect(result.manualSteps).toEqual([]);
  });

  // GNU make 4.4.1 runs `npx openapi-typescript a.yaml -it` for gen: eval T defines U.
  it("migrateMakefile renames the recipe of a define that a template's eval defines", () => {
    const inner = ["define U", "gen:", "\tnpx openapi-typescript a.yaml -it", "endef"];
    const evals = [`${DOLLAR}(eval ${DOLLAR}(T))`, `${DOLLAR}(eval ${DOLLAR}(U))`];
    const text = `${["define T", ...inner, "endef", ...evals].join("\n")}\n`;

    const result = migrated(text);

    expect(result.text).toBe(
      text.replace("openapi-typescript a.yaml -it", "openapi-typesafe a.yaml --immutable"),
    );
    expect(result.manualSteps).toEqual([]);
  });

  it("migrateMakefile gives a step to an old name in a define a template defines", () => {
    const inner = ["define U", "gen:", `\tX=${dollars(8)}(pnpm exec openapi-fetch a.yaml)`];
    const evals = [`${DOLLAR}(eval ${DOLLAR}(T))`, `${DOLLAR}(eval ${DOLLAR}(U))`];
    const text = `${["define T", ...inner, "endef", "endef", ...evals].join("\n")}\n`;

    const words = migrated(text).manualSteps.map((step) =>
      step.kind === "old-name-in-command" ? step.word : step.kind,
    );

    expect(words).toEqual(["openapi-fetch"]);
  });
});
