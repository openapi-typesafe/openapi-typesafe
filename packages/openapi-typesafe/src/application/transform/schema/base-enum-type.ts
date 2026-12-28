import { irReference } from "../../../domain/ir/constructors.js";
import type { IrReferenceType, IrType } from "../../../domain/ir/nodes.js";
import { literalType } from "../literal-type.js";
import { unionOf } from "../type-combinators.js";
import { declarationOf } from "./base-alternatives.js";
import { type Decision, decisionsOf, targetsOf } from "./base-decisions.js";
import type { BaseSchema, ListedAlternative, ValueForm } from "./base-types.js";
import { distinctTypes, typedGroups } from "./base-value-groups.js";
import { MISSING } from "./base-value-targets.js";
import { ownerMembersType } from "./owner-enum.js";
import { notedPlaceValues } from "./place-values.js";
import type { SchemaRequest } from "./schema-rule.js";
import { noteVariantTyped } from "./variant-twins.js";

/**
 * The values of an enum or `const` at a place where an `allOf` intersects it with other schemas
 * (`Cat: allOf: [$ref: Pet, { mode: [a] }]`). A TypeScript enum (`--enum`) intersects only with
 * its own members: `CatMode & PetMode`, `CatMode & ("a" | "b")` and `"a" & PetMode` are all
 * `never`. So a value is typed in the form that the other schemas admit it in: by the members of
 * a base's enum (`PetMode.a`), or as a literal where a base lists it as one.
 */

/** The values of one group as a base lists them. */
function listedType(alternative: ListedAlternative, values: unknown[], request: SchemaRequest) {
  if (alternative.form === "literal") {
    return values.map(literalType);
  }
  if (alternative.owner !== undefined) {
    return [ownerMembersType(alternative.owner, values)];
  }
  const name = request.context.footer.addEnum(declarationOf(alternative.base, request));
  const reference = { ...irReference(name), enumValues: values as (string | number)[] };
  const noted = alternative.base.variant === null ? reference : noteVariantTyped(reference);
  return [withBaseEnumChoice(noted, values, alternative.base, request)];
}

/**
 * The reference, noted as a choice with its values as literals (`BaseEnumChoices`): a callback
 * may print a base in the document without its enum. An inline base is printed at the place.
 */
function withBaseEnumChoice(
  reference: IrReferenceType,
  values: readonly unknown[],
  base: BaseSchema,
  request: SchemaRequest,
): IrReferenceType {
  const choices = request.context.baseEnumChoices;
  if (base.pointer === null || choices === undefined) {
    return reference;
  }
  return choices.record(reference, unionOf(values.map(literalType)));
}

/** Values that no alternative of the base admits: no value of the place can be one of them. */
function reportMissing(
  decision: Decision,
  values: readonly unknown[],
  request: SchemaRequest,
  hasCommonValues: boolean,
): void {
  // Each value once: a nullable enum that lists `null` has it twice (`literalEnumType`).
  const missing = [...new Set(values.filter((_, index) => decision.targets[index] === MISSING))];
  // Only a base typed at its own location decides as `fixed`, so the base has a pointer.
  if (missing.length === 0 || decision.base.pointer === null) {
    return;
  }
  const path = request.location.path ?? "";
  const found = {
    path,
    base: decision.base.pointer,
    values: missing as (string | number | null)[],
    hasCommonValues,
  };
  request.context.enumInheritance?.reportNotInherited(found);
}

/** How a value list types the values that keep their form. */
export type OwnValuesType = (values: readonly unknown[]) => readonly IrType[];

/**
 * The values at a place where an `allOf` intersects them with other schemas: the type of those
 * other than `null` (null where none is left), and whether `null` is kept. The caller adds
 * `null` where it always does, so the printed type keeps its shape (`(A | B) | null`).
 */
export interface BaseValues {
  readonly type: IrType | null;
  readonly isNullKept: boolean;
}

/**
 * The values typed by `ownType` in `form`, or in the forms the bases admit them in (`null` is a
 * value too, and stays a literal). Null where every value keeps its form, or no value can be one
 * of the bases' (the type stays `never`, as the document says).
 */
export function baseValuesType(
  values: readonly unknown[],
  form: ValueForm,
  ownType: OwnValuesType,
  request: SchemaRequest,
): BaseValues | null {
  const hasBases = request.baseSchemas.items.length > 0;
  const decisions = hasBases ? decisionsOf(values, form, request) : null;
  if (decisions === null) {
    return null;
  }
  const nullIndex = values.indexOf(null);
  // `null` stays in the type even where no base admits it, as before: TypeScript intersects it
  // away, and the warning names it (ADR-021).
  const isNullKept = nullIndex !== -1;
  const isNullCommon = isNullKept && !targetsOf(decisions, nullIndex).includes(MISSING);
  const grouped = typedGroups(values, (index) => targetsOf(decisions, index)).flatMap(
    ({ target, values: typed }) =>
      target.kind === "own" ? ownType(typed) : listedType(target, typed, request),
  );
  const types = distinctTypes(grouped);
  if (decisions.fixed !== undefined) {
    reportMissing(decisions.fixed, values, request, types.length > 0 || isNullCommon);
  }
  if (types.length === 0 && !isNullCommon) {
    return null;
  }
  return { type: types.length === 0 ? null : unionOf(notedPlaceValues(types)), isNullKept };
}
