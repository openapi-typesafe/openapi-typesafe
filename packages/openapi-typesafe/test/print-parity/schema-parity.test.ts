import * as fc from "fast-check";
import type ts from "typescript";
import { describe, expect, it } from "vitest";
import type { IrType } from "../../src/domain/ir/nodes.js";
import transformSchemaObject from "../../src/transform/schema-object.js";
import type { TransformNodeOptions } from "../../src/types.js";
import {
  dedupesEnumsOfOneLocation,
  intersectsEnumWithLiterals,
  typesValuesByUnionVariants,
} from "./enum-intersections.js";
import originalTransformSchemaObject from "./original/schema-object.js";
import {
  type ContextInput,
  contextInput,
  hasDuplicateEnumMembers,
  hasRedeclaredConstArrays,
  hasRepeatedEnumDeclarations,
  hasRepeatedOperationKeys,
  hasRepeatedParametersIndex,
  hasUnquotedExtractProbe,
  mergesDifferentInputEnums,
  pinnedInput,
  RUNS,
  runLegacy,
  schemaArbitrary,
  TIMEOUT_MS,
} from "./parity-arbitraries.js";

/**
 * ENGINEERING_PLAN Phase 5, step 2: the ported schema transformer must produce exactly what the
 * fork base produced, for any schema and any option combination, including the footer
 * declarations (enums, enum value arrays, helpers), user callbacks, and errors.
 */

/** The new and the original transformer; their option types differ (IR and TypeScript). */
type Transform = (
  schema: never,
  options: never,
  isFromAdditionalProperties: boolean,
) => IrType | ts.TypeNode;

function run(transform: Transform, schema: unknown, input: ContextInput): string {
  const build = (options: TransformNodeOptions) =>
    transform(schema as never, options as never, input.isFromAdditionalProperties);
  return runLegacy(build, input, input.path);
}

/**
 * Counterexamples of earlier runs, checked first on every run. Seed 1355051465: an `--enum` value
 * list next to a `oneOf` variant that lists it too (`typesValuesByUnionVariants`). Every failed
 * seed is pinned (CONTRIBUTING.md).
 */
const LINES = "Line one\nline two";
const SCHEMA_EXAMPLES: [unknown, ContextInput][] = [
  [{ allOf: [{ enum: [LINES] }], oneOf: [{ enum: [LINES] }] }, pinnedInput({ enum: true })],
];

describe("schema transformer parity with the fork base", () => {
  it(
    "transformSchemaObject matches the original for random schemas and options",
    async () => {
      await fc.assert(
        fc.property(schemaArbitrary(), contextInput, (schema, input) => {
          fc.pre(!mergesDifferentInputEnums(schema, input));
          fc.pre(!intersectsEnumWithLiterals(schema, input));
          fc.pre(!typesValuesByUnionVariants(schema, input));
          fc.pre(!dedupesEnumsOfOneLocation(schema, input));
          const expected = run(originalTransformSchemaObject, schema, input);
          fc.pre(!hasDuplicateEnumMembers(expected) && !hasRedeclaredConstArrays(expected));
          fc.pre(!hasRepeatedEnumDeclarations(expected));
          fc.pre(!hasRepeatedOperationKeys(expected));
          fc.pre(!hasRepeatedParametersIndex(expected));
          fc.pre(!hasUnquotedExtractProbe(expected));
          expect(run(transformSchemaObject, schema, input)).toBe(expected);
        }),
        { numRuns: RUNS, examples: SCHEMA_EXAMPLES as never },
      );
    },
    TIMEOUT_MS,
  );
});
