import type { GrowthCase } from "./growth-cases.js";
import { stepsOf } from "./reader-growth-cases.js";

/**
 * Chains of Makefiles that each include the next. The make reader before step 4 of ADR-048 read
 * them with more than linear work: a plain chain about square (1000 files 9 s), a chain whose
 * include names its file through a variable about cubic (500 files 45 s). Step 4 made both
 * linear: every listed Makefile is read before the first round, an included `.mk` file is not
 * read again on its own, the open includes are a set, and a replacing assignment ends the
 * history the include values read (make-include-values.ts).
 */

const GENERATOR = "npx openapi-typescript a.yaml -o out.ts";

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
