import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { pathToFileURL } from "node:url";
import { afterAll, describe, expect, it } from "vitest";
import { refForbiddenError } from "../../src/adapters/redocly-loader/schema-load-errors.js";
import openapiTS, { type OpenAPITypesafeError } from "../../src/index.js";

/**
 * One letter before `//` is a URL scheme, as for longer schemes: the generator reads no such URL,
 * so a root or a `$ref` written so is refused with its secrets hidden and a hint on how to write a
 * Windows path. One letter before one slash or backslash stays a drive path.
 */

const SECRET = "ONE-LETTER-SECRET";
const ONE_LETTER_URLS = [
  [`c://tok:${SECRET}@h.example/x.yaml`, "c://***@h.example/x.yaml"],
  [`C://tok:${SECRET}@h.example/x.yaml`, "c://***@h.example/x.yaml"],
  [`c:///tok:${SECRET}@h.example/x.yaml`, "c:///***@h.example/x.yaml"],
] as const;
const DRIVE_HINT = "A Windows path has one slash after its drive: C:/specs/a.yaml";
const workDir = fs.mkdtempSync(path.join(os.tmpdir(), "openapi-typesafe-one-letter-"));

afterAll(() => {
  fs.rmSync(workDir, { recursive: true, force: true });
});

async function failureOf(run: () => Promise<unknown>): Promise<OpenAPITypesafeError> {
  try {
    await run();
  } catch (error) {
    return error as OpenAPITypesafeError;
  }
  throw new Error("expected a failure");
}

/** A document file whose one response schema is the `$ref`. */
function documentWithRef(ref: string, name: string): URL {
  const content = { "application/json": { schema: { $ref: `${ref}#/X` } } };
  const responses = { "200": { description: "ok", content } };
  const info = { title: "t", version: "1" };
  const document = { openapi: "3.1.0", info, paths: { "/u": { get: { responses } } } };
  const file = path.join(workDir, `${name}.json`);
  fs.writeFileSync(file, JSON.stringify(document));
  return pathToFileURL(file);
}

describe("one-letter schemes", () => {
  it.each(ONE_LETTER_URLS)("openapiTS with the root %j refuses it with a hint", async (url, shown) => {
    const error = await failureOf(() => openapiTS(url, { silent: true }));

    expect(error.code).toBe("SCHEMA_SOURCE_INVALID");
    expect(error.message).toContain(`The schema ${shown} is a c: URL`);
    expect(error.message).toContain(DRIVE_HINT);
    expect(JSON.stringify({ message: error.message, details: error.details })).not.toContain(SECRET);
  });

  it.each(ONE_LETTER_URLS)("openapiTS with the $ref %j refuses it with a hint", async (ref) => {
    const document = documentWithRef(ref, `ref-${ONE_LETTER_URLS.findIndex(([url]) => url === ref)}`);

    const error = await failureOf(() => openapiTS(document, { silent: true }));

    expect(error.code).toBe("SCHEMA_REF_FORBIDDEN");
    expect(error.message).toContain(`Refused to load ${error.details.ref}: `);
    expect(error.message).toContain(DRIVE_HINT);
    expect(JSON.stringify({ message: error.message, details: error.details })).not.toContain(SECRET);
  });

  it("openapiTS with a refused $ref of a longer scheme gives no drive hint", async () => {
    const document = documentWithRef("s3://bucket/x.yaml", "ref-s3");

    const error = await failureOf(() => openapiTS(document, { silent: true }));

    expect(error.code).toBe("SCHEMA_REF_FORBIDDEN");
    expect(error.message).not.toContain(DRIVE_HINT);
  });

  it("refForbiddenError of a one-letter $ref in a remote document gives no drive hint", () => {
    const details = { reason: "local-ref-from-remote", base: "https://h.example/a.yaml" } as const;

    const error = refForbiddenError("c://h.example/x.yaml", details);

    expect(error.message).not.toContain(DRIVE_HINT);
  });

  it.each(["C:/specs/x.yaml", "C:\\specs\\x.yaml", "C:\\\\specs\\\\x.yaml"])(
    "openapiTS with the $ref %j reads it as a path",
    async (ref) => {
      const document = documentWithRef(ref, "ref-drive");

      const error = await failureOf(() => openapiTS(document, { silent: true }));

      expect(error.code).not.toBe("SCHEMA_REF_FORBIDDEN");
      expect(error.message).toContain("ENOENT");
    },
  );
});
