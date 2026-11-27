import { describe, expect, it } from "vitest";
import openapiTS, { astToString, type OpenAPI3, type OpenAPITSOptions } from "../../src/index.js";
import { typeErrorsOf } from "../typescript-diagnostics.js";

/**
 * Documents a fuzzer of composed schemas found (review round 19, seeds 21 and 23), pinned. Under
 * `--enum` an `allOf` item took the enum of a later item's union variant that a third item retypes
 * by a `$ref` variant or an enum of its own, so the variant printed no such value and the property
 * was `never`. Each value the document admits must stay a value of the generated property.
 */

const ref = (name: string) => ({ $ref: `#/components/schemas/${name}` });
const required = (m: unknown) => ({ type: "object", required: ["m"], properties: { m } });
const enumOf = (values: string[]) => ({ type: "string", enum: values });

/** Seed 21, case 45: a later item's `allOf` of a `oneOf` with a `$ref` variant retypes it. */
const CASE_21_45 = {
  E0: enumOf(["c"]),
  E2: enumOf(["a", "c"]),
  T0: {
    allOf: [
      required({ allOf: [{ const: "a" }], enum: ["a"] }),
      {
        anyOf: [
          required({ enum: ["a"] }),
          required(ref("E0")),
          required({ type: ["string", "null"], enum: ["a", "b"] }),
        ],
      },
      required({ allOf: [{ oneOf: [ref("E2"), enumOf(["b"])] }] }),
    ],
  },
};

/** Seed 23, case 13: a later item's enum retypes the variants of the middle item's union. */
const CASE_23_13 = {
  T0: {
    allOf: [
      required({ oneOf: [{ allOf: [enumOf(["b"])], enum: ["a", "b", "c"] }, { const: "b" }] }),
      {
        anyOf: [
          required({ allOf: [{ const: "c" }] }),
          required({ const: "b" }),
          required({
            anyOf: [
              { allOf: [{ type: ["string", "null"], enum: ["a", null] }], enum: ["a", "b", "c"] },
              enumOf(["a", "b", "c"]),
            ],
          }),
        ],
      },
      required({ enum: ["a", "b"] }),
    ],
  },
};

async function generate(schemas: Record<string, unknown>, options: OpenAPITSOptions): Promise<string> {
  const info = { title: "t", version: "1" };
  const document = { openapi: "3.1.0", info, paths: {}, components: { schemas } } as OpenAPI3;
  return astToString(await openapiTS(document, { silent: true, enum: true, ...options }));
}

/** Lines that fail to compile where the property `m` of `name` admits none of `values`. */
function admitsCheck(name: string, values: readonly string[]): string {
  return [
    `type M = NonNullable<components["schemas"]["${name}"]["m"]>;`,
    `type TextOf<Value> = Value extends \`\${infer Text}\` ? Text : never;`,
    ...values.map((value, index) => `const admits${index}: "${value}" extends TextOf<M> ? true : false = true;`),
  ].join("\n");
}

const FLAG_SETS: [string, OpenAPITSOptions][] = [
  ["--enum", {}],
  ["--enum --enum-values", { enumValues: true }],
  ["--enum --dedupe-enums", { dedupeEnums: true }],
];

describe("--enum fuzz cases of retyped union variants", () => {
  it.each(FLAG_SETS)("openapiTS keeps the value of case 21-45 with %s", async (_, options) => {
    const output = await generate(CASE_21_45, options);

    expect(typeErrorsOf(`${output}\n${admitsCheck("T0", ["a"])}`)).toEqual([]);
  });

  it.each(FLAG_SETS)("openapiTS keeps the values of case 23-13 with %s", async (_, options) => {
    const output = await generate(CASE_23_13, options);

    expect(typeErrorsOf(`${output}\n${admitsCheck("T0", ["a", "b"])}`)).toEqual([]);
  });
});

/**
 * The inline parts that type a place's values are read once per list, values and form
 * (`InlineCandidates`). A differential fuzz run found where each part of that key matters, and a
 * review where a part that lists a value in a `$ref` variant ends the parts read.
 */
const withM = (m: unknown) => ({ properties: { m } });
const withMode = (mode: unknown) => ({ type: "object", properties: { mode } });

/** A const item after a union item: its literal form finds the enum the middle item prints. */
const CONST_AFTER_UNION = {
  T5: { allOf: [withM({ anyOf: [{ enum: ["a"] }] }), withM({ enum: ["a"] }), withM({ const: "a" })] },
};

/**
 * A `$ref` variant of an earlier item lists `d`: that part decides `d` at any rank, so the parts
 * read for a later variant end there and `d` keeps the `$ref`'s enum, not the variant's own.
 */
const REF_VARIANT_BEFORE_ENUMS = {
  E0: { enum: ["d"] },
  T0: {
    oneOf: [
      {
        allOf: [
          { allOf: [{ properties: { n: { oneOf: [ref("E0")] } } }] },
          { allOf: [{ properties: { n: { enum: ["a", "d"] } } }, { properties: { n: { enum: ["a"] } } }] },
        ],
      },
    ],
  },
};

