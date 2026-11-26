import type { IrReferenceType, IrType } from "../../../domain/ir/nodes.js";

/**
 * The key of a choice's note on its reference node. It is not exported, so no public IR type
 * names it, and a symbol key is no JSON: the printer and the IR comparisons never see it.
 */
const CHOICE_LITERALS = Symbol("baseEnumChoiceLiterals");

/** A reference node as a choice note sees it. */
type NotedNode = { [CHOICE_LITERALS]?: IrType };

/**
 * The base enum choices of one pass: a reference to a base's enum chosen for values before the
 * run knows that the base is printed as that enum, with the values as literals. A user callback
 * may print the base without its enum, so the run's end reads what the final types intersect with
 * each choice and keeps the members, takes the literals, or takes both (`baseEnumChoiceSettler`).
 * The note is an own property of the reference node under a symbol key: a callback that hands
 * back the node, or a copy of it (`{ ...type }`, `Object.assign`), keeps it.
 */
export class BaseEnumChoices {
  /** The reference, noted as a choice whose values are `literals`. */
  record(reference: IrReferenceType, literals: IrType): IrReferenceType {
    (reference as NotedNode)[CHOICE_LITERALS] = literals;
    return reference;
  }

  /** The values of a choice as literals; undefined for a node that is no choice. */
  literalsOf(node: object): IrType | undefined {
    return (node as NotedNode)[CHOICE_LITERALS];
  }

  /** A settled choice that keeps its members, as a plain reference without the note. */
  settled(reference: IrReferenceType): IrReferenceType {
    const plain: IrReferenceType & NotedNode = { ...reference };
    delete plain[CHOICE_LITERALS];
    return plain;
  }
}
