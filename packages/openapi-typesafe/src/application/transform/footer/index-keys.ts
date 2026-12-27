import type { IrType } from "../../../domain/ir/nodes.js";
import type { TemplateShape } from "../document/template-key-match.js";
import { type Evaluation, MISSING, OPAQUE } from "./evaluation.js";
import type { RawKeyTypes } from "./signature-candidates.js";

/** The keys of an indexed access (`T["key"]`, `T[number]`), as the evaluator reads them. */

export const UNKNOWN_KEY = "unknown";

/**
 * The key types of an index: one text for a literal, the key types of the raw key the generator
 * writes for a templated path, null for `string` and `number`, and `unknown` for another raw key.
 */
export function keyShapesOf(
  keyTypes: RawKeyTypes,
  index: IrType,
): readonly TemplateShape[] | null | typeof UNKNOWN_KEY {
  const key = indexKey(index);
  if (key !== null) {
    return [{ texts: [key], types: [] }];
  }
  return index.kind === "raw" ? (keyTypes.get(index.text) ?? UNKNOWN_KEY) : null;
}

export function indexKey(index: IrType): string | null {
  if (index.kind === "stringLiteral") {
    return index.value;
  }
  return index.kind === "numberLiteral" ? String(index.value) : null;
}

export function isNumberIndex(index: IrType): boolean {
  const key = indexKey(index);
  return (index.kind === "keyword" && index.keyword === "number") || /^\d+$/.test(key ?? "");
}

function isStringIndex(index: IrType): boolean {
  return index.kind === "keyword" && index.keyword === "string";
}

/**
 * A key of a primitive or an array: a built-in member is opaque, any other key is missing. They
 * have no `[key: string]` signature, so `string` has no match either (TS2537); `number` reads the
 * characters of a string and the items of an array.
 */
export function builtInIndex(index: IrType): Evaluation {
  if (isStringIndex(index)) {
    return MISSING;
  }
  const key = indexKey(index);
  const isBuiltIn = key === null || key in String.prototype || key in Array.prototype;
  return isBuiltIn || key in Number.prototype ? OPAQUE : MISSING;
}
