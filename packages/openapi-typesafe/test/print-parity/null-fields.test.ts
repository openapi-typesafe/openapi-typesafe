import { createConfig } from "@redocly/openapi-core";
import type ts from "typescript";
import { describe, expect, it } from "vitest";
import transformSchema from "../../src/api/transform-schema.js";
import type { IrDeclaration } from "../../src/domain/ir/nodes.js";
import { FIX } from "../../src/domain/output-fixes.js";
import openapiTS, {
  astToString,
  type OpenAPITSOptions,
  OpenAPITypesafeError,
} from "../../src/index.js";
import {
  COMPLETE_DOCUMENT,
  DEEP_DOCUMENT,
  type Place,
  placesOf,
  withNullAt,
} from "./null-fields-document.js";
import originalTransformSchema from "./original/index.js";
import {
  type ContextInput,
  createContext,
  failureText,
  OPTION_KEYS,
  pinnedInput,
  resetLegacyEnumState,
} from "./parity-arbitraries.js";

/**
 * A key without a value (`properties:`) is `null` in YAML, and means what a missing key means.
 * Each value of a complete document is taken away in turn: the types are those of the original,
 * with every option, and no output fix refuses a document that has types without it.
 */

type Transform = (schema: never, ctx: never) => readonly (IrDeclaration | ts.Node)[];
type Flags = ContextInput["flags"];

/** The whole matrix is a bounded number of short runs; this bound only stops a hung one. */
const HANG_GUARD_MS = 120_000;

/** Options that change the types of a document in ways that meet: enums, markers, path keys. */
const ALL_TOGETHER = Object.fromEntries(OPTION_KEYS.map((name) => [name, true])) as Flags;
const FLAG_SETS: readonly (readonly [string, Partial<Flags>])[] = [
  ["no option", {}],
  ...OPTION_KEYS.map((name) => [name, { [name]: true }] as const),
  ["every option", ALL_TOGETHER],
];

/**
 * The places whose types differ from the original's on purpose (docs/migration-guide.md): the
 * value `null` of a `const`, and `required:`, which the original took for a list of its own.
 */
const NULL_CONST = "components / schemas / Second / properties / kind / const";
const EMPTY_REQUIRED = ["Base", "Part", "Union"].map(
  (name) => `components / schemas / ${name} / required`,
);

/** Fixes that type the keys next to a `$ref`, where a property without a schema is refused. */
const SIBLING_FIXES: readonly string[] = [FIX.REF_SIBLINGS, "all"];
const NULL_SIBLING = "components / schemas / Sibling / properties / more";

const FIXES = [...Object.values(FIX), "all"] as const;
const MARKED = { enum: true, readWriteMarkers: true, arrayLength: true };

function targetAt(document: unknown, ref: string): unknown {
  const keys = ref.slice("#/".length).split("/");
  return keys.reduce<unknown>(
    (value, key) => (value as Record<string, unknown> | null | undefined)?.[key],
    document,
  );
}

/** The types of a document, or that it has none; `$defs` is optional since the fork. */
function typesOf(transform: Transform, document: unknown, flags: Partial<Flags>): string {
  resetLegacyEnumState();
  const context = {
    ...createContext(pinnedInput(flags)),
    resolve: (ref: string) => targetAt(document, ref),
  };
  try {
    const declarations = transform(structuredClone(document) as never, context as never);
    return astToString(declarations as never).replaceAll("$defs: {", "$defs?: {");
  } catch (error) {
    return failureText(error);
  }
}

/** The error of a run, or null where it gives types. */
async function failureOf(document: object, options: OpenAPITSOptions): Promise<unknown> {
  try {
    await openapiTS(document as never, options);
    return null;
  } catch (error) {
    return error;
  }
}

const isFailure = (types: string) => types.startsWith("error: ");
const nameOf = (place: Place) => place.join(" / ");

describe("a document with a key without a value", { timeout: HANG_GUARD_MS }, () => {
  it.each(FLAG_SETS)("transformSchema with %s has the types of the original", (_, flags) => {
    const whole = typesOf(originalTransformSchema, COMPLETE_DOCUMENT, flags);
    expect(typesOf(transformSchema, COMPLETE_DOCUMENT, flags)).toBe(whole);
    expect(isFailure(whole)).toBe(false);

    const different = placesOf(COMPLETE_DOCUMENT).filter((place) => {
      const document = withNullAt(COMPLETE_DOCUMENT, place);
      const original = typesOf(originalTransformSchema, document, flags);
      return !isFailure(original) && typesOf(transformSchema, document, flags) !== original;
    });

    const changed = [...(flags.propertiesRequiredByDefault ? EMPTY_REQUIRED : []), NULL_CONST];
    expect(different.map(nameOf)).toEqual(changed);
  });

  it.each(FIXES)("openapiTS with the fix %s refuses no more documents", async (fix) => {
    const redocly = await createConfig({});
    const options = { redocly, silent: true, ...MARKED };
    const refused: string[] = [];
    for (const place of placesOf(DEEP_DOCUMENT)) {
      const document = withNullAt(DEEP_DOCUMENT, place);
      const failure = await failureOf(document, { ...options, fix: [fix] });
      if (failure !== null) {
        expect(failure).toBeInstanceOf(OpenAPITypesafeError);
        const isRefusedAnyway = (await failureOf(document, options)) !== null;
        refused.push(...(isRefusedAnyway ? [] : [nameOf(place)]));
      }
    }

    expect(refused).toEqual(SIBLING_FIXES.includes(fix) ? [NULL_SIBLING] : []);
  });
});
