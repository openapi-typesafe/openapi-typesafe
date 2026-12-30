import { irArray, irReadonly, irReference } from "../../../domain/ir/constructors.js";
import type { IrConstArrayDeclaration, IrDeclaration, IrType } from "../../../domain/ir/nodes.js";
import { HELPER_TYPES } from "../helper-types.js";
import { literalType } from "../literal-type.js";
import { unionOf } from "../type-combinators.js";
import { type Evaluated, type Evaluation, NEVER } from "./evaluation.js";
import { ownPathDeclarations, type TemplatedPathKeys } from "./own-path.js";
import type { RawKeyTypes } from "./signature-index.js";
import { TypeEvaluator } from "./type-evaluation.js";
import { admission, arrayFit } from "./value-admission.js";

/**
 * `--enum-values` arrays are typed by the location of their schema in the generated types
 * (`FlattenedDeepRequired<components>["schemas"]["A"]["status"]`). Where that type surely does not
 * hold the values (ADR-027), the array is typed by its own values instead, so it compiles:
 * - the location indexes a key the generated type does not have (`definitions`, `allOf`, a
 *   property of `unknown`), or
 * - the type there does not admit a listed value (an `allOf` of different enums, a discriminator
 *   value the property enum does not list, an array next to other `anyOf` members).
 * - the evaluator cannot read the type there (opaque): it cannot show that the type holds them.
 * Everything else stays as it was.
 */

/** Why an array got its own values as its type. */
export type EnumValuesRetype =
  /** The location's type admits only other values, or none: the document contradicts itself. */
  | { readonly kind: "excluded"; readonly name: string; readonly excluded: readonly unknown[] }
  /** The location could not be typed; nothing to report, the array is right now. */
  | { readonly kind: "untyped"; readonly name: string }
  /** The location's type surely admits other values too; the array is right now. */
  | { readonly kind: "widened"; readonly name: string };

/** `ReadonlyArray<T>`: an array type `T` is the array itself, so its elements are checked. */
function elementOf(evaluator: TypeEvaluator, value: Evaluated): Evaluation {
  const members = evaluator.membersOf(value);
  const elements = members.map((member) =>
    member.kind === "type" && member.type.kind === "array" ? member.type.element : null,
  );
  if (members.length === 0 || elements.some((element) => element === null)) {
    return value;
  }
  return evaluator.expand({ ...value, type: unionOf(elements as IrType[]) });
}

const LITERAL_KINDS: ReadonlySet<string> = new Set([
  "stringLiteral",
  "numberLiteral",
  "booleanLiteral",
]);

/** Whether a type is made of literals only (or `never`): a finite set of values. */
function isFiniteType(evaluator: TypeEvaluator, value: Evaluated): boolean {
  const { type } = value;
  if (type.kind === "union" || type.kind === "intersection") {
    return type.types.every((part) => {
      const expanded = evaluator.expand({ ...value, type: part });
      return expanded.kind === "type" && isFiniteType(evaluator, expanded);
    });
  }
  return LITERAL_KINDS.has(type.kind) || (type.kind === "keyword" && type.keyword === "never");
}

/**
 * Whether a type surely admits a value outside `values`: a literal not listed, `true`, `false`,
 * `boolean`, `unknown`, an object, an array or a tuple, also as one member of a union. A wide
 * type such as `string` or `string & {}` is not sure: the enum's own type may be open
 * (`withOtherStrings`), so it counts as not wider. A union reads as TypeScript reduces it:
 * `"a" | string` is `string`.
 */
function admitsOtherValues(
  evaluator: TypeEvaluator,
  value: Evaluated,
  values: readonly (string | number)[],
): boolean {
  const members = evaluator
    .membersOf(value)
    .filter((member): member is Evaluated => member.kind === "type");
  const keywords = new Set(
    members.flatMap(({ type }) => (type.kind === "keyword" ? [type.keyword] : [])),
  );
  return members.some(
    (member) =>
      !isAbsorbed(member.type, keywords) && memberAdmitsOtherValues(evaluator, member, values),
  );
}

/** Whether a union member is a literal that a keyword member holds (`"a"` next to `string`). */
function isAbsorbed(type: IrType, keywords: ReadonlySet<string>): boolean {
  return (
    (type.kind === "stringLiteral" && keywords.has("string")) ||
    (type.kind === "numberLiteral" && keywords.has("number"))
  );
}

function memberAdmitsOtherValues(
  evaluator: TypeEvaluator,
  member: Evaluated,
  values: readonly (string | number)[],
): boolean {
  const { type } = member;
  switch (type.kind) {
    case "stringLiteral":
    case "numberLiteral":
      return !values.includes(type.value);
    case "booleanLiteral":
      return true;
    case "keyword":
      return type.keyword === "unknown" || type.keyword === "boolean";
    case "object":
    case "array":
    case "tuple":
      // An object, an array or a tuple admits values of its own kind, and the listed values are
      // strings and numbers. The evaluator reads `readonly T` as `T` (`expand`).
      return true;
    case "intersection":
      // TypeScript reduces `("a" | "b") & "a"` to `"a"`: the intersection holds the literals of
      // a part that every part admits.
      return literalsOf(evaluator, member).some(
        (literal) => !values.includes(literal) && admission(evaluator, member, literal) === "yes",
      );
    default:
      return false;
  }
}

