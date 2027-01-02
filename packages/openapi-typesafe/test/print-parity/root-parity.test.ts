import * as fc from "fast-check";
import type ts from "typescript";
import { describe, expect, it } from "vitest";
import transformSchema from "../../src/api/transform-schema.js";
import type { IrDeclaration } from "../../src/domain/ir/nodes.js";
import { astToString } from "../../src/index.js";
import {
  documentArbitrary as document,
  injectArbitrary as inject,
} from "./document-arbitraries.js";
import {
  dedupesEnumsOfOneLocation,
  intersectsEnumWithLiterals,
  typesValuesByUnionVariants,
} from "./enum-intersections.js";
import originalTransformSchema from "./original/index.js";
import {
  type ContextInput,
  contextInput,
  createContext,
  failureText,
  hasBooleanPathKey,
  hasDuplicateEnumMembers,
  hasPathWithoutValue,
  hasRedeclaredConstArrays,
  hasRepeatedEnumDeclarations,
  hasRepeatedOperationKeys,
  hasRepeatedParametersIndex,
  hasRetypedEnumValues,
  hasUnquotedExtractProbe,
  indexesTemplatedEnumValues,
  listsExcludedOperations,
  mergesDifferentInputEnums,
  OPTION_KEYS,
  pinnedInput,
  RUNS,
  reachesFixedLegacyBug,
  resetLegacyEnumState,
  TIMEOUT_MS,
} from "./parity-arbitraries.js";

/**
 * ENGINEERING_PLAN Phase 5, step 6: the ported root transformer must produce exactly what the
 * fork base produced: helper types, injected code, the four root types with the `--root-types`
 * aliases, the footer, the `operations` fallback and the `--make-paths-enum` enum.
 */

/** A run transforms a whole document, several times the work of one node per run. */
const DOCUMENT_TIMEOUT_MS = TIMEOUT_MS * 4;

/** The new and the original transformer; their option types differ (IR and TypeScript). */
type Transform = (schema: never, ctx: never) => readonly (IrDeclaration | ts.Node)[];

/**
 * Whether the original exports a root alias and an enum under one name. That output does not
 * compile; task 7.4 renames the alias on purpose (upstream #2099, root-type-enum-collisions.test.ts).
 */
