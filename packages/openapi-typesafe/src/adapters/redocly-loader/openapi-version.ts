import { versionUnsupportedError } from "./schema-load-errors.js";

const UNSUPPORTED_FORMAT_MESSAGE = "Unsupported schema format, expected `openapi: 3.x`";

/** The versions Redocly knows, by the start of the text, as it reads them. */
const SUPPORTED_VERSION = /^3\.[012]/;

const FIRST_MAJOR = 3;
const NEXT_MAJOR = 4;

/** How the message names a value that is no text. */
function valueName(value: unknown): string {
  if (typeof value === "number") {
    return `the number ${value}`;
  }
  return Array.isArray(value) ? "a list" : `of type ${typeof value}`;
}

/** Why a truthy `openapi` value is no version the generator reads. */
function versionMessage(version: unknown): string {
  const isOtherMajor =
    typeof version === "number" && !(version >= FIRST_MAJOR && version < NEXT_MAJOR);
  if (typeof version === "string" || isOtherMajor) {
    return `Unsupported OpenAPI version: ${version}`;
  }
  // YAML reads an unquoted `openapi: 3.1` as a number.
  return (
    `The openapi field must be a string, but it is ${valueName(version)}. ` +
    'Write the full version in quotes, for example openapi: "3.0.3"'
  );
}

/**
 * Accept the OpenAPI 3.x versions that Redocly reads; Swagger 2, a version that is no text and
 * other formats get their own message. Redocly throws a plain error for each version it does not
 * read. An empty file or a `null` root parses to nothing, so it is checked before any field.
 */
export function assertOpenAPI3(document: unknown): void {
  if (typeof document !== "object" || document === null) {
    throw versionUnsupportedError(UNSUPPORTED_FORMAT_MESSAGE, {});
  }
  const parsed = document as Record<string, unknown>;
  if (parsed.swagger) {
    throw versionUnsupportedError(
      "Unsupported Swagger version: 2.x. Use OpenAPI 3.x instead.",
      parsed,
    );
  }
  if (!parsed.openapi) {
    throw versionUnsupportedError(UNSUPPORTED_FORMAT_MESSAGE, parsed);
  }
  if (typeof parsed.openapi !== "string" || !SUPPORTED_VERSION.test(parsed.openapi)) {
    throw versionUnsupportedError(versionMessage(parsed.openapi), parsed);
  }
}
