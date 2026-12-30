import { withInvalidObjectNamed } from "../domain/openapi/invalid-objects.js";

/**
 * Run a step over a bundled document, and report a value of a wrong kind that it failed on
 * (`operationId: 3`), which the lint lets through, as `SCHEMA_OBJECT_INVALID`.
 */
export function withInvalidObjectsReported<T>(document: unknown, run: () => T): T {
  try {
    return run();
  } catch (error) {
    throw withInvalidObjectNamed(error, document);
  }
}
