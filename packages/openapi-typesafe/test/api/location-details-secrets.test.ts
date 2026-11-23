import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { pathToFileURL } from "node:url";
import { afterAll, describe, expect, it } from "vitest";
import { createNodeFileSystem } from "../../src/adapters/node-file-system/node-file-system.js";
import { malformedRefsError } from "../../src/adapters/redocly-loader/malformed-refs.js";
import { createRedoclyConfigSource } from "../../src/adapters/redocly-loader/redocly-config-source.js";
import {
  loadFailedError,
  parseFailedError,
  refForbiddenError,
  relativeFileUrlError,
  urlInvalidError,
} from "../../src/adapters/redocly-loader/schema-load-errors.js";
import { InvalidRefError } from "../../src/application/transform/ref-type.js";
import openapiTS, { OpenAPITypesafeError } from "../../src/index.js";

/**
 * A detail that is one location (a `$ref`, a document, a file, a config path, a source text) may
 * hold a second URL after a space or glued to it. The detail hides its secrets exactly as the
 * message does: by the one-location rule, then by the free-text walk of every detail.
 */

const SECRET = "LOCATION-SECRET";
const LOCATIONS = [
  `./specs/a.yaml http://tok:${SECRET}@h.example/x.yaml`,
  `https://h.example/a b http://tok:${SECRET}@h2.example/x.yaml`,
  `./specs/a.yaml,http://tok:${SECRET}@h.example/x.yaml`,
  `../outside/http://tok:${SECRET}@h.example/x.yaml`,
];
/** Remote `$ref`s whose host is not allowed, so the loader refuses them. */
const REMOTE_REFS = [
  `https://h.example/a b http://tok:${SECRET}@h2.example/x.yaml`,
  `https://h.example/a,http://tok:${SECRET}@h2.example/x.yaml`,
];
const workDir = fs.mkdtempSync(path.join(os.tmpdir(), "openapi-typesafe-location-details-"));

afterAll(() => {
  fs.rmSync(workDir, { recursive: true, force: true });
});

/** The error that `run` throws or rejects with. */
async function errorOf(run: () => unknown): Promise<OpenAPITypesafeError> {
  try {
    const result = await run();
    if (result instanceof OpenAPITypesafeError) {
      return result;
    }
  } catch (error) {
    return error as OpenAPITypesafeError;
  }
  throw new Error("expected an error");
}

/** Every string in the details, also in nested lists and objects. */
function detailTexts(value: unknown): string[] {
  if (typeof value === "string") {
    return [value];
  }
  if (value !== null && typeof value === "object") {
    return Object.values(value).flatMap(detailTexts);
  }
  return [];
}

const ERRORS: readonly (readonly [string, (location: string) => unknown])[] = [
  ["SCHEMA_REF_FORBIDDEN ref", (at) => refForbiddenError(at, { reason: "unsupported-url" })],
  ["SCHEMA_REF_INVALID ref", (at) => new InvalidRefError(at)],
  ["SCHEMA_REF_INVALID refs", (at) => malformedRefsError([{ ref: at, pointer: "#/a", source: at }], new Error("bad"))],
  ["SCHEMA_SOURCE_INVALID text of a URL", (at) => urlInvalidError(`http://[${at}`, "string")],
  [
    "SCHEMA_SOURCE_INVALID text of a relative file URL",
    (at) => relativeFileUrlError(`file:${at}`, "string", new URL("https://h.example/")),
  ],
  ["OUTPUT_READ_FAILED file", (at) => createNodeFileSystem().readText(pathToFileURL(path.join(workDir, at)))],
  [
    "CLI_CONFIG_INVALID configPath",
    (at) => createRedoclyConfigSource(workDir).load(path.join(workDir, at, "redocly.yaml")),
  ],
];

describe("location details", () => {
  for (const [kind, errorFor] of ERRORS) {
    it.each(LOCATIONS)(`${kind} of %j hides the secret in details as in the message`, async (at) => {
      const error = await errorOf(() => errorFor(at));

      const texts = detailTexts(error.details).filter((text) => text.includes("@h"));
      expect(JSON.stringify(error.details)).not.toContain(SECRET);
      expect(texts.length).toBeGreaterThan(0);
      for (const text of texts) {
        expect(error.message).toContain(text);
      }
    });
  }

  it.each(LOCATIONS)("SCHEMA_LOAD_FAILED and SCHEMA_PARSE_FAILED source of %j hide the secret", (at) => {
    const loadFailed = loadFailedError(at, new Error("404 Not Found"));
    const parseFailed = parseFailedError("yaml", at, new Error("bad indent"));

    expect(JSON.stringify([loadFailed.details, parseFailed.details])).not.toContain(SECRET);
    expect(parseFailed.details.source).toBe(loadFailed.details.source);
  });

  // A URL as a `$ref` writes it may hold a space before its query, which ends a URL in free text;
  // only the one-location rule hides that query.
  const SPACED_URL = `https://h.example/my pet.yaml?key=${SECRET}`;
  const SHOWN_SPACED_URL = "https://h.example/my pet.yaml?***";

  it.each([
    ["SCHEMA_REF_FORBIDDEN ref", () => refForbiddenError(SPACED_URL, { reason: "unsupported-url" })],
    ["SCHEMA_LOAD_FAILED source", () => loadFailedError(SPACED_URL, new Error("404 Not Found"))],
    ["SCHEMA_PARSE_FAILED source", () => parseFailedError("yaml", SPACED_URL, new Error("bad"))],
  ])("%s of a URL with a space before its query hides the query", (_kind, errorFor) => {
    const error = errorFor();

    expect(Object.values(error.details)).toContain(SHOWN_SPACED_URL);
  });

  it("SCHEMA_REF_INVALID refs of a URL with a space before its query hide the query", () => {
    const found = { ref: SPACED_URL, pointer: "#/a", source: SPACED_URL };

    const error = malformedRefsError([found], new Error("bad"));

    expect(error.details.refs).toEqual([{ ref: SHOWN_SPACED_URL, pointer: "#/a", source: SHOWN_SPACED_URL }]);
  });

  it.each(REMOTE_REFS)("openapiTS with a refused $ref %j hides the secret in details.ref", async (at) => {
    const schema = { $ref: `${at}#/X` };
    const content = { "application/json": { schema } };
    const responses = { "200": { description: "ok", content } };
    const info = { title: "t", version: "1" };
    const document = { openapi: "3.1.0", info, paths: { "/u": { get: { responses } } } };
    const file = path.join(workDir, `refs-${REMOTE_REFS.indexOf(at)}.json`);
    fs.writeFileSync(file, JSON.stringify(document));

    const error = await errorOf(() =>
      openapiTS(pathToFileURL(file), { silent: true, remoteRefHosts: ["example.com"] }),
    );

    expect(error.code).toBe("SCHEMA_REF_FORBIDDEN");
    expect(JSON.stringify({ message: error.message, details: error.details })).not.toContain(SECRET);
    expect(error.message).toContain(String(error.details.ref));
  });
});
