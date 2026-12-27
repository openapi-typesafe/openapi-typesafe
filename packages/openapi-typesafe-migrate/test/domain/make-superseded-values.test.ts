import { describe, expect, it } from "vitest";
import { NO_CALLED_MAKEFILES } from "../../src/domain/make-calls.js";
import { migrateMakefile } from "../../src/domain/makefile-migration.js";

/**
 * A value that a later `+=` replaces for certain is read in the longer value only (work that
 * grows linearly with the appends). Each text must still be read in the command make runs.
 */

const RECIPE = "gen:\n\t$(G) a.yaml\n";

const migrated = (text: string) => {
  const result = migrateMakefile(text, "Makefile", NO_CALLED_MAKEFILES);
  return { text: result.text, steps: result.manualSteps.length };
};

describe("migrateMakefile and values that a later += replaces", () => {
  it("migrateMakefile renames a flag in each of many appends to one value", () => {
    const text = `G = npx openapi-typescript\nG += -it\nG += -it\n${RECIPE}`;

    expect(migrated(text)).toEqual({
      text: `G = npx openapi-typesafe\nG += --immutable\nG += --immutable\n${RECIPE}`,
      steps: 0,
    });
  });

  it("migrateMakefile renames a flag in a value that a conditional += extends", () => {
    const text = `G = npx openapi-typescript -it\nifdef CI\nG += -it\nendif\n${RECIPE}`;

    expect(migrated(text).text).toBe(
      `G = npx openapi-typesafe --immutable\nifdef CI\nG += --immutable\nendif\n${RECIPE}`,
    );
  });

  it("migrateMakefile reports each append to a value from outside the file", () => {
    const text = `G += -it\nG += -it\n${RECIPE}`;

    expect(migrated(text)).toEqual({ text, steps: 2 });
  });
});
