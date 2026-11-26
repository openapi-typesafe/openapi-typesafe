import type { IrReferenceType, IrType } from "../../../domain/ir/nodes.js";
import { literalType } from "../literal-type.js";
import { unionOf } from "../type-combinators.js";

/**
 * The key of a choice's note on its reference node. It is not exported, so no public IR type
 * names it, and a symbol key is no JSON: the printer and the IR comparisons never see it.
 */
const CHOICE_LITERALS = Symbol("baseEnumChoiceLiterals");

/** A reference node as a choice note sees it. */
type NotedNode = { [CHOICE_LITERALS]?: IrType };

function isReference(node: object): node is IrReferenceType {
  return (node as { kind?: unknown }).kind === "reference";
}

/**
 * The base enum choices of one pass: a reference to a base's enum chosen for values before the
 * run knows that the base is printed as that enum, with the values as literals. A user callback
 * may print the base without its enum, so the run's end reads what the final types intersect with
 * each choice and keeps the members, takes the literals, or takes both (`baseEnumChoiceSettler`).
 * The note is an own property of the reference node under a symbol key: a callback that hands
 * back the node, or a copy of it (`{ ...type }`, `Object.assign`), keeps it. A copy that loses it
 * (`structuredClone`, JSON, a TypeScript node of a legacy callback) still names the chosen enum,
 * so the enum's name marks it a choice too (`namedLiteralsOf`).
 */
export class BaseEnumChoices {
  /** The literals of the choices of each enum, by the enum's name. */
  private readonly literalsByName = new Map<string, IrType[]>();

  /** The reference, noted as a choice whose values are `literals`. */
  record(reference: IrReferenceType, literals: IrType): IrReferenceType {
    (reference as NotedNode)[CHOICE_LITERALS] = literals;
    this.literalsByName.set(reference.name, [
      ...(this.literalsByName.get(reference.name) ?? []),
      literals,
    ]);
    return reference;
  }

  /** The values of a noted choice as literals; undefined for a node without the note. */
  literalsOf(node: object): IrType | undefined {
    return (node as NotedNode)[CHOICE_LITERALS];
  }

  /**
   * The values of a reference to a chosen enum that has no note, as literals: the values it
   * names, or, where a copy lost them too (`PetMode` for `PetMode.a`), the values of every choice
   * of that enum. Undefined for a node that names no chosen enum.
   */
  namedLiteralsOf(node: object): IrType | undefined {
    if (!isReference(node) || node.typeArguments.length > 0) {
      return undefined;
    }
    const chosen = this.literalsByName.get(node.name);
    if (chosen === undefined) {
      return undefined;
    }
    const { enumValues } = node;
    return enumValues === undefined ? unionOf(chosen) : unionOf(enumValues.map(literalType));
  }

  /** A settled choice that keeps its members, as a plain reference without the note. */
  settled(reference: IrReferenceType): IrReferenceType {
    const plain: IrReferenceType & NotedNode = { ...reference };
    delete plain[CHOICE_LITERALS];
    return plain;
  }
}
