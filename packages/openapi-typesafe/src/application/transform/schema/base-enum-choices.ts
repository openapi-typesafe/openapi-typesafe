import type { IrReferenceType, IrType } from "../../../domain/ir/nodes.js";

/**
 * The base enum choices of one pass: a reference to a base's enum chosen for values before the
 * run knows that the base is printed as that enum, with the values as literals. A user callback
 * may print the base without its enum, so the run's end reads what the final types intersect with
 * each choice and keeps the members, takes the literals, or takes both (`baseEnumChoiceSettler`).
 * The notes are kept by the reference node itself, apart from the IR, so no public IR type
 * carries them; a callback that hands back the node it got keeps them.
 */
export class BaseEnumChoices {
  private readonly literalsByChoice = new WeakMap<object, IrType>();

  /** The reference, noted as a choice whose values are `literals`. */
  record(reference: IrReferenceType, literals: IrType): IrReferenceType {
    this.literalsByChoice.set(reference, literals);
    return reference;
  }

  /** The values of a choice as literals; undefined for a node that is no choice. */
  literalsOf(node: object): IrType | undefined {
    return this.literalsByChoice.get(node);
  }
}
