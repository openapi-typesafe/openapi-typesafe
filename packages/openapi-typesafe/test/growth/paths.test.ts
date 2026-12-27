import { describe, expect, it } from "vitest";
import {
  blockGrowth,
  GROWTH_FACTOR,
  LINEAR_GROWTH_LIMIT,
  SQUARE_GROWTH_LIMIT,
  superlinearFunctions,
  superlinearSigns,
} from "../support/executed-blocks.js";
import { iteratedSetEntries } from "./iterated-sets.js";
import {
  manyChildrenRefRun,
  PATH_KEY_SHAPES,
  REF_KEY_SHAPES,
  SHAPED_RESOURCES,
  SHARED_SEGMENT_HEAD_SHAPES,
} from "./paths.js";

/**
 * Documents of many paths, through the entry point. Under `--path-params-as-types` the overlap
 * check reads each template's candidate keys only (ADR-047), and the template keys are written
 * into the whole output once; a `$ref` into `paths` reads its own member or the signatures
 * that may apply to it. The work is the blocks of the sources a run executes
 * (`executed-blocks.ts`).
 */

const SCENARIOS = new URL("./paths.ts", import.meta.url);
/** The key pairs or paths of the smaller document; the others have two and four times as many. */
const PATH_COUNT = 100;
/** The counts decide these tests, not the time; this bound only stops a hung run. */
const HANG_GUARD_MS = 120_000;

