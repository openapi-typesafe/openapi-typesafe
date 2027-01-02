import * as fc from "fast-check";
import type ts from "typescript";
import { describe, expect, it } from "vitest";
import type { IrType } from "../../src/domain/ir/nodes.js";
import transformRequestBodyObject from "../../src/transform/request-body-object.js";
import transformResponseObject from "../../src/transform/response-object.js";
import transformResponsesObject from "../../src/transform/responses-object.js";
import {
  dedupesEnumsOfOneLocation,
  intersectsEnumWithLiterals,
  typesValuesByUnionVariants,
} from "./enum-intersections.js";
import originalTransformRequestBodyObject from "./original/request-body-object.js";
import originalTransformResponseObject from "./original/response-object.js";
import originalTransformResponsesObject from "./original/responses-object.js";
import {
  type ContextInput,
  contentArbitrary,
  contextInput,
  hasDuplicateEnumMembers,
  hasRedeclaredConstArrays,
  hasRepeatedEnumDeclarations,
  hasRepeatedOperationKeys,
  hasRepeatedParametersIndex,
  hasUnquotedExtractProbe,
  headerArbitrary,
  key,
  mergesDifferentInputEnums,
  pinnedInput,
  REFS,
  RUNS,
  runLegacy,
  TIMEOUT_MS,
  text,
} from "./parity-arbitraries.js";

/**
 * ENGINEERING_PLAN Phase 5, step 4: the ported request body, response and responses transformers
 * must produce exactly what the fork base produced, including footer declarations and errors.
 */

const reference = fc.record({ $ref: fc.constantFrom(...REFS) });
const requestBody = fc.record(
  { content: contentArbitrary, description: text },
  { requiredKeys: [] },
);
const response = fc.record(
  {
    headers: fc.dictionary(key, fc.oneof({ weight: 3, arbitrary: headerArbitrary }, reference), {
      maxKeys: 3,
    }),
    content: contentArbitrary,
    description: text,
    deprecated: fc.boolean(),
  },
  { requiredKeys: [] },
);
const responses = fc.dictionary(
  fc.constantFrom("200", "404", "default", "2XX"),
  fc.oneof({ weight: 3, arbitrary: response }, reference),
  { maxKeys: 3 },
);

/** The new and the original transformer; their option types differ (IR and TypeScript). */
type Transform = (value: never, options: never) => IrType | ts.TypeNode;

async function checkParity<T>(
  arbitrary: fc.Arbitrary<T>,
  transform: Transform,
  original: Transform,
  examples: [T, ContextInput][] = [],
): Promise<void> {
  await fc.assert(
    fc.property(arbitrary, contextInput, (value: T, input: ContextInput) => {
      fc.pre(!mergesDifferentInputEnums(value, input));
      fc.pre(!intersectsEnumWithLiterals(value, input));
      fc.pre(!typesValuesByUnionVariants(value, input));
      fc.pre(!dedupesEnumsOfOneLocation(value, input));
      const run = (build: Transform) =>
        runLegacy((options) => build(value as never, options as never), input, input.path);
      const expected = run(original);
      fc.pre(!hasDuplicateEnumMembers(expected) && !hasRedeclaredConstArrays(expected));
      fc.pre(!hasRepeatedEnumDeclarations(expected));
      fc.pre(!hasRepeatedOperationKeys(expected));
      fc.pre(!hasRepeatedParametersIndex(expected));
      fc.pre(!hasUnquotedExtractProbe(expected));
      expect(run(transform)).toBe(expected);
    }),
    { numRuns: RUNS, examples },
  );
}

/**
 * Counterexamples of earlier runs, checked first on every run. Seed 1210011457: an `--enum` value
 * list of a header next to a `oneOf` variant that lists it too (`typesValuesByUnionVariants`).
 * Every failed seed is pinned (CONTRIBUTING.md).
 */
const HEADER_SCHEMA = { allOf: [{ enum: ["x"] }], oneOf: [{ enum: ["x"] }] };
const RESPONSES_EXAMPLES = [
  [{ 200: { headers: { a: { schema: HEADER_SCHEMA } } } }, pinnedInput({ enum: true })],
] as unknown as [Record<string, unknown>, ContextInput][];

describe("response transformer parity with the fork base", () => {
  it(
    "transformRequestBodyObject matches the original",
    async () =>
      await checkParity(
        requestBody,
        transformRequestBodyObject,
        originalTransformRequestBodyObject,
      ),
    TIMEOUT_MS,
  );

  it(
    "transformResponseObject matches the original",
    async () =>
      await checkParity(response, transformResponseObject, originalTransformResponseObject),
    TIMEOUT_MS,
  );

  it(
    "transformResponsesObject matches the original",
    async () =>
      await checkParity(
        responses,
        transformResponsesObject,
        originalTransformResponsesObject,
        RESPONSES_EXAMPLES,
      ),
    TIMEOUT_MS,
  );
});
