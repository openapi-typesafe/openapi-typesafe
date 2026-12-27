import { astToString, transformSchemaObject } from "../../src/index.js";
import { DEFAULT_CTX } from "../test-helpers.js";

/**
 * Many enums through the exported per-object transformer, on one context under `--enum` and
 * `--dedupe-enums`. Only this entry point shares enums as each request comes: `openapiTS` shares
 * them at the end of the run, so its runs never fill the cache of each request's members.
 */

/** The types of `size` enum schemas, each of a value of its own, on one shared context. */
export function perObjectEnumsRun(size: number): string {
  const ctx = { ...DEFAULT_CTX, enum: true, dedupeEnums: true, injectFooter: [] };
  const types: string[] = [];
  for (let at = 0; at < size; at++) {
    const schema = { type: "string" as const, enum: [`v${at}`, "b"] };
    const path = `#/components/schemas/E${at}`;
    types.push(astToString(transformSchemaObject(schema, { path, ctx })));
  }
  return types.join("");
}
