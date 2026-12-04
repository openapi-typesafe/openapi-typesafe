import type { GrowthCase } from "./growth-cases.js";
import { stepsOf } from "./reader-growth-cases.js";

/**
 * Growth cases of YAML aliases that use each other (step 3, review round 5): each alias gave the
 * values of its node again with longer paths, so a chain of anchors that each use the one before
 * was cubic work (1000 anchors took 8 s). Past a budget linear in the document the reader now
 * refuses the document, as YAML readers refuse excessive aliasing (alias-expansion.ts).
 */

const BASE = 1000;
const GENERATOR = "npx openapi-typescript a.yaml -o out.ts";

/** Anchors that each hold a list with the one before: `x2: &a2 [*a1]`. */
const aliasChain = (size: number): Promise<number> => {
  const anchors = Array.from(
    { length: size },
    (_, index) => `x${index + 1}: &a${index + 1} [*a${index}]\n`,
  );
  const steps = `jobs:\n  a:\n    steps:\n      - run: ${GENERATOR}\n`;
  return stepsOf({ ".github/workflows/x.yml": `x0: &a0 [v]\n${anchors.join("")}${steps}` });
};

/** Anchors that each merge the one before: `x2: &a2 {<<: *a1}`. */
const mergeChain = (size: number): Promise<number> => {
  const anchors = Array.from(
    { length: size },
    (_, index) => `x${index + 1}: &a${index + 1}\n  <<: *a${index}\n`,
  );
  const steps = `jobs:\n  a:\n    steps:\n      - <<: *a${size}\n        run: ${GENERATOR}\n`;
  return stepsOf({ ".github/workflows/x.yml": `x0: &a0 {run: echo}\n${anchors.join("")}${steps}` });
};

export const ALIAS_GROWTH_CASES: Readonly<Record<string, GrowthCase>> = {
  "YAML anchors that each hold the one before": { base: BASE, run: aliasChain },
  "YAML anchors that each merge the one before": { base: BASE, run: mergeChain },
};
