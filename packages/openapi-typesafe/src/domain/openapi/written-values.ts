import { countNodes, isAliasExpansionExcessive } from "./alias-expansion.js";
import { repeatedTooOftenError, walkDocumentObjects } from "./document-walk.js";

/**
 * Values the output holds in full, in a comment or as a literal type. An object they share is
 * written once per reference (`document-walk.ts`), so 30 schemas whose `default` and an `x-` key
 * refer to the next one would write 2^30 of them.
 */
const WRITTEN_KEYS = ["const", "default", "description", "enum", "example", "examples"] as const;

/** Every value of the document that is written in full and is no plain text or number. */
function writtenValuesOf(document: unknown): object[] {
  const values: object[] = [];
  walkDocumentObjects(document, (holder) => {
    for (const key of WRITTEN_KEYS) {
      const value = holder[key];
      if (typeof value === "object" && value !== null) {
        values.push(value);
      }
    }
    return false;
  });
  return values;
}

/** Refuse a document whose values, written in full, pass the limit for the aliases of YAML. */
export function refuseRepeatedValues(document: unknown): void {
  if (isAliasExpansionExcessive(countNodes(writtenValuesOf(document)))) {
    throw repeatedTooOftenError();
  }
}
