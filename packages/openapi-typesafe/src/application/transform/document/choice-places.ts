import type {
  IrDeclaration,
  IrMember,
  IrPropertyName,
  IrTupleElement,
  IrType,
} from "../../../domain/ir/nodes.js";
import {
  ELEMENT_STEP,
  type Found,
  INDEX_STEP,
  type PlaceStep,
  type PrintedTypes,
} from "./printed-places.js";

/**
 * What the final types intersect with each node that holds a base's enum choice
 * (`base-enum-choices.ts`). The read starts at the node, not at a path: each intersection that
 * holds it, at any depth, has other parts, and those parts are read by the steps that lead from
 * the intersection down to the node (a property, a record value, an array or tuple element).
 * So a node in a record, an array, an operation or a union variant is read exactly where it is.
 */

/** An intersection above the node: its other parts and the steps from it down to the node. */
interface Level {
  readonly parts: readonly IrType[];
  readonly steps: readonly PlaceStep[];
}

/** The parts each node of interest meets, by node; a node met twice gets both. */
export type OthersByNode = ReadonlyMap<object, readonly Found[]>;

function propertyNameText(name: IrPropertyName): string {
  return name.kind === "string" ? name.value : name.text;
}

function deeper(levels: readonly Level[], step: PlaceStep): Level[] {
  return levels.map((level) => ({ ...level, steps: [...level.steps, step] }));
}

function memberStep(member: IrMember): PlaceStep {
  return member.kind === "property"
    ? { kind: "member", name: propertyNameText(member.name) }
    : INDEX_STEP;
}

/** A type below another, with the levels it meets there. */
type Child = readonly [IrType, readonly Level[]];

/** The steps into a tuple element: none for a rest element, whose array steps on its own. */
function tupleSteps(element: IrTupleElement, index: number): PlaceStep[] {
  return element.isRest ? [] : [{ kind: "tupleElement", index }];
}

/** The types right below a type, each with the levels it meets (see the module comment). */
function childrenOf(type: IrType, levels: readonly Level[]): Child[] {
  switch (type.kind) {
    case "intersection":
      return type.types.map((part, index) => {
        const parts = type.types.filter((_, other) => other !== index);
        return [part, [...levels, { parts, steps: [] }]];
      });
    case "union":
      // A union is transparent: each variant meets what the union meets.
      return type.types.map((part) => [part, levels]);
    case "object":
      return type.members.map((member) => [member.type, deeper(levels, memberStep(member))]);
    case "readonly":
      return [[type.type, levels]];
    case "array":
      return [[type.element, deeper(levels, ELEMENT_STEP)]];
    case "tuple":
      return type.elements.map((element, index) => [
        element.type,
        tupleSteps(element, index).reduce(deeper, levels),
      ]);
    case "reference":
      // A generic wrapper (`Readonly<T>`) holds its argument where the wrapper is.
      return type.typeArguments.map((argument) => [argument, levels]);
    default:
      return [];
  }
}

/** Walks the final types once and records what each node of interest meets. */
class ChoicePlaces {
  private readonly printed: PrintedTypes;
  private readonly isOfInterest: (type: IrType) => boolean;
  readonly others = new Map<object, Found[]>();

  constructor(printed: PrintedTypes, isOfInterest: (type: IrType) => boolean) {
    this.printed = printed;
    this.isOfInterest = isOfInterest;
  }

  visit(type: IrType, levels: readonly Level[]): void {
    if (this.isOfInterest(type)) {
      this.record(type, levels);
    }
    for (const [child, childLevels] of childrenOf(type, levels)) {
      this.visit(child, childLevels);
    }
  }

  private record(node: IrType, levels: readonly Level[]): void {
    const found = levels.flatMap((level) =>
      level.parts.flatMap((part) =>
        level.steps.reduce<Found[]>(
          (items, step) => items.flatMap((item) => this.printed.stepped(item, step)),
          [{ kind: "type", type: part }],
        ),
      ),
    );
    this.others.set(node, [...(this.others.get(node) ?? []), ...found]);
  }
}

/** The declarations' types, as the walk starts them: an interface is its object type. */
function declarationType(declaration: IrDeclaration): IrType | null {
  if (declaration.kind === "interface") {
    return { kind: "object", members: declaration.members };
  }
  return declaration.kind === "typeAlias" ? declaration.type : null;
}

/** What the final types intersect with each node of interest (`OthersByNode`). */
export function othersByNode(
  declarations: readonly IrDeclaration[],
  printed: PrintedTypes,
  isOfInterest: (type: IrType) => boolean,
): OthersByNode {
  const places = new ChoicePlaces(printed, isOfInterest);
  for (const declaration of declarations) {
    const type = declarationType(declaration);
    if (type !== null) {
      places.visit(type, []);
    }
  }
  return places.others;
}
