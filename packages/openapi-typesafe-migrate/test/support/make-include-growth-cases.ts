import type { GrowthCase } from "./growth-cases.js";
import { REFACTOR_STEP_DONE } from "./known-regressions.js";
import { stepsOf } from "./reader-growth-cases.js";

/**
 * Chains of Makefiles that each include the next. The make reader that step 4 of ADR-048
 * replaces reads them with more than linear work (measured at the tip of step 3, review round
 * 4, as the time of a whole run): a plain chain about square (1000 files 9 s), a chain whose
 * include names its file through a variable about cubic (250 files 6 s, 500 files 45 s). Step 4
 * must make both linear: the growth test fails once they grow less than the square, so the
 * step moves them to the linear cases.
 */

const GENERATOR = "npx openapi-typescript a.yaml -o out.ts";
/** The step of ADR-048 that replaces the make reader. */
const MAKE_READER_STEP = 4;

/** `size` Makefiles: each includes the next by `include` of the text `line` gives. */
function includeChain(size: number, line: (next: string) => string): Promise<number> {
  const name = (index: number): string => (index === 0 ? "Makefile" : `m${index}.mk`);
  const files = Object.fromEntries(
    Array.from({ length: size }, (_, index) => [name(index), line(name(index + 1))]),
  );
  return stepsOf({ ...files, [name(size)]: `gen:\n\t${GENERATOR}\n` });
}

const plainChain = (size: number) => includeChain(size, (next) => `include ${next}\n`);
const variableChain = (size: number) =>
  includeChain(size, (next) => `N = ${next}\ninclude ${["$", "(N)"].join("")}\n`);

export const MAKE_INCLUDE_GROWTH_CASES: Readonly<Record<string, GrowthCase>> = {
  "Makefiles that each include the next": { base: 150, run: plainChain },
  "Makefiles that each include the next through a variable": { base: 30, run: variableChain },
};

/** The cases above that still grow with the square, by the step that must make them linear. */
export const MAKE_INCLUDE_GROWTH_FAILURES: Readonly<Record<string, number>> =
  MAKE_READER_STEP > REFACTOR_STEP_DONE
    ? Object.fromEntries(
        Object.keys(MAKE_INCLUDE_GROWTH_CASES).map((name) => [name, MAKE_READER_STEP]),
      )
    : {};
