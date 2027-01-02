import * as fc from "fast-check";
import { beforeAll, describe, expect, it } from "vitest";
import { createDocumentRun } from "../../src/api/document-run.js";
import { defaultGeneratorPorts } from "../../src/api/openapi-ts.js";
import transformSchema from "../../src/api/transform-schema.js";
import { astToString, type OpenAPI3 } from "../../src/index.js";
import { RecordingDeprecations } from "../fakes/recording-deprecations.js";
import { typeErrorsOf } from "../typescript-diagnostics.js";
import { heldType } from "./enum-base-holders.js";
import { CASE, type Case, documentOf, expectedOf, isMembersOnly, optionsOf } from "./enum-base-values-cases.js";

/**
 * A seeded property over the forms an `allOf` base and a value next to it take under `--enum`:
 * `Cat.mode` admits exactly the values both parts admit as each prints alone, `null` included,
 * whatever form either part types them in. The cases cover the base's form (inline enum, `$ref`
 * enum, a part with both `allOf` and an enum, nullable unions and OpenAPI 3.0 nullable wrappers),
 * the value's form, `--exclude-deprecated`, the `nullable-enums` fix, and Node API callbacks that
 * replace, wrap or leave the base (IR and legacy ones), and where the narrowing schema is held:
 * a component, a record value, a nested record, an array, an operation or a component response
 * or request body (`enum-base-holders.ts`); where the base is held (a component, an array's
 * `items`, a `$defs` entry); and a `oneOf` of two variants that share the base, in either order.
 * Where the base still prints its enum, the value is typed by its members alone, with no literal
 * next to them (that one only the printed text shows). All cases compile in one program, so the
 * run stays within the PR budget.
 */

const SEED = 20261123;
const CASES = 96;

async function generated(sample: Case): Promise<string> {
  const options = optionsOf(sample);
  // Legacy callbacks report their deprecation here, not on the test process.
  const deprecations = new RecordingDeprecations();
  const ports = { ...(await defaultGeneratorPorts(options)), deprecations };
  const document = documentOf(sample) as unknown as OpenAPI3;
  const { schema, ctx } = await createDocumentRun(document, options, ports);
  return astToString(transformSchema(schema, ctx));
}

/** The expected values as a TypeScript union of string literals (`never` for none). */
function expectedText(sample: Case): { readonly values: string; readonly isNull: boolean } {
  const { values } = expectedOf(sample);
  const strings = values.filter((value) => value !== null).map((value) => JSON.stringify(value));
  const union = strings.length === 0 ? "never" : strings.join(" | ");
  return { values: union, isNull: values.includes(null) };
}

/**
 * One case in a namespace of its own, with lines that fail where `Cat.mode` misses a value both
 * parts admit, admits one they do not, or gets `null` wrong. A value is read as its text, so an
 * enum member and its literal are the same value.
 */
function caseSource(output: string, index: number, sample: Case): string {
  const expected = expectedText(sample);
  const check = [
    `type Mode = Exclude<NonNullable<${heldType(sample.holder)}>["mode"], undefined>;`,
    // `${PetMode.a}` stays a template of the member; inferring from it reads its value. The
    // helper's parameter spreads the check over each member of the union.
    `type TextOf<Value> = Value extends \`\${infer Text}\` ? Text : never;`,
    "type Texts = TextOf<Mode>;",
    `type Expected = ${expected.values};`,
    // The errors name the case, so a failure points at the sample that broke.
    "type Missing = [Exclude<Expected, Texts>] extends [never] ? true : false;",
    "type Extra = [Exclude<Texts, Expected>] extends [never] ? true : false;",
    `export const missing: Missing extends true ? true : "Case${index} misses" = true;`,
    `export const extra: Extra extends true ? true : "Case${index} adds" = true;`,
    `type IsNull = null extends Mode ? true : false;`,
    `export const isNull: IsNull extends ${expected.isNull} ? true : "Case${index} null" = true;`,
  ].join("\n");
  return `namespace Case${index} {\n${output}\n${check}\n}`;
}

/**
 * A union of enum members and literals (`PetMode.a | "a"`, `(PetMode.a) | ("a")`): TypeScript
 * intersects the literal away next to the base, so only the printed text shows it.
 */
const BOTH_FORMS_RE = /\w\.\w+\)? \| \(?"/;

/** The cases whose output types a value in both forms where the base prints its members. */
function bothFormCases(outputs: readonly string[], samples: readonly Case[]): string[] {
  return samples.flatMap((sample, index) =>
    isMembersOnly(sample) && BOTH_FORMS_RE.test(outputs[index] ?? "") ? [`Case${index} both`] : [],
  );
}

/** The case each error names, or the error itself where it names none. */
function failedCases(errors: readonly string[]): string[] {
  return errors.map((error) => /Case\d+ \w+/.exec(error)?.[0] ?? error);
}

describe("--enum values next to allOf bases, seeded property", () => {
  let samples: readonly Case[] = [];
  let outputs: readonly string[] = [];

  // Both properties read the same outputs: each case is generated once.
  beforeAll(async () => {
    samples = await fc.sample(CASE, { seed: SEED, numRuns: CASES });
    outputs = await Promise.all(samples.map(generated));
  });

  it("openapiTS types exactly the values both parts admit", () => {
    const source = outputs.map((text, index) => caseSource(text, index, samples[index] as Case));

    const errors = typeErrorsOf(source.join("\n"));

    expect(failedCases(errors)).toEqual([]);
  });

  it("openapiTS types the values by the members alone where the base prints its enum", () => {
    const found = bothFormCases(outputs, samples);

    expect(found).toEqual([]);
  });
});
