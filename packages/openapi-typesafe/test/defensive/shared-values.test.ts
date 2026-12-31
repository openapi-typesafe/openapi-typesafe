import { describe, expect, it } from "vitest";
import { doublingDocument, type ReferringKeys } from "../growth/shared-values.js";
import { documentWith, generateCompiling, generationFailure } from "./defensive-helpers.js";

/**
 * In a value without a type the bundler puts the target in the place of a `$ref`, so a schema can
 * hold itself there, or one object at 2^n places. A small document of that kind once ended the
 * process: out of memory cannot be caught.
 */

const SELF = { $ref: "#/components/schemas/S" };
/** Objects of one value, and operations that share it: more than 1,000,000 nodes together. */
const ROWS = 9_000;
const OPERATIONS = 150;
const SHARED = { $ref: "#/components/schemas/Target/example" };

/** The text of a document whose operations each have a media type that refers to one value. */
function sharingText(mediaType: Readonly<Record<string, unknown>>): string {
  const target = { type: "object", example: Array.from({ length: ROWS }, () => ({ a: 1 })) };
  const content = { "application/json": { schema: { type: "object" }, ...mediaType } };
  const operation = { get: { responses: { 200: { description: "OK", content } } } };
  const paths = Array.from({ length: OPERATIONS }, (_, index) => [`/p${index}`, operation]);
  return JSON.stringify(documentWith({ Target: target }, Object.fromEntries(paths)));
}

/** 2^30 places; no run could write or read them one by one. */
const LEVELS = 30;

describe("values without a type that refer to schemas", () => {
  it.each([
    ["an extension", { "x-a": SELF }],
    ["an extension next to other keys", { "x-a": { b: 1, ...SELF } }],
    ["an example", { example: SELF }],
    ["an example next to other keys", { example: { items: "x", ...SELF } }],
  ])("a schema that holds itself in %s fails with SCHEMA_TOO_DEEP", async (_name, holder) => {
    const error = await generationFailure(documentWith({ S: { type: "object", ...holder } }));

    expect(error).toMatchObject({ code: "SCHEMA_TOO_DEEP" });
  });

  it("an extension of the document that holds itself fails with SCHEMA_TOO_DEEP", async () => {
    const document = { ...documentWith({}), "x-o": { p: { $ref: "#/x-o" } } };

    expect(await generationFailure(document)).toMatchObject({ code: "SCHEMA_TOO_DEEP" });
  });

  it.each<ReferringKeys>(["an extension and default", "an extension and const", "an extension and description"])(
    "a value written in full through %s at 2^30 places fails with SCHEMA_TOO_DEEP",
    async (keys) => {
      const error = await generationFailure(doublingDocument(LEVELS, keys));

      expect(error).toMatchObject({ code: "SCHEMA_TOO_DEEP", details: { step: "transform" } });
      expect(error.message).toMatch(/repeat the same objects at more than 1000000 places/);
    },
  );

  it("a large value in the examples of many media types, which no type shows, gives types", async () => {
    const output = await generateCompiling(sharingText({ examples: { a: { value: SHARED } } }));

    expect(output).toContain('"/p149"');
  });

  it("a large example that many operations write in full fails with SCHEMA_TOO_DEEP", async () => {
    const error = await generationFailure(sharingText({ example: SHARED }));

    expect(error).toMatchObject({ code: "SCHEMA_TOO_DEEP", details: { step: "transform" } });
  });

  it.each([
    ["discriminator", { type: "object", discriminator: { propertyName: "kind" } }],
    ["allOf", { allOf: [{ type: "object" }] }],
  ])("a schema with %s at 2^30 places fails with SCHEMA_TOO_DEEP", async (_name, last) => {
    const error = await generationFailure(doublingDocument(LEVELS, "extensions", last));

    expect(error).toMatchObject({ code: "SCHEMA_TOO_DEEP", details: { step: "transform" } });
  });
});