/** The string and number literals that a type or its parts list. */
function literalsOf(evaluator: TypeEvaluator, value: Evaluated): (string | number)[] {
  const { type } = value;
  if (type.kind === "stringLiteral" || type.kind === "numberLiteral") {
    return [type.value];
  }
  if (type.kind !== "union" && type.kind !== "intersection") {
    return [];
  }
  return type.types.flatMap((part) => {
    const expanded = evaluator.expand({ ...value, type: part });
    return expanded.kind === "type" ? literalsOf(evaluator, expanded) : [];
  });
}

function locationType(declaration: IrConstArrayDeclaration): IrType | null {
  const { type } = declaration;
  const isTyped = type.kind === "reference" && type.name === HELPER_TYPES.readonlyArray.name;
  return isTyped ? (type.typeArguments[0] ?? null) : null;
}

function retypeOf(
  evaluator: TypeEvaluator,
  declaration: IrConstArrayDeclaration,
): EnumValuesRetype | null {
  const location = locationType(declaration);
  if (location === null) {
    return null;
  }
  const untyped: EnumValuesRetype = { kind: "untyped", name: declaration.name };
  // Opaque is a type the evaluator does not read, so it cannot show that the location holds the
  // values; typed by them, the array surely compiles.
  const evaluated = evaluator.evaluate(location);
  if (evaluated.kind !== "type") {
    return untyped;
  }
  const fit = arrayFit(evaluator, evaluated, declaration.values);
  if (fit !== null) {
    return fit ? null : untyped;
  }
  const element = elementOf(evaluator, evaluated);
  if (element.kind !== "type") {
    return untyped;
  }
  if (declaration.values.length === 0 && isNever(element.type)) {
    // The `ReadonlyArray` helper of `never` is `never` (`never` extends an array): not even `[]`.
    return untyped;
  }
  return elementRetype(evaluator, element, declaration);
}

/** The retype of an array whose element type the evaluator read, or null to keep it. */
function elementRetype(
  evaluator: TypeEvaluator,
  element: Evaluated,
  declaration: IrConstArrayDeclaration,
): EnumValuesRetype | null {
  const { name, values } = declaration;
  const results = values.map((value) => admission(evaluator, element, value));
  if (!results.includes("no")) {
    if (admitsOtherValues(evaluator, element, values)) {
      return { kind: "widened", name };
    }
    return results.includes("opaque") ? { kind: "untyped", name } : null;
  }
  if (!isFiniteType(evaluator, element)) {
    return { kind: "untyped", name };
  }
  const excluded = values.filter((_, index) => results[index] === "no");
  return { kind: "excluded", name, excluded };
}

function isNever(type: IrType): boolean {
  return type.kind === "keyword" && type.keyword === "never";
}

/** The values' own type; with no values `readonly never[]` (`ReadonlyArray<never>` is never). */
function ownValuesType(declaration: IrConstArrayDeclaration): IrType {
  if (declaration.values.length === 0) {
    return irReadonly(irArray(NEVER));
  }
  const values = unionOf(declaration.values.map((value) => literalType(value)));
  return irReference(HELPER_TYPES.readonlyArray.name, [values]);
}

/** The templated paths of `--path-params-as-types`, as the check reads them. */
export interface TemplatedPathTypes {
  /** The key types of the raw keys written for them. */
  readonly keyTypes: RawKeyTypes;
  /** The keys each one is written with. */
  readonly pathKeys: TemplatedPathKeys;
}

const NO_TEMPLATED_PATHS: TemplatedPathTypes = { keyTypes: new Map(), pathKeys: new Map() };

/**
 * A URL may match the templates of several paths, and its type is then the intersection of their
 * path items. Values that only another path's item excludes are no contradiction of the document:
 * the location cannot be typed (`untyped`). The path's own item tells.
 */
function withoutOtherPaths(
  retype: EnumValuesRetype | null,
  declaration: IrConstArrayDeclaration,
  types: readonly IrDeclaration[],
  { keyTypes, pathKeys }: TemplatedPathTypes,
): EnumValuesRetype | null {
  const location = locationType(declaration);
  if (retype?.kind !== "excluded" || location === null) {
    return retype;
  }
  const own = ownPathDeclarations(types, location, pathKeys);
  if (own === null) {
    return retype;
  }
  const ownRetype = retypeOf(new TypeEvaluator(own, keyTypes), declaration);
  return ownRetype?.kind === "excluded" ? ownRetype : { kind: "untyped", name: declaration.name };
}

/**
 * The footer with each `--enum-values` array whose location type does not hold its values typed
 * by its own values, and why each one changed. `declarations` are the document's types.
 */
export function checkedEnumValues<T>(
  footer: readonly (T | IrDeclaration)[],
  declarations: readonly IrDeclaration[],
  isDeclaration: (entry: T | IrDeclaration) => entry is IrDeclaration,
  templated: TemplatedPathTypes = NO_TEMPLATED_PATHS,
): { footer: (T | IrDeclaration)[]; retyped: EnumValuesRetype[] } {
  const types = [...declarations, ...footer.filter(isDeclaration)];
  const evaluator = new TypeEvaluator(types, templated.keyTypes);
  const retyped: EnumValuesRetype[] = [];
  const checked = footer.map((entry) => {
    if (!isDeclaration(entry) || entry.kind !== "constArray") {
      return entry;
    }
    const retype = withoutOtherPaths(retypeOf(evaluator, entry), entry, types, templated);
    if (retype === null) {
      return entry;
    }
    retyped.push(retype);
    return { ...entry, type: ownValuesType(entry) };
  });
  return { footer: checked, retyped };
}
