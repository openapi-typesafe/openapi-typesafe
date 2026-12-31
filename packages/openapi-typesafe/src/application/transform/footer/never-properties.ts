import type { IrPropertySignature, IrType } from "../../../domain/ir/nodes.js";
import { type Evaluated, type Evaluation, isNullish } from "./evaluation.js";
import type { TypeExpansion } from "./type-expansion.js";

/**
 * Properties that make an intersection `never` (`isNeverReducedProperty` in TypeScript): the
 * objects share a property, one of them requires it, one types it with unit values only, and no
 * such value fits them all. `{ kind: "x" } & { kind: "y" }` is one; `{ delete?: never }` next to
 * `{ delete: { … } }` is another, as in two path items whose templates match one URL.
 */

const UNDEFINED: IrType = { kind: "keyword", keyword: "undefined" };

const BOOLEANS: readonly IrType[] = [
  { kind: "booleanLiteral", value: true },
  { kind: "booleanLiteral", value: false },
];

const LITERAL_KINDS: ReadonlySet<string> = new Set([
  "stringLiteral",
  "numberLiteral",
  "booleanLiteral",
]);

function isNever(type: IrType): boolean {
  return type.kind === "keyword" && type.keyword === "never";
}

/** Whether the type is one value: a literal, `null` or `undefined`. */
function isUnit(type: IrType): boolean {
  return LITERAL_KINDS.has(type.kind) || isNullish(type);
}

/** The value of a literal type; undefined for any other type. */
function literalValue(type: IrType): string | number | boolean | undefined {
  return "value" in type ? type.value : undefined;
}

/** A member as TypeScript holds it in a union: `boolean` is `true | false`, `never` is none. */
function unionMembers(member: Evaluation): readonly Evaluation[] {
  if (member.kind !== "type" || member.type.kind !== "keyword") {
    return [member];
  }
  if (member.type.keyword === "boolean") {
    return BOOLEANS.map((type) => ({ ...member, type }));
  }
  return isNever(member.type) ? [] : [member];
}

/**
 * The members of a property's type; an optional property outside
 * `FlattenedDeepRequired` may be `undefined` too, so `?: never` is `undefined`.
 */
function membersOf(
  types: TypeExpansion,
  value: Evaluated,
  property: IrPropertySignature,
): Evaluation[] {
  const members = types.membersOf({ ...value, type: property.type }).flatMap(unionMembers);
  return property.isOptional ? [...members, { ...value, type: UNDEFINED }] : members;
}

/** Whether two unit types are one value. */
function isSameUnit(one: IrType, other: IrType): boolean {
  if (one.kind === "keyword" || other.kind === "keyword") {
    return one.kind === "keyword" && other.kind === "keyword" && one.keyword === other.keyword;
  }
  return literalValue(one) === literalValue(other);
}

/**
 * Whether the intersection of a member and a unit may have a value. TypeScript keeps a literal
 * next to an object type (`"a" & { x: 1 }`), but not `null` or `undefined`; a member the
 * evaluator does not read may hold any value.
 */
function mayHold(member: Evaluation, unit: IrType): boolean {
  if (member.kind !== "type") {
    return true;
  }
  const { type } = member;
  if (isUnit(type)) {
    return isSameUnit(type, unit);
  }
  if (type.kind === "keyword") {
    return type.keyword === "unknown" || type.keyword === typeof literalValue(unit);
  }
  return !isNullish(unit);
}

/** Whether the properties of one name in the objects of an intersection make it `never`. */
export function isNeverProperty(
  types: TypeExpansion,
  value: Evaluated,
  found: readonly IrPropertySignature[],
): boolean {
  if (found.length < 2 || found.every((property) => property.isOptional)) {
    return false;
  }
  const members = found.map((property) => membersOf(types, value, property));
  const units = members.find((list) =>
    list.every((member) => member.kind === "type" && isUnit(member.type)),
  );
  // A property that is `never` itself does not reduce its object, so neither the intersection.
  if (units === undefined || members.some((list) => list.length === 0)) {
    return false;
  }
  return !(units as Evaluated[]).some((unit) =>
    members.every((list) => list.some((member) => mayHold(member, unit.type))),
  );
}
