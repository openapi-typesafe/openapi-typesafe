import { countNodes, isAliasExpansionExcessive } from "./alias-expansion.js";
import { repeatedTooOftenError, walkDocumentObjects } from "./document-walk.js";

/**
 * Values the output holds in full, in a comment or as a literal type. An object they share is
 * written once per reference (`document-walk.ts`), so 30 schemas whose `default` and an `x-` key
 * refer to the next one would write 2^30 of them. An object is read once, though it may be at
 * several places, so a value counts wherever its key is, also where the output leaves it out
 * (an `example` of `items`).
 */
const WRITTEN_KEYS = ["const", "default", "description", "enum", "example"] as const;

/** The list of a schema is written; the map of a media type, a parameter or a header never is. */
function writtenExamples({ examples }: Readonly<Record<string, unknown>>): object[] {
  return Array.isArray(examples) ? [examples] : [];
}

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
    values.push(...writtenExamples(holder));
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
