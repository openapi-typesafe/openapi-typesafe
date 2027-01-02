import * as fc from "fast-check";
import { describe, expect, it } from "vitest";
import { generationFailure } from "./defensive-helpers.js";

/**
 * A wrong `openapi` or `swagger` value is an error of the document, with a code and a text that
 * says what to write. Redocly throws a plain error for it, which the CLI reported as a bug.
 */

const CODE = "SCHEMA_VERSION_UNSUPPORTED";
const documentOf = (openapi: unknown) => ({ openapi, info: { title: "a", version: "1" }, paths: {} });

const mustBeString = (received: string) =>
  `The openapi field must be a string, but it is ${received}. Write the full version in quotes, for example ` +
  `openapi: "3.0.3"`;

describe("an openapi field that is no version text", () => {
  it.each([
    [3, "the number 3"],
    [3.1, "the number 3.1"],
    [["3.0.3"], "a list"],
    [{ version: "3.0.3" }, "of type object"],
    [true, "of type boolean"],
  ])("openapiTS with openapi %j asks for a string in quotes", async (openapi, received) => {
    expect(await generationFailure(documentOf(openapi) as never)).toMatchObject({
      code: CODE,
      message: mustBeString(received),
      details: { openapi },
    });
  });

  it("openapiTS with the YAML text openapi: 3.1 asks for a string in quotes", async () => {
    const error = await generationFailure("openapi: 3.1\ninfo: {title: a, version: '1'}\npaths: {}\n");

    expect(error).toMatchObject({ code: CODE, message: mustBeString("the number 3.1") });
  });

  it.each([
    [2, "Unsupported OpenAPI version: 2"],
    [4, "Unsupported OpenAPI version: 4"],
    ["3", "Unsupported OpenAPI version: 3"],
    ["3.5.0", "Unsupported OpenAPI version: 3.5.0"],
    ["3x", "Unsupported OpenAPI version: 3x"],
    [" 3.0.3", "Unsupported OpenAPI version:  3.0.3"],
    ["4.0.0", "Unsupported OpenAPI version: 4.0.0"],
    ["", "Unsupported schema format, expected `openapi: 3.x`"],
    [null, "Unsupported schema format, expected `openapi: 3.x`"],
  ])("openapiTS with openapi %j names the version", async (openapi, message) => {
    expect(await generationFailure(documentOf(openapi) as never)).toMatchObject({ code: CODE, message });
  });

  it.each([2, "2.0", true, ["2.0"]])("openapiTS with swagger %j says to use OpenAPI 3.x", async (swagger) => {
    expect(await generationFailure({ swagger } as never)).toMatchObject({
      code: CODE,
      message: "Unsupported Swagger version: 2.x. Use OpenAPI 3.x instead.",
    });
  });

  it("openapiTS with any JSON value that is no version fails with the typed error", async () => {
    const wrongVersion = fc.jsonValue().filter((value) => typeof value !== "string" || !/^3\.[012]/.test(value));
    await fc.assert(
      fc.property(wrongVersion, async (openapi) => {
        expect(await generationFailure(documentOf(openapi) as never)).toMatchObject({ code: CODE });
      }),
    );
  });
});
