import { irReference } from "../../../domain/ir/constructors.js";
import type { IrReferenceType, IrType } from "../../../domain/ir/nodes.js";
import { literalType } from "../literal-type.js";
import { unionOf } from "../type-combinators.js";
import {
  alternativesOf,
  declarationOf,
  type ListedAlternative,
  type ValueForm,
} from "./base-alternatives.js";
import { isBaseParts, partsOf, variantGroupsOf } from "./base-parts.js";
import type { BaseParts, BaseSchema } from "./base-types.js";
import { MISSING, OWN, targetAt, type ValueTarget } from "./base-value-targets.js";
import { ownerMembersType } from "./owner-enum.js";
import type { SchemaRequest } from "./schema-rule.js";

/**
 * The values of an enum or `const` at a place where an `allOf` intersects it with other schemas
 * (`Cat: allOf: [$ref: Pet, { mode: [a] }]`). A TypeScript enum (`--enum`) intersects only with
 * its own members: `CatMode & PetMode`, `CatMode & ("a" | "b")` and `"a" & PetMode` are all
 * `never`. So a value is typed in the form that the other schemas admit it in: by the members of
 * a base's enum (`PetMode.a`), or as a literal where a base lists it as one.
 */

/** The targets of the values at one base; null where every value keeps its form there. */
interface Decision {
  readonly base: BaseSchema;
  readonly targets: readonly ValueTarget[];
}

/**
 * How the values are typed: by one base, or by each variant of the unions next to the place
 * (`isOfVariants`), where a value takes the form of every variant that admits it.
 */
interface Decisions {
  readonly items: readonly Decision[];
  readonly isOfVariants: boolean;
}

function decisionAt(
  base: BaseSchema,
  values: readonly unknown[],
  form: ValueForm,
  request: SchemaRequest,
) {
  const alternatives = alternativesOf(base, request);
  if (alternatives === null) {
    return null;
  }
  const targets = values.map((value) => targetAt(base, value, alternatives, form));
  return targets.every((target) => target === OWN) ? null : { base, targets };
}

/**
 * Whether the values can take the form an inline schema next to them lists them in: a literal
 * always (that schema's enum stays as it is), an enum member only of a later part of the `allOf`,
 * so of two enums each typed by the other's members, one keeps its own.
 */
function isInlineTarget(base: BaseSchema, form: ValueForm): boolean {
  return base.pointer === null && (form === "literal" || base.inline?.isLater === true);
}

/** The values and form a decision is read for, as a key of `BaseReadings.decisions`. */
interface DecisionQuery {
  readonly values: readonly unknown[];
  readonly form: ValueForm;
  readonly key: string;
}

/**
 * The first base typed at its own location in the list that types a value in another form, read
 * once per list and query: the lists of a deep `allOf` chain are shared by every place below it.
 */
function fixedDecisionOf(
  parts: BaseParts,
  query: DecisionQuery,
  request: SchemaRequest,
): Decision | null {
  const memo = request.context.baseReadings?.decisions;
  const known = memo?.get(parts)?.get(query.key);
  if (known !== undefined) {
    // The base is known; its targets are read again, which is cheap.
    return known === null ? null : decisionAt(known, query.values, query.form, request);
  }
  let decision: Decision | null = null;
  for (const part of parts.items) {
    decision = isBaseParts(part)
      ? fixedDecisionOf(part, query, request)
      : part.pointer === null || part.variant !== null
        ? null
        : decisionAt(part, query.values, query.form, request);
    if (decision !== null) {
      break;
    }
  }
  const byQuery = memo?.get(parts) ?? new Map<string, BaseSchema | null>();
  byQuery.set(query.key, decision?.base ?? null);
  memo?.set(parts, byQuery);
  return decision;
}

/** The first base of a list that types a value in another form, as `fixedDecisionOf` reads. */
function firstDecision(
  bases: readonly BaseSchema[],
  values: readonly unknown[],
  form: ValueForm,
  request: SchemaRequest,
): Decision | null {
  for (const base of bases) {
    const decision = decisionAt(base, values, form, request);
    if (decision !== null) {
      return decision;
    }
  }
  return null;
}

