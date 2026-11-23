import type { IrDeclaration, IrReferenceType, IrType } from "../../../domain/ir/nodes.js";
import type { NestedReads } from "./nested-reads.js";
import {
  accessPlace,
  type Found,
  namesInText,
  type PlaceStep,
  type PrintedTypes,
} from "./printed-places.js";

/**
 * What the final types at a place show of a `--enum` enum (`base-enum-choices.ts`): the enum is
 * in them, they hold no enum (literals), they admit any value (`string`), the read cannot tell
 * (`opaque`: raw text that names other types, or the enum next to literals), or nothing is there
 * at all (`missing`).
 */
export type Presence = "present" | "absent" | "neutral" | "opaque" | "missing";

/** A union: present where any part is; else opaque, absent or neutral where any part is. */
export function joinedAny(presences: readonly Presence[]): Presence {
  const order: readonly Presence[] = ["present", "opaque", "absent", "neutral"];
  return order.find((presence) => presences.includes(presence)) ?? "missing";
}

/** An intersection: the enum and literals together, or an opaque part, cannot be told. */
export function joinedAll(presences: readonly Presence[]): Presence {
  const isMixed = presences.includes("present") && presences.includes("absent");
  if (isMixed || presences.includes("opaque")) {
    return "opaque";
  }
  return joinedAny(presences);
}

/**
 * What a raw type shows of an enum: present where its only name is the enum's, absent where it
 * names nothing (literals and keywords), opaque where it names another type.
 */
function rawPresence(text: string, name: string): Presence {
  const names = namesInText(text);
  if (names.length === 0) {
    return "absent";
  }
  return names.every((used) => used === name) ? "present" : "opaque";
}

/**
 * Whether a reference to the enum types its values by the enum's members: any but a choice of
 * another place that settles to literals (`base-enum-choices.ts`).
 */
export type IsChoiceMembers = (reference: IrReferenceType) => boolean;

/** Reads what the final types show of an enum, each place once (`NestedReads`). */
export class EnumPresence {
  private readonly printed: PrintedTypes;
  private readonly reads: NestedReads;
  private readonly isChoiceMembers: IsChoiceMembers;

  constructor(printed: PrintedTypes, reads: NestedReads, isChoiceMembers: IsChoiceMembers) {
    this.printed = printed;
    this.reads = reads;
    this.isChoiceMembers = isChoiceMembers;
  }

  presenceIn(found: Found, name: string): Presence {
    switch (found.kind) {
      case "type":
        return this.presenceOf(found.type, name);
      case "place":
        return this.presenceAt(found.steps, name);
      case "variants":
        return joinedAny(found.items.map((parts) => this.presenceInAll(parts, name)));
      default:
        return "opaque";
    }
  }

  /** What the parts of an intersection show together. */
  presenceInAll(parts: readonly Found[], name: string): Presence {
    return joinedAll(parts.map((part) => this.presenceIn(part, name)));
  }

  /** What the types at a place show: the parts it intersects, together. */
  private presenceAt(steps: readonly PlaceStep[], name: string): Presence {
    const read = () => this.presenceInAll(this.printed.foundAt(steps), name);
    // A place met again while it is read adds nothing to what is read already.
    const fallbacks = { cycle: "neutral", cut: "opaque" } as const;
    return this.reads.once(JSON.stringify(["enum", name, steps]), read, fallbacks);
  }

  private presenceOf(type: IrType, name: string): Presence {
    const presenceOfPart = (part: IrType) => this.presenceOf(part, name);
    switch (type.kind) {
      case "reference":
        return this.referencePresence(type, name);
      case "indexedAccess": {
        const place = accessPlace(type);
        return place === null ? "opaque" : this.presenceAt(place, name);
      }
      case "union":
        return joinedAny(type.types.map(presenceOfPart));
      case "intersection":
        return joinedAll(type.types.map(presenceOfPart));
      case "object":
        return joinedAny(type.members.map((member) => presenceOfPart(member.type)));
      case "readonly":
        return presenceOfPart(type.type);
      case "array":
        return presenceOfPart(type.element);
      case "tuple":
        return joinedAny(type.elements.map((element) => presenceOfPart(element.type)));
      case "raw":
        return rawPresence(type.text, name);
      case "keyword":
        return "neutral";
      default:
        return "absent";
    }
  }

  private referencePresence(type: IrReferenceType, name: string): Presence {
    if (type.name === name) {
      return this.isChoiceMembers(type) ? "present" : "absent";
    }
    if (type.typeArguments.length > 0) {
      // A generic wrapper (`Readonly<T>`) holds what it wraps.
      return joinedAny(type.typeArguments.map((part) => this.presenceOf(part, name)));
    }
    const read = () => this.declarationPresence(this.printed.declaration(type.name), name);
    const fallbacks = { cycle: "neutral", cut: "opaque" } as const;
    return this.reads.once(JSON.stringify(["enum", name, type.name]), read, fallbacks);
  }

  private declarationPresence(declaration: IrDeclaration | undefined, name: string): Presence {
    if (declaration?.kind === "enum") {
      return "absent";
    }
    if (declaration?.kind === "typeAlias") {
      return this.presenceOf(declaration.type, name);
    }
    if (declaration?.kind === "interface") {
      const object: IrType = { kind: "object", members: declaration.members };
      return this.presenceOf(object, name);
    }
    return "opaque";
  }
}
