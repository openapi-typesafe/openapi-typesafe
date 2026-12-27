import type { IrType } from "../../../domain/ir/nodes.js";
import { isSamePrintedType } from "../../../domain/ir/same-type.js";
import { intersectionOf } from "../type-combinators.js";

/**
 * A place's values typed by the enum of a union variant (`baseValuesType`) can print exactly as
 * the union the place is intersected with: `allOf: [{ enum: [x] }], oneOf: [{ enum: [x] }]`
 * types the `allOf` item as `RootOneOf0`, which the union is too. The intersection then prints
 * that type once (`RootOneOf0`, not `RootOneOf0 & RootOneOf0`). Only such members are left out,
 * so every other intersection prints as the document writes it.
 */

/**
 * The key of the note on a reference node typed by a variant's enum. It is not exported, so no
 * public IR type names it, and a symbol key is no JSON: the printer never sees it.
 */
const VARIANT_TYPED = Symbol("variantTyped");

type NotedNode = { [VARIANT_TYPED]?: true };

/** The reference, noted as values typed by the enum of a union variant. */
export function noteVariantTyped<T extends IrType>(type: T): T {
  (type as NotedNode)[VARIANT_TYPED] = true;
  return type;
}

/** Whether a type holds values typed by a variant's enum: itself, or a member of its union. */
function isVariantTyped(type: IrType): boolean {
  if ((type as NotedNode)[VARIANT_TYPED] === true) {
    return true;
  }
  return type.kind === "union" && type.types.some(isVariantTyped);
}

/**
 * The type before a union with the members typed by a variant's enum that print as the union
 * left out, in nested intersections too; null where nothing is left.
 */
function withoutTwins(previous: IrType, union: IrType): IrType | null {
  if (isVariantTyped(previous) && isSamePrintedType(previous, union)) {
    return null;
  }
  if (previous.kind !== "intersection") {
    return previous;
  }
  const kept = previous.types.map((member) => withoutTwins(member, union));
  if (kept.every((member, index) => member === previous.types[index])) {
    return previous;
  }
  const members = kept.filter((member): member is IrType => member !== null);
  return members.length === 0 ? null : intersectionOf(members);
}

/** The type before a union intersected with the union, each printed type once (see above). */
export function intersectedWithUnion(previous: IrType, union: IrType): IrType {
  const kept = withoutTwins(previous, union);
  return kept === null ? union : intersectionOf([kept, union]);
}
