import { describe, expect, it } from "vitest";
import { TypeScriptNotFoundError } from "../../src/adapters/type-ast-bridge/load-typescript.js";
import { UnreadablePropertyError, UnreadableTypeError } from "../../src/api/schema-callbacks.js";
import { EmptyEnumNameError } from "../../src/application/transform/footer/enum-naming.js";
import { InvalidRefError } from "../../src/application/transform/ref-type.js";
import { InvalidPropertyError } from "../../src/application/transform/schema/invalid-property-error.js";
import { InvalidSchemaError } from "../../src/application/transform/schema/schema-transform.js";
import {
  ERROR_CODES,
  isOpenAPITypesafeError,
  OpenAPITypesafeError,
} from "../../src/domain/errors.js";

describe("OpenAPITypesafeError", () => {
  it("constructor keeps the code, the message, the details and the cause", () => {
    const cause = new Error("disk full");

    const error = new OpenAPITypesafeError({
      code: ERROR_CODES.OUTPUT_WRITE_FAILED,
      message: "Cannot write a.ts",
      details: { path: "a.ts" },
      cause,
    });

    expect(error).toBeInstanceOf(Error);
    expect(error).toMatchObject({ code: "OUTPUT_WRITE_FAILED", message: "Cannot write a.ts" });
    expect(error.details).toEqual({ path: "a.ts" });
    expect(error.cause).toBe(cause);
  });

  it("constructor hides URL secrets in every detail, also nested, and keeps clean details as they are", () => {
    const clean = { path: "a.ts", hosts: ["h"] };
    const details = {
      text: "http://h/x see http://tok:URL-SECRET@h2/y",
      nested: { list: ["https://h/?k=URL-SECRET"] },
    };

    const shown = new OpenAPITypesafeError({
      code: ERROR_CODES.SCHEMA_SOURCE_INVALID,
      message: "m",
      details,
    });
    const kept = new OpenAPITypesafeError({
      code: ERROR_CODES.SCHEMA_SOURCE_INVALID,
      message: "m",
      details: clean,
    });

    expect(shown.details).toEqual({
      text: "http://h/x see http://***@h2/y",
      nested: { list: ["https://h/?***"] },
    });
    expect(kept.details).toBe(clean);
  });

  it("constructor hides a location detail by the one-location rule only", () => {
    // Free text would read `,http:` as a second URL; one location is one URL.
    const ref = "https://u:LOCATION-SECRET@h/a,http:x@y/b.yaml?k=1";

    const error = new OpenAPITypesafeError({
      code: ERROR_CODES.SCHEMA_REF_FORBIDDEN,
      message: "m",
      details: { reason: "host-not-allowed" },
      locations: { ref },
    });

    expect(error.details).toEqual({
      reason: "host-not-allowed",
      ref: "https://***@h/a,http:x@y/b.yaml?***",
    });
  });

  it("constructor without details or cause gives empty details and no cause", () => {
    const error = new OpenAPITypesafeError({ code: ERROR_CODES.OUTPUT_STALE, message: "stale" });

    expect(error.details).toEqual({});
    expect("cause" in error).toBe(false);
  });
});

describe("isOpenAPITypesafeError", () => {
  it("isOpenAPITypesafeError with an instance returns true", () => {
    const error = new OpenAPITypesafeError({ code: ERROR_CODES.OUTPUT_STALE, message: "stale" });

    expect(isOpenAPITypesafeError(error)).toBe(true);
  });

  it("isOpenAPITypesafeError with the same shape from another copy of the class returns true", () => {
    const copy = Object.assign(new Error("stale"), { code: "OUTPUT_STALE", details: {} });

    expect(isOpenAPITypesafeError(copy)).toBe(true);
  });

  it("isOpenAPITypesafeError with an unknown code, a Node error or a non-error returns false", () => {
    const unknownCode = Object.assign(new Error("x"), { code: "ENOENT", details: {} });
    const withoutDetails = Object.assign(new Error("x"), { code: "OUTPUT_STALE" });

    expect(isOpenAPITypesafeError(unknownCode)).toBe(false);
    expect(isOpenAPITypesafeError(withoutDetails)).toBe(false);
    expect(isOpenAPITypesafeError({ code: "OUTPUT_STALE", details: {} })).toBe(false);
    expect(isOpenAPITypesafeError(null)).toBe(false);
  });
});

describe("typed error classes", () => {
  it.each([
    [new InvalidRefError("a.yaml"), "SCHEMA_REF_INVALID", { ref: "a.yaml" }],
    [new EmptyEnumNameError("-"), "ENUM_NAME_EMPTY", { name: "-" }],
    [
      new InvalidPropertyError("#/a", "b", []),
      "SCHEMA_PROPERTY_INVALID",
      { path: "#/a", property: "b", received: "Array" },
    ],
    [
      new InvalidSchemaError(1, "#/a"),
      "SCHEMA_OBJECT_INVALID",
      { path: "#/a", received: "number" },
    ],
    [
      new UnreadablePropertyError("#/a"),
      "CALLBACK_RESULT_UNREADABLE",
      { callback: "transformProperty", path: "#/a" },
    ],
    [
      new UnreadableTypeError("postTransform", "#/a"),
      "CALLBACK_RESULT_UNREADABLE",
      { callback: "postTransform", path: "#/a" },
    ],
    [
      new TypeScriptNotFoundError(),
      "TYPESCRIPT_NOT_FOUND",
      { packages: ["typescript", "@typescript/typescript6"] },
    ],
  ])("%s has its code and details", (error, code, details) => {
    expect(error).toBeInstanceOf(OpenAPITypesafeError);
    expect(error.code).toBe(code);
    expect(error.details).toEqual(details);
  });
});
