import { irReference } from "../../../domain/ir/constructors.js";
import type {
  IrDeclaration,
  IrEnumDeclaration,
  IrReferenceType,
  IrType,
} from "../../../domain/ir/nodes.js";
import { enumMemberType } from "../enum-member-type.js";
import { unionOf } from "../type-combinators.js";
import { type IrNodeRecord, mappedIrNodes } from "./ir-nodes-mapped.js";

type EnumValue = string | number;

/** The member name of each value of each enum: the first member of a value names it. */
function memberNames(
  declarations: readonly IrEnumDeclaration[],
): Map<string, Map<EnumValue, string>> {
  const byEnum = new Map<string, Map<EnumValue, string>>();
  for (const declaration of declarations) {
    const byValue = byEnum.get(declaration.name) ?? new Map<EnumValue, string>();
    for (const member of declaration.members) {
      if (!byValue.has(member.value)) {
        byValue.set(member.value, member.name);
      }
    }
    byEnum.set(declaration.name, byValue);
  }
  return byEnum;
}

/**
 * The type of a reference to the enum `name` for `listed` values: the union of their members
 * (`Mode.a | Mode.c`) where the enum has other values too, else the whole enum. A value the enum
 * has no member of leaves the whole enum: no narrower type admits it.
 */
function narrowedType(
  name: string,
  listed: readonly EnumValue[],
  members: ReadonlyMap<EnumValue, string>,
): IrType {
  if (isWholeEnum(listed, members)) {
    return irReference(name);
  }
  const names = [...new Set(listed)].map((value) => members.get(value) as string);
  return unionOf(names.map((member) => enumMemberType(name, member)));
}

/** Whether `listed` values admit the whole enum: every value, or one it has no member of. */
function isWholeEnum(listed: readonly EnumValue[], members: ReadonlyMap<EnumValue, string>) {
  const values = new Set(listed);
  const hasEvery = [...members.keys()].every((value) => values.has(value));
  return hasEvery || [...values].some((value) => !members.has(value));
}

function narrowedNode(node: IrNodeRecord, members: EnumMembers): IrNodeRecord | IrType {
  if (node.kind !== "reference" || !Array.isArray(node.enumValues)) {
    return node;
  }
  const name = node.name as string;
  return narrowedType(name, node.enumValues as EnumValue[], members.get(name) ?? new Map());
}

type EnumRequest = IrReferenceType & { enumValues: EnumValue[] };

/** The member names of each enum by value (`memberNames`). */
type EnumMembers = ReadonlyMap<string, ReadonlyMap<EnumValue, string>>;

function isEnumRequest(type: IrType): type is EnumRequest {
  return type.kind === "reference" && Array.isArray(type.enumValues);
}

/** The enums with a request among the types that admits only some of the enum's values. */
function partialRequestNames(types: readonly IrType[], members: EnumMembers): Set<string> {
  const partial = types.filter(
    (type) =>
      isEnumRequest(type) && !isWholeEnum(type.enumValues, members.get(type.name) ?? new Map()),
  );
  return new Set(partial.map((type) => (type as EnumRequest).name));
}

/**
 * A union with the requests of one enum joined into one request of all their values. A place
 * that an `allOf` types by the members of enums the run joins into one (`baseValuesType`) admits
 * the whole enum where its parts list every value, so it reads `Mode`, not `Mode.a | Mode.b`.
 * Requests that each admit the whole enum stay as they are: joining them changes no type, and
 * the union prints as the document writes it (two variants whose enums `--dedupe-enums` joins).
 */
function joinedRequests(node: IrNodeRecord, members: EnumMembers): IrNodeRecord | IrType {
  if (node.kind !== "union") {
    return node;
  }
  const types = node.types as readonly IrType[];
  const partialNames = partialRequestNames(types, members);
  const isJoined = (type: IrType): type is EnumRequest =>
    isEnumRequest(type) && partialNames.has(type.name);
  const requests = types.filter(isJoined);
  const joined = new Map<string, IrReferenceType>();
  for (const request of requests) {
    const values = joined.get(request.name)?.enumValues ?? [];
    joined.set(request.name, { ...request, enumValues: [...values, ...request.enumValues] });
  }
  if (joined.size === requests.length) {
    return node;
  }
  const kept = types.flatMap((type) => {
    if (!isJoined(type)) {
      return [type];
    }
    const request = joined.get(type.name);
    joined.delete(type.name);
    return request === undefined ? [] : [request];
  });
  return unionOf(kept);
}

/** Narrows the `--enum` references of declarations; see `enumReferenceNarrowing`. */
export type EnumReferenceNarrowing = <T extends IrDeclaration>(declarations: readonly T[]) => T[];

/**
 * Types each `--enum` reference of the declarations it is given by the values its schema lists
 * (`IrReferenceType.enumValues`), once `enums` holds every member of the run's enums. Requests
 * of one owner share one enum (a property and an inline `allOf` item of one schema), which has
 * the values of all of them, so a request of fewer values admits only its own: `Mode.a`, not
 * `Mode`. Which requests have fewer values is known only at the end of the run. The members are
 * read once, so narrowing each declaration of a large document on its own stays linear.
 */
export function enumReferenceNarrowing(
  enums: readonly IrEnumDeclaration[],
): EnumReferenceNarrowing {
  const members = memberNames(enums);
  // Requests are joined in a walk of their own: a walk maps a union's members before the union.
  return <T extends IrDeclaration>(declarations: readonly T[]): T[] => {
    const joined = mappedIrNodes(declarations, (node) => joinedRequests(node, members));
    return [...(mappedIrNodes(joined, (node) => narrowedNode(node, members)) as T[])];
  };
}
