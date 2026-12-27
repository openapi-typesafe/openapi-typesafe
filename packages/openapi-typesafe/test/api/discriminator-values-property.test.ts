import fc from "fast-check";
import { describe, expect, it } from "vitest";
import openapiTS, { astToString, type OpenAPI3 } from "../../src/index.js";
import { typeErrorsOf } from "../typescript-diagnostics.js";

/**
 * A seeded property of the `discriminator-values` fix over the forms a member declares its
 * discriminator property in (none, `const`, enum, with `null` in a 3.0 `nullable`, a 3.1 type
 * list or the enum) and over one or two owners in either order: the member's property admits
 * exactly the values its owners map to it and the values it declares itself, never `null`.
 * All cases compile in one program.
 */

const SEED = 20261124;
const CASES = 64;
const ref = (name: string) => ({ $ref: `#/components/schemas/${name}` });

type Declaration =
  | "none"
  | "const"
  | "enum"
  | "nullable-enum-3.0"
  | "nullable-const-3.0"
  | "type-list-null"
  | "enum-with-null";

interface Case {
  readonly declaration: Declaration;
  readonly hasSecondOwner: boolean;
  readonly secondValue: "cat" | "feline";
  readonly isSecondFirst: boolean;
}

const CASE: fc.Arbitrary<Case> = fc.record({
  declaration: fc.constantFrom<Declaration>(
    "none",
    "const",
    "enum",
    "nullable-enum-3.0",
    "nullable-const-3.0",
    "type-list-null",
    "enum-with-null",
  ),
  hasSecondOwner: fc.boolean(),
  secondValue: fc.constantFrom<"cat" | "feline">("cat", "feline"),
  isSecondFirst: fc.boolean(),
});

const DECLARED: Readonly<Record<Declaration, Record<string, unknown> | null>> = {
  none: null,
  const: { const: "cat" },
  enum: { type: "string", enum: ["cat"] },
  "nullable-enum-3.0": { type: "string", nullable: true, enum: ["cat"] },
  "nullable-const-3.0": { type: "string", nullable: true, const: "cat" },
  "type-list-null": { type: ["string", "null"], enum: ["cat"] },
  "enum-with-null": { enum: ["cat", null] },
};

function isOpenApi30(declaration: Declaration): boolean {
  return declaration.endsWith("3.0");
}

function owner(mapping: Record<string, string>) {
  const entries = Object.entries(mapping).map(([value, name]) => [value, ref(name).$ref]);
  const mapped = Object.fromEntries(entries);
  const members = [...new Set(Object.values(mapping))].map(ref);
  return { oneOf: members, discriminator: { propertyName: "kind", mapping: mapped } };
}

function schemasOf(sample: Case): Record<string, unknown> {
  const declared = DECLARED[sample.declaration];
  const properties = { name: { type: "string" }, ...(declared ? { kind: declared } : {}) };
  const owners: [string, unknown][] = [["Pet", owner({ cat: "Cat", dog: "Dog" })]];
  if (sample.hasSecondOwner) {
    const second: [string, unknown] = ["Animal", owner({ [sample.secondValue]: "Cat" })];
    owners[sample.isSecondFirst ? "unshift" : "push"](second);
  }
  const dog = { type: "object", properties: { kind: { const: "dog" } } };
  return { ...Object.fromEntries(owners), Cat: { type: "object", properties }, Dog: dog };
}

/** The values the property must admit: those the owners map, and the member's own. */
function expectedValues(sample: Case): string[] {
  const values = new Set(["cat"]);
  if (sample.hasSecondOwner) {
    values.add(sample.secondValue);
  }
  return [...values];
}

async function generated(sample: Case): Promise<string> {
  const components = { schemas: schemasOf(sample) };
  const version = isOpenApi30(sample.declaration) ? "3.0.3" : "3.1.0";
  const document = { openapi: version, info: { title: "t", version: "1" }, paths: {}, components };
  const options = { silent: true, fix: ["discriminator-values" as const] };
  return astToString(await openapiTS(document as OpenAPI3, options));
}

/** One case in a namespace, with a line that fails unless `Cat.kind` is exactly `expected`. */
function caseSource(output: string, index: number, sample: Case): string {
  const union = expectedValues(sample)
    .map((value) => JSON.stringify(value))
    .join(" | ");
  const check = [
    'type Kind = Exclude<components["schemas"]["Cat"]["kind"], undefined>;',
    `type Expected = ${union};`,
    "type IsWithin = [Kind] extends [Expected] ? true : false;",
    "type IsCovering = [Expected] extends [Kind] ? true : false;",
    "type IsExact = IsWithin extends true ? IsCovering : false;",
    // The error names the case, so a failure points at the sample that broke.
    `export const exact: IsExact extends true ? true : "Case${index} differs" = true;`,
  ].join("\n");
  return `namespace Case${index} {\n${output}\n${check}\n}`;
}

describe("discriminator-values fix, seeded property", () => {
  it("openapiTS types a member's property by exactly its owners' and its own values", async () => {
    const samples = fc.sample(CASE, { seed: SEED, numRuns: CASES });
    const outputs = await Promise.all(samples.map(generated));
    const sources = outputs.map((text, index) => caseSource(text, index, samples[index] as Case));

    const errors = typeErrorsOf(sources.join("\n"));

    const failed = errors.map((error) => samples[Number(/Case(\d+)/.exec(error)?.[1])]);
    expect(failed).toEqual([]);
  });
});