/** A union item whose variants list a value the first item's enum types, and one it does not. */
const UNION_AFTER_ENUM = {
  T0: { allOf: [withM({ enum: ["b"] }), withM({ oneOf: [{ const: "a" }, { enum: ["b", null] }] })] },
};

/** Variants next to an item's enum, a `$ref` variant item, and an item's own union. */
const REF_ITEM_BEFORE_UNION_ITEM = {
  M: enumOf(["a", "b"]),
  P: {
    allOf: [
      withMode(enumOf(["a", "b", "c"])),
      withMode({ oneOf: [ref("M")] }),
      withMode({ oneOf: [enumOf(["a", "y"])] }),
    ],
    oneOf: [withMode({ enum: ["a"] }), withMode({ enum: ["b"] })],
  },
};

/** A `const` variant next to an item's enum and two items' own unions. */
const CONST_VARIANT_NEXT_TO_UNION_ITEMS = {
  P: {
    allOf: [
      withMode(enumOf(["a", "b"])),
      withMode({ oneOf: [enumOf(["a"])] }),
      withMode({ oneOf: [enumOf(["a", "z"])] }),
    ],
    oneOf: [withMode({ const: "a" })],
  },
};

/**
 * Enum items around an item whose union has one `$ref` variant, next to a union whose variants
 * list the values as an enum and as a `const`. The item that ends the reading is read for the
 * values in each form (`endingInlineCandidate`), and the two give different items.
 */
const ENDING_ITEM_IN_TWO_FORMS = {
  C: { const: "a" },
  U: { oneOf: [{ const: "a" }, enumOf(["a", "b"])] },
  P: {
    type: "object",
    properties: {
      s: {
        allOf: [enumOf(["a", "b"]), { oneOf: [ref("C")] }, enumOf(["a", "b"])],
        oneOf: [ref("U"), enumOf(["a", "b"]), { const: "b" }],
      },
    },
  },
};

/**
 * A place whose items list `a` and `b` as `const`s, as enums and in unions with a `$ref` of each
 * form. The inline candidates of the place's list are read once per values and form
 * (`inlineCandidatesOf`): `b` as an enum is the first enum item's member (`E.b`), not the member
 * the reading of `b` as a `const` gives (found by the round-9 fuzz, seed 23).
 */
const CANDIDATES_IN_TWO_FORMS = {
  E: enumOf(["a", "b"]),
  C: { const: "a" },
  P: {
    type: "object",
    properties: {
      s: {
        allOf: [
          { const: "b" },
          { oneOf: [enumOf(["b"]), ref("C")] },
          { const: "a" },
          enumOf(["a"]),
          { oneOf: [enumOf(["a"]), ref("E")] },
        ],
        oneOf: [{ type: "string" }],
      },
    },
  },
};

describe("--enum inline parts read once per list, values and form", () => {
  // With one reading for both forms, `b` of the two enum items printed as the literal `"b"`.
  it("openapiTS types a value by the item that ends the reading for the value's own form", async () => {
    const output = await generate(ENDING_ITEM_IN_TWO_FORMS, {});

    expect(output).toContain(
      "s?: ((UOneOf1 | PSOneOf1 | PS.b) & " +
        'components["schemas"]["C"] & (UOneOf1 | PSOneOf1 | PS.b)) & (components["schemas"]["U"] | PSOneOf1 | "b");',
    );
  });

  // With one reading of the candidates for both forms, `b` took the member of its const reading.
  it("openapiTS reads the inline candidates of a value for its own form", async () => {
    const output = await generate(CANDIDATES_IN_TWO_FORMS, { fix: ["all"] });

    expect(output).toContain(
      's?: (E.b & (E.b | components["schemas"]["C"]) & PS & PSOneOf0.a & ' +
        '(PSOneOf0.a | components["schemas"]["E"])) | string;',
    );
  });

  it("openapiTS types an item's const by the enum a later item prints, not by a union item's variant", async () => {
    const output = await generate(CONST_AFTER_UNION, {});

    expect(output).toContain("/** @constant */\n            m?: T5M;");
  });

  it("openapiTS types each variant's values by the item that types those values", async () => {
    const output = await generate(UNION_AFTER_ENUM, {});

    expect(output).toContain('m?: "a" | (T0M | null);');
  });

  it("openapiTS types a value a $ref variant lists by that $ref's enum", async () => {
    const output = await generate(REF_VARIANT_BEFORE_ENUMS, {});

    expect(output).toContain("n?: T0OneOf0N.a | E0;");
  });

  // A union variant comes after every item, so only an item that ends the reading types its
  // values there: one whose union has a `$ref` variant (ADR-021 rule 4).
  it("openapiTS types a variant's value by the $ref variant of an item before the others", async () => {
    const output = await generate(REF_ITEM_BEFORE_UNION_ITEM, {});

    expect(output).toContain("mode?: M | PMode.c;");
    expect(output).toContain("mode?: M.a | PModeOneOf0.y;");
  });

  // A literal takes the form of the first item that lists it, wherever that item is.
  it("openapiTS types a const variant's value by the first item that lists it", async () => {
    const output = await generate(CONST_VARIANT_NEXT_TO_UNION_ITEMS, {});

    expect(output).toContain("mode?: PMode.a;");
    expect(output).toContain("mode?: PMode.a | PModeOneOf0.z;");
  });
});
