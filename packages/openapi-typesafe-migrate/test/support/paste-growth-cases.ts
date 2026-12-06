import { NO_CALLED_MAKEFILES } from "../../src/domain/make-calls.js";
import { migrateMakefile } from "../../src/domain/makefile-migration.js";
import type { GrowthCase } from "./growth-cases.js";

/**
 * Make values that paste into more text than the file holds (pasted-values.ts). Before step 5
 * review round 2 the paste built all of it: values that double at each level took 49 s at 15
 * levels (rc.16 0.34 s), and a long value on each of many lines grew 14 times on 4 times the
 * lines. All pasted text of a file is now bounded by a factor of the file, so both are linear.
 */

const DOUBLING_LEVELS = 15;
const use = (name: string): string => ["$(", name, ")"].join("");

/** Values that double at each of 15 levels, the last run on each of `size` recipe lines. */
function doublingUses(size: number): number {
  const levels = Array.from(
    { length: DOUBLING_LEVELS },
    (_, index) => `V${index + 1} = ${use(`V${index}`)} ; ${use(`V${index}`)}\n`,
  );
  const line = `\t${use(`V${DOUBLING_LEVELS}`)} a.yaml -it\n`;
  const text = `V0 = cd . ; npx openapi-typescript\n${levels.join("")}gen:\n${line.repeat(size)}`;
  return migrateMakefile(text, "Makefile", NO_CALLED_MAKEFILES).manualSteps.length;
}

/** A value of `size` commands, run on each of `size` recipe lines. */
function longValueUses(size: number): number {
  const line = `\t${use("GEN")} a.yaml -it\n`;
  const text = `GEN = ${"cd . ; ".repeat(size)}npx openapi-typescript\ngen:\n${line.repeat(size)}`;
  return migrateMakefile(text, "Makefile", NO_CALLED_MAKEFILES).changes.length;
}

export const PASTE_GROWTH_CASES: Readonly<Record<string, GrowthCase>> = {
  "paste-doubling-uses": { base: 500, run: doublingUses },
  "paste-long-value": { base: 300, run: longValueUses },
};
