import type { IrType, IrUnionType } from "../../../domain/ir/nodes.js";
import { unionOf } from "../type-combinators.js";

/**
 * The key of the note on a union that types the values of one place. It is not exported, so no
 * public IR type names it, and a symbol key is no JSON: the printer and the IR comparisons never
 * see it.
 */
const PLACE_VALUES = Symbol("placeValues");

type NotedNode = { [PLACE_VALUES]?: true };

/**
 * The union of the types of one place's values, each typed by the enum of another schema that
 * admits it (`UserType | AssistantType`). The document writes no union there, so it is noted: the
 * run's end may join its members where two enums became one (`enumReferenceNarrowing`), which it
 * never does in a union the document writes.
 */
export function placeValuesUnion(types: readonly IrType[]): IrType {
  const union = unionOf(types);
  if (union.kind === "union") {
    (union as NotedNode)[PLACE_VALUES] = true;
  }
  return union;
}

/** Whether a node is a union that types the values of one place. */
export function isPlaceValuesUnion(node: object): node is IrUnionType {
  return (node as NotedNode)[PLACE_VALUES] === true;
}
