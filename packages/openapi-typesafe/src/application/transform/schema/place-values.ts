import type { IrType } from "../../../domain/ir/nodes.js";

/**
 * The key of the note on a reference that types values of a place. It is not exported, so no
 * public IR type names it, and a symbol key is no JSON: the printer and the IR comparisons never
 * see it.
 */
const PLACE_VALUES = Symbol("placeValues");

type NotedNode = { [PLACE_VALUES]?: true };

/**
 * The types of the values of one place that other schemas intersect (`baseValuesType`), each
 * request of an enum among them noted. The generator chose the enum such a request names, not the
 * document, so the run's end may join it with the other requests of that enum in its union
 * (`enumReferenceNarrowing`), whether the generator or the document wrote the union. A request
 * of a schema's own enum at its own place has no note.
 */
export function notedPlaceValues(types: readonly IrType[]): readonly IrType[] {
  for (const type of types) {
    if (type.kind === "reference" && type.enumValues !== undefined) {
      (type as NotedNode)[PLACE_VALUES] = true;
    }
  }
  return types;
}

/** Whether a node is an enum request that types values of a place that other schemas intersect. */
export function isPlaceValue(node: object): boolean {
  return (node as NotedNode)[PLACE_VALUES] === true;
}
