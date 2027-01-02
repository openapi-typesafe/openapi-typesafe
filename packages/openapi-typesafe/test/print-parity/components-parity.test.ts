import * as fc from "fast-check";
import type ts from "typescript";
import { describe, expect, it } from "vitest";
import type { IrPrintable } from "../../src/application/print/print-nodes.js";
import { astToString } from "../../src/index.js";
import transformComponentsObject from "../../src/transform/components-object.js";
import { componentsArbitrary as components } from "./document-arbitraries.js";
import {
  dedupesEnumsOfOneLocation,
  intersectsEnumWithLiterals,
  typesValuesByUnionVariants,
} from "./enum-intersections.js";
import originalTransformComponentsObject from "./original/components-object.js";
import {
  type ContextInput,
  contextInput,
  createContext,
  failureText,
  hasDuplicateEnumMembers,
  hasRedeclaredConstArrays,
  hasRepeatedEnumDeclarations,
  hasRepeatedOperationKeys,
  hasRepeatedParametersIndex,
  hasUnquotedExtractProbe,
  mergesDifferentInputEnums,
  pinnedInput,
  RUNS,
  reachesFixedLegacyBug,
  resetLegacyEnumState,
  TIMEOUT_MS,
} from "./parity-arbitraries.js";

/**
 * ENGINEERING_PLAN Phase 5, step 6: the ported components transformer must produce exactly what
 * the fork base produced: the `components` type, the `--root-types` aliases (names, conflicts,
 * casing options) and the footer.
 */

/** The new and the original transformer; their option types differ (IR and TypeScript). */
type Transform = (value: never, ctx: never) => readonly (IrPrintable | ts.Node)[];

function run(transform: Transform, value: unknown, input: ContextInput): string {
  resetLegacyEnumState();
  const ctx = createContext(input);
  try {
    const nodes = transform(value as never, ctx as never);
    return astToString([...nodes, ...ctx.injectFooter]);
  } catch (error) {
    return failureText(error);
  }
}

/**
 * Counterexamples of earlier runs, checked first on every run. Seed 2581: an `allOf` item whose
 * `anyOf` of an enum sits beside `properties: {}` (and an empty `oneOf`), and a `oneOf` variant of
 * the place that lists the same value (`typesValuesByUnionVariants`). Every failed seed is pinned
 * (CONTRIBUTING.md).
 */
const COMPONENTS_EXAMPLES: [unknown, ContextInput][] = [
  [
    {
      schemas: {
        Pet: { allOf: [{ anyOf: [{ enum: ["x"] }], properties: {} }], oneOf: [{ enum: ["x"] }] },
      },
    },
    pinnedInput({ enum: true }),
  ],
  [
    {
      schemas: {
        Pet: {
          allOf: [{ anyOf: [{ enum: ["x"] }], oneOf: [], properties: {} }],
          oneOf: [{ enum: ["x"] }],
        },
      },
    },
    pinnedInput({ enum: true }),
  ],
];

describe("components transformer parity with the fork base", () => {
  it(
    "transformComponentsObject matches the original",
    async () => {
      await fc.assert(
        fc.property(components, contextInput, (value, input) => {
          fc.pre(!reachesFixedLegacyBug(value, input));
          fc.pre(!mergesDifferentInputEnums(value, input));
          fc.pre(!intersectsEnumWithLiterals(value, input));
          fc.pre(!typesValuesByUnionVariants(value, input));
          fc.pre(!dedupesEnumsOfOneLocation(value, input));
          const expected = run(originalTransformComponentsObject, value, input);
          fc.pre(!hasDuplicateEnumMembers(expected) && !hasRedeclaredConstArrays(expected));
          fc.pre(!hasRepeatedEnumDeclarations(expected));
          fc.pre(!hasRepeatedOperationKeys(expected));
          fc.pre(!hasRepeatedParametersIndex(expected));
          fc.pre(!hasUnquotedExtractProbe(expected));
          expect(run(transformComponentsObject, value, input)).toBe(expected);
        }),
        { numRuns: RUNS, examples: COMPONENTS_EXAMPLES as never },
      );
    },
    TIMEOUT_MS,
  );
});