describe("paths growth", { timeout: HANG_GUARD_MS }, () => {
  it.for(Object.keys(PATH_KEY_SHAPES))(
    "openapiTS of template keys with %s under --path-params-as-types grows linearly",
    async (shape, { signal }) => {
      const scenario = { module: SCENARIOS, name: "pathKeysRun", input: shape };

      const growth = await blockGrowth(scenario, PATH_COUNT, signal);

      expect(superlinearSigns(growth)).toEqual([]);
    },
  );

  // A pointer into a templated path reads only the index signatures whose segments its key may
  // match (`template-trie.ts`), not every signature of `paths`.
  it.for([
    ["paths", false],
    ["template paths under --path-params-as-types", true],
  ] as const)(
    "openapiTS of a $ref into each of many %s grows linearly",
    async ([_name, isTemplated], { signal }) => {
      const scenario = { module: SCENARIOS, name: "pathRefsRun", input: isTemplated };

      const growth = await blockGrowth(scenario, PATH_COUNT, signal);

      expect(superlinearSigns(growth)).toEqual([]);
    },
  );

  it.for(Object.keys(REF_KEY_SHAPES).filter((shape) => !SHARED_SEGMENT_HEAD_SHAPES.has(shape)))(
    "openapiTS of a $ref into each of many templates with %s grows linearly",
    async (shape, { signal }) => {
      const scenario = { module: SCENARIOS, name: "templateRefsRun", input: shape };

      const growth = await blockGrowth(scenario, PATH_COUNT, signal);

      expect(superlinearSigns(growth)).toEqual([]);
    },
  );

  // Templates that differ only after a placeholder inside a segment are all candidates of each
  // key, and each is checked exactly: ADR-021 rule 4 states this square bound.
  it.for([...SHARED_SEGMENT_HEAD_SHAPES])(
    "openapiTS of a $ref into each of many templates with %s grows at most with the square",
    async (shape, { signal }) => {
      const scenario = { module: SCENARIOS, name: "templateRefsRun", input: shape };

      const growth = await blockGrowth(scenario, PATH_COUNT, signal);

      expect(growth.ratio).toBeLessThan(SQUARE_GROWTH_LIMIT);
    },
  );

  // The ratio alone: the overlap check sorts the key's words (ADR-047), whose logarithm leaves a
  // curvature near the linear limit; a walk that visits a state twice grows with the cube.
  it("openapiTS of a $ref into a template of many segments grows linearly in them", async ({
    signal,
  }) => {
    const scenario = { module: SCENARIOS, name: "deepTemplateRefRun", input: null };

    const growth = await blockGrowth(scenario, PATH_COUNT, signal);

    expect(growth.ratio).toBeLessThan(LINEAR_GROWTH_LIMIT);
  });

  // A placeholder may hold any number of the key's segments. The walk keeps the first segment
  // each node is reached at, so it reads the equal segments after the placeholder once, not once
  // from each segment the placeholder may end at. The ratio alone, as for the deep template.
  it.for([1, 10])(
    "openapiTS of $refs into %i templates of equal segments after a placeholder grows linearly",
    async (keyCount, { signal }) => {
      const scenario = { module: SCENARIOS, name: "repeatedSegmentsRun", input: keyCount };

      const growth = await blockGrowth(scenario, PATH_COUNT, signal);

      expect(growth.ratio).toBeLessThan(LINEAR_GROWTH_LIMIT);
    },
  );

  // Below a placeholder each node finds its children in an index of the key's segments, read once
  // (`template-key-index.ts`). A node that read the rest of the key for a child it never finds,
  // walking the child's leading text at each segment, would grow with the square of the paths.
  it("openapiTS of a $ref past many nodes whose open child is missing grows linearly", async ({
    signal,
  }) => {
    const scenario = { module: SCENARIOS, name: "leadingBelowNodesRun", input: null };

    const growth = await blockGrowth(scenario, PATH_COUNT, signal);

    expect(superlinearSigns(growth)).toEqual([]);
  });

  // A node that reads the key meets a child at each segment that matches its edge, and must reach
  // it once: a child reached at each of them would read the rest of the key each time, which
  // grows with the square.
  it("openapiTS of a $ref whose segments repeat a child of a read node grows linearly", async ({
    signal,
  }) => {
    const scenario = { module: SCENARIOS, name: "repeatedChildRefRun", input: null };

    const growth = await blockGrowth(scenario, PATH_COUNT, signal);

    expect(superlinearSigns(growth)).toEqual([]);
  });

  // Templates that cover a literal path or overlap make `paths` an intersection (ADR-047), which
  // each `$ref` indexes. Its facts for any key are read once, and a key reads only the parts
  // that may hold it (`intersection-reads.ts`); reading every part, or scanning every member for
  // the never check (`shared-property-keys.ts`), per `$ref` grows with the square of the paths.
  // Each function is checked on its own, as a square term is a small part of the whole run.
  it.for([
    ["resources of a template beside a literal", "restRun"],
    ["pairs of identical templates", "identicalTemplatePairsRun"],
    ["literal paths beside two overlapping templates", "overlappingPathsRefRun"],
  ] as const)(
    "openapiTS of a $ref into each of many %s grows linearly in every function",
    async ([_shape, name], { signal }) => {
      const scenario = { module: SCENARIOS, name, input: null };

      const growth = await blockGrowth(scenario, PATH_COUNT, signal);
      const functions = await superlinearFunctions(scenario, PATH_COUNT, signal);

      expect(superlinearSigns(growth)).toEqual([]);
      expect(functions).toEqual([]);
    },
  );

  it.for(Object.keys(SHAPED_RESOURCES))(
    "openapiTS of a $ref into each of many resources with %s grows linearly in every function",
    async (shape, { signal }) => {
      const scenario = { module: SCENARIOS, name: "shapedRestRun", input: shape };

      const growth = await blockGrowth(scenario, PATH_COUNT, signal);
      const functions = await superlinearFunctions(scenario, PATH_COUNT, signal);

      expect(superlinearSigns(growth)).toEqual([]);
      expect(functions).toEqual([]);
    },
  );

  // The walk asks a set per child it finds; a copy of it per question (`[...found].includes`)
  // reads it once per child, which the block counter does not see (`iterated-sets.ts`).
  it("openapiTS of a $ref into a key of many children iterates sets linearly", async () => {
    const small = await iteratedSetEntries(() => manyChildrenRefRun(PATH_COUNT));
    const large = await iteratedSetEntries(() => manyChildrenRefRun(PATH_COUNT * GROWTH_FACTOR));

    expect(large / small).toBeLessThan(LINEAR_GROWTH_LIMIT);
  });
});
