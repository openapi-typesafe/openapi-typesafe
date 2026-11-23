import fc from "fast-check";
import { describe, expect, it } from "vitest";
import openapiTS, { astToString, type OpenAPI3, type OpenAPITSIrOptions } from "../../src/index.js";
import { typeErrorsOf } from "../typescript-diagnostics.js";

/**
 * A seeded property over the forms an `allOf` base and a value next to it take under `--enum`:
 * where a value fits both, the place is never `never`. The cases cover the base's form (inline
 * enum, `$ref` enum, nullable `oneOf`, a part with both `allOf` and an enum), the value's form
 * (`const`, enum, nullable enum), `--exclude-deprecated` on a deprecated base, the
 * `nullable-enums` fix, and Node API callbacks that replace the base's type. All cases compile
 * in one program, so the run stays within the PR budget.
 */

const SEED = 20261123;
const CASES = 64;
const VALUES = ["a", "b", "c"] as const;
const ref = (name: string) => ({ $ref: `#/components/schemas/${name}` });
const LITERALS_TEXT = VALUES.map((value) => JSON.stringify(value)).join(" | ");

type BaseForm = "inline" | "ref" | "nullable-one-of" | "all-of-enum";
type ValueForm = "const" | "enum" | "nullable-enum";
type Replacement = "none" | "component" | "whole-base" | "post-transform" | "property";

interface Case {
  readonly baseForm: BaseForm;
  readonly valueForm: ValueForm;
  readonly value: (typeof VALUES)[number];
  readonly isDeprecated: boolean;
  readonly excludeDeprecated: boolean;
  readonly nullableEnums: boolean;
  readonly replacement: Replacement;
}

const CASE: fc.Arbitrary<Case> = fc.record({
  baseForm: fc.constantFrom<BaseForm>("inline", "ref", "nullable-one-of", "all-of-enum"),
  valueForm: fc.constantFrom<ValueForm>("const", "enum", "nullable-enum"),
  value: fc.constantFrom(...VALUES),
  isDeprecated: fc.boolean(),
  excludeDeprecated: fc.boolean(),
  nullableEnums: fc.boolean(),
  replacement: fc.constantFrom<Replacement>("none", "component", "whole-base", "post-transform", "property"),
});

const enumOf = () => ({ type: "string", enum: [...VALUES] });

function baseMode(form: BaseForm): Record<string, unknown> {
  switch (form) {
    case "inline":
      return enumOf();
    case "ref":
      return ref("PetMode");
    case "nullable-one-of":
      return { oneOf: [enumOf(), { type: "null" }] };
    case "all-of-enum":
      return { allOf: [ref("PetMode")], enum: [...VALUES] };
  }
}

function valueMode(form: ValueForm, value: string): Record<string, unknown> {
  switch (form) {
    case "const":
      return { const: value };
    case "enum":
      return { type: "string", enum: [value] };
    case "nullable-enum":
      return { type: ["string", "null"], enum: [value, null] };
  }
}

function schemasOf(sample: Case): Record<string, unknown> {
  const mode = { ...baseMode(sample.baseForm), deprecated: sample.isDeprecated || undefined };
  return {
    PetMode: enumOf(),
    Pet: { type: "object", properties: { mode, name: { type: "string" } } },
    Cat: {
      allOf: [ref("Pet"), { type: "object", properties: { mode: valueMode(sample.valueForm, sample.value) } }],
    },
  };
}

const PET = "#/components/schemas/Pet";
const REPLACED_PATHS: Readonly<Record<Replacement, string | null>> = {
  none: null,
  component: "#/components/schemas/PetMode",
  "whole-base": PET,
  "post-transform": `${PET}/mode`,
  property: `${PET}/mode`,
};

/** Whether the document's type of the base has no `mode`: `--exclude-deprecated` drops it. */
function isModeDropped(sample: Case): boolean {
  return sample.isDeprecated && sample.excludeDeprecated;
}

function callbacksOf(sample: Case): OpenAPITSIrOptions {
  const { replacement } = sample;
  const path = REPLACED_PATHS[replacement];
  if (replacement === "post-transform") {
    return {
      irCallbacks: true,
      postTransform: (type, meta) => (meta.path === path ? LITERALS_TEXT : type),
    };
  }
  if (replacement === "property") {
    return {
      irCallbacks: true,
      transformProperty: (property, _schema, meta) =>
        meta.path === path ? { ...property, type: { kind: "raw", text: LITERALS_TEXT } } : undefined,
    };
  }
  // A replaced base keeps the document's properties: one that adds a dropped `mode` back
  // contradicts the document, and the generator cannot know of it.
  const members = isModeDropped(sample) ? "name?: string" : `mode?: ${LITERALS_TEXT}`;
  const text = replacement === "whole-base" ? `{ ${members} }` : LITERALS_TEXT;
  return { irCallbacks: true, transform: (_schema, meta) => (meta.path === path ? text : undefined) };
}

async function generated(sample: Case): Promise<string> {
  const components = { schemas: schemasOf(sample) };
  const document = { openapi: "3.1.0", info: { title: "t", version: "1" }, paths: {}, components };
  const options: OpenAPITSIrOptions = {
    silent: true,
    enum: true,
    excludeDeprecated: sample.excludeDeprecated,
    fix: sample.nullableEnums ? ["nullable-enums"] : [],
    ...callbacksOf(sample),
  };
  return astToString(await openapiTS(document as OpenAPI3, options));
}

/** One case in a namespace of its own, with a line that fails where `Cat.mode` is `never`. */
function caseSource(output: string, index: number): string {
  const check = [
    'type Value = NonNullable<components["schemas"]["Cat"]["mode"]>;',
    // The error names the case, so a failure points at the sample that broke.
    `export const admitted: [Value] extends [never] ? "Case${index} is never" : true = true;`,
  ].join("\n");
  return `namespace Case${index} {\n${output}\n${check}\n}`;
}

describe("--enum values next to allOf bases, seeded property", () => {
  it("openapiTS never types a value that fits both parts as never", async () => {
    const samples = fc.sample(CASE, { seed: SEED, numRuns: CASES });
    const outputs = await Promise.all(samples.map(generated));

    const errors = typeErrorsOf(outputs.map(caseSource).join("\n"));

    const failed = errors.map((error) => samples[Number(/Case(\d+)/.exec(error)?.[1])]);
    expect(failed).toEqual([]);
  });
});