function hasRootAliasEnumCollision(output: string): boolean {
  const enums = new Set([...output.matchAll(/^export enum (\S+) \{/gm)].map((match) => match[1]));
  const aliases = [...output.matchAll(/^export type (\S+) = components\['/gm)];
  return aliases.some((match) => enums.has(match[1]));
}

function run(transform: Transform, value: unknown, input: ContextInput, code?: string): string {
  resetLegacyEnumState();
  const ctx = { ...createContext(input), inject: code };
  try {
    return astToString(transform(value as never, ctx as never));
  } catch (error) {
    return failureText(error);
  }
}

/**
 * Counterexamples of earlier runs, checked first on every run. Seed -238361748: an
 * `--enum-values` type of a templated path with `--path-params-as-types`. Seed -2008229445: the
 * enum of a path item parameter in a `oneOf` member, whose `--enum-values` type repeats
 * `parameters` inside `Extract`. Seed 287548961: under `--dedupe-enums`, an `allOf` of an empty
 * enum and another enum at one place, where the original deduped the empty part with another
 * schema's empty enum (`dedupesEnumsOfOneLocation`). Seed 438487375: the same under a nested inline
 * `allOf`, which is still one place. Seed -1120621184: under `--dedupe-enums`, a `oneOf` of two
 * empty enums that dedupe to one, which the union names twice, as the original did. Seeds
 * 1688948567 and -873301231: the same for two `patternProperties` of empty enums, which the index
 * signature's value names twice (`A | A`). Seed 982406046: the same for a header's `anyOf` whose
 * empty enums have different metadata keys. Seed 922336159: the same for a `oneOf` in the `oneOf` of
 * a component parameter. Every failed seed is pinned here (CONTRIBUTING.md).
 */
const NO_FLAGS = Object.fromEntries(OPTION_KEYS.map((name) => [name, false]));

const EXAMPLES = [
  [
    {
      paths: {
        "/a/{count}/{flag}/{count}": {
          post: {
            requestBody: {
              content: {
                "application/json": {
                  schema: { type: "string", enum: [], additionalProperties: true },
                },
              },
            },
          },
          trace: { $ref: "#/paths/~1new/get" },
        },
      },
    },
    {
      flags: { ...NO_FLAGS, enumValues: true, pathParamsAsTypes: true },
      callbacks: 0,
      path: "#/components/schemas/Root",
      isFromAdditionalProperties: false,
      hasDiscriminator: false,
      handledRefs: [],
    },
    undefined,
  ],
  [
    {
      paths: {
        "/items": {
          parameters: [{ in: "query", schema: { oneOf: [{ properties: { a: { enum: [] } } }] } }],
        },
      },
    },
    {
      flags: { ...NO_FLAGS, enumValues: true },
      callbacks: 0,
      path: "#/components/schemas/Root",
      isFromAdditionalProperties: false,
      hasDiscriminator: false,
      handledRefs: [],
    },
    undefined,
  ],
  [
    {
      webhooks: {
        a: { parameters: [{ in: "query", schema: { additionalProperties: { enum: [] } } }] },
        b: {
          parameters: [{ in: "query", schema: { allOf: [{ enum: [] }, { enum: ["x"] }] } }],
        },
      },
    },
    {
      flags: { ...NO_FLAGS, enum: true, dedupeEnums: true },
      callbacks: 0,
      path: "#/components/schemas/Root",
      isFromAdditionalProperties: false,
      hasDiscriminator: false,
      handledRefs: [],
    },
    undefined,
  ],
  [
    {
      components: {
        parameters: {
          Pet: {
            name: "q",
            in: "query",
            schema: {
              allOf: [
                {
                  allOf: [
                    { properties: { a: { enum: [] } } },
                    { enum: [0], "x-enum-descriptions": [] },
                  ],
                },
                { enum: [], "x-enum-descriptions": [] },
              ],
            },
          },
        },
      },
    },
    {
      flags: { ...NO_FLAGS, enum: true, dedupeEnums: true },
      callbacks: 0,
      path: "#/components/schemas/Root",
      isFromAdditionalProperties: false,
      hasDiscriminator: false,
      handledRefs: [],
    },
    undefined,
  ],
  [
    {
      paths: {
        "/items": {
          post: {
            responses: {
              200: {
                content: {
                  "application/json": { schema: { oneOf: [{ enum: [] }, { enum: [] }] } },
                },
              },
            },
          },
        },
      },
    },
    { ...pinnedInput({ enum: true, dedupeEnums: true }) },
    undefined,
  ],
  [
    {
      webhooks: {
        a: {
          get: {
            responses: {
              200: {
                headers: {
                  a: {
                    schema: {
                      patternProperties: {
                        "^a": { enum: [], "x-enum-descriptions": [] },
                        "^b": { enum: [], "x-enum-descriptions": [] },
                      },
                    },
                  },
                },
              },
            },
          },
        },
      },
    },
    { ...pinnedInput({ enum: true, dedupeEnums: true }) },
    undefined,
  ],
  [
    {
      webhooks: {
        a: {
          trace: {
            responses: {
              200: {
                content: {
                  "application/json": {
                    schema: { patternProperties: { "^b": { enum: [] }, "^a": { enum: [] } } },
                  },
                },
              },
            },
          },
        },
      },
    },
    { ...pinnedInput({ enum: true, dedupeEnums: true }) },
    undefined,
  ],
  [
    {
      paths: {
        "/items": {
          get: {
            responses: {
              200: {
                headers: {
                  a: {
                    schema: {
                      anyOf: [
                        { enum: [], "x-enum-descriptions": [] },
                        { enum: [], "x-enum-varnames": [] },
                      ],
                    },
                  },
                },
              },
            },
          },
        },
      },
    },
    { ...pinnedInput({ enum: true, dedupeEnums: true }) },
    undefined,
  ],
  [
    {
      components: {
        parameters: {
          Pet: {
            name: "q",
            in: "query",
            schema: { oneOf: [{ oneOf: [{ enum: [] }, { enum: [] }] }] },
          },
        },
      },
    },
    { ...pinnedInput({ enum: true, dedupeEnums: true }) },
    undefined,
  ],
] as unknown as [unknown, ContextInput, string | undefined][];

describe("root transformer parity with the fork base", () => {
  it(
    "transformSchema matches the original",
    async () => {
      await fc.assert(
        fc.property(document, contextInput, inject, (value, input, code) => {
          const original = run(originalTransformSchema, value, input, code);
          fc.pre(!hasRootAliasEnumCollision(original));
          fc.pre(!hasDuplicateEnumMembers(original) && !hasRedeclaredConstArrays(original));
          fc.pre(!hasRepeatedEnumDeclarations(original));
          fc.pre(!hasRepeatedOperationKeys(original));
          fc.pre(!hasRepeatedParametersIndex(original));
          fc.pre(!hasUnquotedExtractProbe(original));
          fc.pre(!hasBooleanPathKey(original));
          fc.pre(!indexesTemplatedEnumValues(original, input));
          fc.pre(!reachesFixedLegacyBug(value, input));
          fc.pre(!mergesDifferentInputEnums(value, input));
          fc.pre(!intersectsEnumWithLiterals(value, input));
          fc.pre(!typesValuesByUnionVariants(value, input));
          fc.pre(!dedupesEnumsOfOneLocation(value, input));
          fc.pre(!listsExcludedOperations(value, input));
          fc.pre(
            !input.flags.makePathsEnum ||
              !hasPathWithoutValue((value as { paths?: unknown }).paths),
          );
          const output = run(transformSchema, value, input, code);
          fc.pre(!hasRetypedEnumValues(output));
          expect(output).toBe(original);
        }),
        { numRuns: RUNS, examples: EXAMPLES },
      );
    },
    DOCUMENT_TIMEOUT_MS,
  );
});
