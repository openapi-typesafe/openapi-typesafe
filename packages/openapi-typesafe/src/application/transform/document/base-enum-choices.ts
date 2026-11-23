import { irKeyword } from "../../../domain/ir/constructors.js";
import type {
  BaseEnumChoice,
  IrDeclaration,
  IrReferenceType,
  IrType,
} from "../../../domain/ir/nodes.js";
import { parseRefPointer } from "../../../domain/openapi/json-pointer.js";
import { unionOf } from "../type-combinators.js";
import { EnumPresence, joinedAll, type Presence } from "./enum-presence.js";
import { type IrNodeRecord, mappedIrNodes } from "./ir-nodes-mapped.js";
import { NestedReads } from "./nested-reads.js";
import { admittedByAll, NullPresence } from "./null-presence.js";
import { type Found, holdsNode, PrintedTypes } from "./printed-places.js";

/**
 * A place that an `allOf` intersects with a base types its values by the base's `--enum` members
 * (`baseValuesType`) as the walk meets it, but a user callback may print the base otherwise later
 * in the walk (`transform`, `postTransform`, `transformProperty`), and the members would leave the
 * place `never`. So once the walk is over, each choice is settled against the final types: what
 * they intersect at the place, besides the place's own type. Where that is still the base's enum
 * (`Readonly<Pet>`, `PetMode | null`), the members stay; where it holds no enum, the values are
 * literals; where the read cannot tell (raw text with names in it), the place takes both forms,
 * which intersect with either to the values. A `null` the base left out comes back unless the
 * final types still leave it out: intersected with them, it is no value then anyway.
 */

type ChoiceNode = IrReferenceType & { readonly baseEnumChoice: BaseEnumChoice };

/** How a choice types its values: the base's members, literals, or both. */
type Form = "members" | "literals" | "both";

function isChoice(node: IrNodeRecord): node is IrNodeRecord & ChoiceNode {
  return node.kind === "reference" && node.baseEnumChoice !== undefined;
}

function formFrom(presence: Presence): Form {
  if (presence === "present") {
    return "members";
  }
  return presence === "opaque" ? "both" : "literals";
}

/** What a read of a choice falls back to: both forms and `null`, right whatever the base is. */
const FORM_FALLBACKS = { cycle: "members", cut: "both" } as const;
const NULL_FALLBACKS = { cycle: false, cut: true } as const;

/** The choices of one run's final types, each settled once (see the module comment). */
class ChoiceSettlement {
  private readonly printed: PrintedTypes;
  // Reads of forms and of `null` lead only to their own kind, so each has its own cycles.
  private readonly formReads = new NestedReads();
  private readonly nullReads = new NestedReads();
  private readonly enums: EnumPresence;
  private readonly nulls: NullPresence;

  constructor(printed: PrintedTypes) {
    this.printed = printed;
    const isMembers = (choice: IrReferenceType) => this.formOf(choice as ChoiceNode) !== "literals";
    this.enums = new EnumPresence(printed, this.formReads, isMembers);
    const isNullAdded = (choice: IrReferenceType) => this.isNullAdded(choice as ChoiceNode);
    this.nulls = new NullPresence(printed, this.nullReads, isNullAdded);
  }

  formOf(choice: ChoiceNode): Form {
    const read = () => {
      const found = this.othersAt(choice);
      return formFrom(joinedAll(found.map((item) => this.enums.presenceIn(item, choice.name))));
    };
    // A choice met again while it is read is a cycle: its members are what it would print.
    return this.formReads.once(choice, read, FORM_FALLBACKS);
  }

  isNullAdded(choice: ChoiceNode): boolean {
    if (!choice.baseEnumChoice.isNullDropped) {
      return false;
    }
    const read = () =>
      admittedByAll(this.othersAt(choice).map((item) => this.nulls.admissionIn(item))) !== "no";
    return this.nullReads.once(choice, read, NULL_FALLBACKS);
  }

  /** What the final types intersect at the choice's place, besides the type that holds it. */
  private othersAt(choice: ChoiceNode): Found[] {
    const place = parseRefPointer(choice.baseEnumChoice.place);
    return this.printed
      .foundAt(place, choice)
      .filter((found) => found.kind !== "type" || !holdsNode(found.type, choice));
  }
}

function settledNode(node: IrNodeRecord, settlement: ChoiceSettlement): IrNodeRecord | IrType {
  if (!isChoice(node)) {
    return node;
  }
  const form = settlement.formOf(node);
  const nulls = settlement.isNullAdded(node) ? [irKeyword("null")] : [];
  const { baseEnumChoice, ...reference } = node;
  if (form === "members" && nulls.length === 0) {
    return reference;
  }
  const members = form === "literals" ? [] : [reference as IrReferenceType];
  const literals = form === "members" ? [] : [baseEnumChoice.literals];
  return unionOf([...members, ...literals, ...nulls]);
}

/**
 * What settles the base enum choices in nodes against the run's final declarations (see the
 * module comment); each choice is read once, whichever nodes hold it.
 */
export function baseEnumChoiceSettler(declarations: readonly IrDeclaration[]) {
  const settlement = new ChoiceSettlement(new PrintedTypes(declarations));
  return <T>(nodes: readonly T[]): T[] => [
    ...(mappedIrNodes(nodes, (node) => settledNode(node, settlement)) as T[]),
  ];
}
