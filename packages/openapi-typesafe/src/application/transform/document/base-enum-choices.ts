import type { BaseEnumChoice, IrReferenceType, IrType } from "../../../domain/ir/nodes.js";
import type { ReplacedTypes } from "../schema/schema-context.js";
import { type IrNodeRecord, mappedIrNodes } from "./ir-nodes-mapped.js";

/**
 * A place that an `allOf` intersects with a base types its values by the base's `--enum` members
 * (`baseValuesType`) as the walk meets it, but a user callback may replace the base's type later
 * in the walk (`transform`, `postTransform`, `transformProperty`). The base is then not printed as
 * that enum, and its members would leave the place `never`. So the choice is settled once the
 * walk is over: the members stay where the base keeps its enum, the values become literals where
 * a callback replaced it.
 */

function isChoice(node: IrNodeRecord): node is IrNodeRecord & IrReferenceType {
  return node.kind === "reference" && node.baseEnumChoice !== undefined;
}

function settledNode(node: IrNodeRecord, replaced: ReplacedTypes): IrNodeRecord | IrType {
  if (!isChoice(node)) {
    return node;
  }
  const { baseEnumChoice, ...reference } = node;
  const choice = baseEnumChoice as BaseEnumChoice;
  const isReplaced = choice.locations.some((location) => replaced.isReplaced(location));
  return isReplaced ? choice.literals : reference;
}

/** The nodes with each base enum choice settled (see the module comment). */
export function withBaseEnumChoicesSettled<T>(nodes: readonly T[], replaced: ReplacedTypes): T[] {
  return [...(mappedIrNodes(nodes, (node) => settledNode(node, replaced)) as T[])];
}
