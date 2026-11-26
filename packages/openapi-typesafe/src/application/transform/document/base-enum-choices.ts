import type { IrDeclaration, IrReferenceType, IrType } from "../../../domain/ir/nodes.js";
import type { BaseEnumChoices } from "../schema/base-enum-choices.js";
import { unionOf } from "../type-combinators.js";
import { type OthersByNode, othersByNode } from "./choice-places.js";
import { EnumPresence, type Presence } from "./enum-presence.js";
import { type IrNodeRecord, mappedIrNodes } from "./ir-nodes-mapped.js";
import { NestedReads } from "./nested-reads.js";
import { PrintedTypes } from "./printed-places.js";

/**
 * A place that an `allOf` (or a union next to own keywords) intersects with a base types its
 * values by the base's `--enum` members (`baseValuesType`) as the walk meets it, but a user
 * callback may print the base otherwise later in the walk (`transform`, `postTransform`,
 * `transformProperty`), and the variants of a union may disagree, so the members could leave the
 * place `never`. So once the walk is over, each choice is settled against what the final types
 * intersect with it (`othersByNode`). Where that is still the base's enum (`Readonly<Pet>`,
 * `PetMode | null`), the members stay; where it holds no enum, the values are literals; where the
 * read cannot tell (raw text with names in it, nothing found at all), the place takes both forms,
 * which intersect with either to the values.
 */

/** How a choice types its values: the base's members, literals, or both. */
type Form = "members" | "literals" | "both";

/**
 * The form of a choice: both where the read cannot tell, or finds nothing at all where the base
 * must be (it lost its base in a way the read cannot see).
 */
function formFrom(presence: Presence): Form {
  if (presence === "present") {
    return "members";
  }
  return presence === "opaque" || presence === "missing" ? "both" : "literals";
}

/**
 * The form of a choice known only by its enum's name (`namedLiteralsOf`): such a node may be the
 * enum's own reference, not a choice, so it keeps its members unless the read finds no enum where
 * it meets other types (literals), or cannot tell (both forms).
 */
function namedFormFrom(presence: Presence): Form {
  if (presence === "absent") {
    return "literals";
  }
  return presence === "opaque" ? "both" : "members";
}

/**
 * What a read of a choice falls back to: in a cycle, the members it would print; at the depth
 * cut, both forms, right whatever the base is.
 */
const FORM_FALLBACKS = { cycle: "members", cut: "both" } as const;

/** The choices of one run's final types, each settled once (see the module comment). */
class ChoiceSettlement {
  private readonly reads = new NestedReads();
  private readonly enums: EnumPresence;
  private readonly others: OthersByNode;
  readonly choices: BaseEnumChoices;

  constructor(declarations: readonly IrDeclaration[], choices: BaseEnumChoices) {
    this.choices = choices;
    const printed = new PrintedTypes(declarations);
    // A reference that is no choice meets nothing (`othersByNode` records choices only), so it
    // reads as both forms: its members stay.
    const isMembers = (reference: IrReferenceType) => this.formOf(reference) !== "literals";
    this.enums = new EnumPresence(printed, this.reads, isMembers);
    this.others = othersByNode(declarations, printed, (type) => this.isChoice(type));
  }

  isChoice(node: object): boolean {
    return this.literalsOf(node) !== undefined;
  }

  /** The literals of a choice: its note, or the chosen enum it names (`namedLiteralsOf`). */
  literalsOf(node: object): IrType | undefined {
    return this.choices.literalsOf(node) ?? this.choices.namedLiteralsOf(node);
  }

  formOf(choice: IrReferenceType): Form {
    const isNoted = this.choices.literalsOf(choice) !== undefined;
    const read = () => {
      const presence = this.enums.presenceInAll(this.others.get(choice) ?? [], choice.name);
      return isNoted ? formFrom(presence) : namedFormFrom(presence);
    };
    return this.reads.once(choice, read, FORM_FALLBACKS);
  }
}

function settledNode(node: IrNodeRecord, settlement: ChoiceSettlement): IrNodeRecord | IrType {
  const literals = settlement.literalsOf(node);
  if (literals === undefined) {
    return node;
  }
  const reference = node as unknown as IrReferenceType;
  const form = settlement.formOf(reference);
  const members = settlement.choices.settled(reference);
  if (form === "members") {
    return members;
  }
  return form === "literals" ? literals : unionOf([members, literals]);
}

/**
 * What settles the base enum choices in nodes against the run's final declarations (see the
 * module comment); each choice is read once, whichever nodes hold it.
 */
export function baseEnumChoiceSettler(
  declarations: readonly IrDeclaration[],
  choices: BaseEnumChoices,
) {
  const settlement = new ChoiceSettlement(declarations, choices);
  return <T>(nodes: readonly T[]): T[] => [
    ...(mappedIrNodes(nodes, (node) => settledNode(node, settlement)) as T[]),
  ];
}
