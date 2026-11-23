import type { IrDeclaration, IrReferenceType, IrType } from "../../../domain/ir/nodes.js";
import { unionOf } from "../type-combinators.js";
import { type OthersByNode, othersByNode } from "./choice-places.js";
import { EnumPresence, joinedAll, type Presence } from "./enum-presence.js";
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

type ChoiceNode = IrReferenceType & {
  readonly baseEnumChoice: NonNullable<IrReferenceType["baseEnumChoice"]>;
};

/** How a choice types its values: the base's members, literals, or both. */
type Form = "members" | "literals" | "both";

function isChoice(node: IrNodeRecord | IrType): node is ChoiceNode {
  return node.kind === "reference" && (node as IrReferenceType).baseEnumChoice !== undefined;
}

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
 * What a read of a choice falls back to: in a cycle, the members it would print; at the depth
 * cut, both forms, right whatever the base is.
 */
const FORM_FALLBACKS = { cycle: "members", cut: "both" } as const;

/** The choices of one run's final types, each settled once (see the module comment). */
class ChoiceSettlement {
  private readonly reads = new NestedReads();
  private readonly enums: EnumPresence;
  private readonly others: OthersByNode;
  private readonly isAnyReplaced: boolean;

  /** Where no callback replaced a type, only the choices of a union's variants are read. */
  constructor(declarations: readonly IrDeclaration[], isAnyReplaced: boolean) {
    this.isAnyReplaced = isAnyReplaced;
    const printed = new PrintedTypes(declarations);
    const isMembers = (choice: IrReferenceType) => this.formOf(choice as ChoiceNode) !== "literals";
    this.enums = new EnumPresence(printed, this.reads, isMembers);
    this.others = othersByNode(declarations, printed, isChoice);
  }

  formOf(choice: ChoiceNode): Form {
    if (!this.isAnyReplaced && !choice.baseEnumChoice.isOfVariant) {
      return "members";
    }
    const read = () => {
      const found = this.others.get(choice) ?? [];
      return formFrom(joinedAll(found.map((item) => this.enums.presenceIn(item, choice.name))));
    };
    return this.reads.once(choice, read, FORM_FALLBACKS);
  }
}

function settledNode(node: IrNodeRecord, settlement: ChoiceSettlement): IrNodeRecord | IrType {
  if (!isChoice(node)) {
    return node;
  }
  const form = settlement.formOf(node);
  const { baseEnumChoice, ...reference } = node;
  if (form === "members") {
    return reference;
  }
  return form === "literals"
    ? baseEnumChoice.literals
    : unionOf([reference, baseEnumChoice.literals]);
}

/**
 * What settles the base enum choices in nodes against the run's final declarations (see the
 * module comment); each choice is read once, whichever nodes hold it. Where no callback replaced
 * a type (`isAnyReplaced`), every base is printed as read, and only a variant's choices may
 * meet another variant that holds no enum.
 */
export function baseEnumChoiceSettler(
  declarations: readonly IrDeclaration[],
  isAnyReplaced: boolean,
) {
  const settlement = new ChoiceSettlement(declarations, isAnyReplaced);
  return <T>(nodes: readonly T[]): T[] => [
    ...(mappedIrNodes(nodes, (node) => settledNode(node, settlement)) as T[]),
  ];
}