/**
 * The decision of each variant of the unions next to the place, in each variant's own order; a
 * variant that types no value in another form keeps every value's form. Null where none does.
 */
function variantDecisions(values: readonly unknown[], form: ValueForm, request: SchemaRequest) {
  const groups = variantGroupsOf(request.baseSchemas, request.context);
  const decided = groups.map((group) => firstDecision(group, values, form, request));
  if (decided.every((decision) => decision === null)) {
    return null;
  }
  const items = decided.map(
    (decision, index): Decision =>
      decision ?? { base: groups[index]?.[0] as BaseSchema, targets: values.map(() => OWN) },
  );
  return { items, isOfVariants: true };
}

/**
 * How the values are typed (`Decisions`). Bases typed at their own location come first: the place
 * cannot change their type. Then the variants of the unions next to it, then the inline schemas
 * next to the place's own.
 */
function decisionsOf(
  values: readonly unknown[],
  form: ValueForm,
  request: SchemaRequest,
): Decisions | null {
  const query = { values, form, key: JSON.stringify([form, values]) };
  const fixed = fixedDecisionOf(request.baseSchemas, query, request);
  if (fixed !== null) {
    return { items: [fixed], isOfVariants: false };
  }
  const variants = variantDecisions(values, form, request);
  if (variants !== null) {
    return variants;
  }
  const inline = partsOf(request.baseSchemas, true).filter((base) => isInlineTarget(base, form));
  const decision = firstDecision(inline, values, form, request);
  return decision === null ? null : { items: [decision], isOfVariants: false };
}

/**
 * The targets of one value: its target at the deciding base, or its targets at the variants that
 * admit it. A value no variant admits keeps its form: the document leaves the place no value.
 */
function targetsOf(decisions: Decisions, index: number): readonly ValueTarget[] {
  const targets = decisions.items.map((decision) => decision.targets[index] ?? OWN);
  if (!decisions.isOfVariants) {
    return targets;
  }
  const admitted = targets.filter((target) => target !== MISSING);
  return admitted.length === 0 ? [OWN] : admitted;
}

/** How the values of one group are typed: in their own form, or as a base lists them. */
type GroupKey = ListedAlternative | { readonly kind: "own" };

/**
 * The values the decisions type, grouped by how they are typed, in the order of their first value:
 * a union lists the values as the document does. Missing values and `null` are in no group, and a
 * value is in a group once.
 */
function typedGroups(values: readonly unknown[], decisions: Decisions) {
  const groups = new Map<GroupKey, unknown[]>();
  values.forEach((value, index) => {
    const keys = new Set<GroupKey>();
    for (const target of value === null ? [] : targetsOf(decisions, index)) {
      if (target.kind !== "missing") {
        keys.add(target.kind === "listed" ? target.alternative : target);
      }
    }
    for (const key of keys) {
      groups.set(key, [...(groups.get(key) ?? []), value]);
    }
  });
  return groups;
}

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
  return [withBaseEnumChoice(reference, values, alternative.base)];
}

/**
 * The reference with its values as literals (`IrReferenceType.baseEnumChoice`): a callback may
 * print a base in the document without its enum. An inline base is printed at the place itself.
 */
function withBaseEnumChoice(
  reference: IrReferenceType,
  values: readonly unknown[],
  base: BaseSchema,
): IrReferenceType {
  if (base.pointer === null) {
    return reference;
  }
  return { ...reference, baseEnumChoice: { literals: unionOf(values.map(literalType)) } };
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
  // An inline schema leaves no value missing (`targetAtSibling`): only a base has a pointer.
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
  const types = [...typedGroups(values, decisions)].flatMap(([key, grouped]) =>
    key.kind === "own" ? ownType(grouped) : listedType(key, grouped, request),
  );
  const [decision] = decisions.items;
  if (!decisions.isOfVariants && decision !== undefined) {
    reportMissing(decision, values, request, types.length > 0 || isNullCommon);
  }
  if (types.length === 0 && !isNullCommon) {
    return null;
  }
  return { type: types.length === 0 ? null : unionOf(types), isNullKept };
}
