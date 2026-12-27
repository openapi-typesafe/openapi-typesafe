import { type Decision, decisionAt } from "./base-decision-at.js";
import { firstInlineDecision, isInlineTarget, printedDecision } from "./base-inline-decisions.js";
import { isBaseParts } from "./base-parts.js";
import type { BaseParts, BaseSchema, InlineRank, ValueForm } from "./base-types.js";
import { MISSING, OWN, type ValueTarget } from "./base-value-targets.js";
import { variantGroupsOf } from "./base-variant-groups.js";
import type { SchemaRequest } from "./schema-rule.js";

export type { Decision } from "./base-decision-at.js";

/**
 * Which base decides the form of each value at a place (`baseValuesType`): the first base typed
 * at a location of its own that types a value in another form, as that base is printed; else
 * each variant of the unions the place intersects; else an inline schema next to the place's own.
 */

/**
 * How the values are typed: by one base, or by each variant of some unions (`isOfVariants`),
 * where a value takes the form of every variant that admits it. `fallbacks` are the targets of a
 * value no variant admits (its own form where none is given). `fixed` is the base typed at its
 * own location that decides, if one does: it reports the values it does not admit.
 */
export interface Decisions {
  readonly items: readonly Decision[];
  readonly isOfVariants: boolean;
  readonly fallbacks?: readonly ValueTarget[];
  readonly fixed?: Decision;
}

/** The values and form a decision is read for, as a key of `BaseReadings.decisions`. */
interface DecisionQuery {
  readonly values: readonly unknown[];
  readonly form: ValueForm;
  readonly key: string;
}

/** Whether a base is typed at its own location and is no union variant: it may be `fixed`. */
function isFixedBase(base: BaseSchema): boolean {
  return base.pointer !== null && base.variant === null;
}

/**
 * Whether a list holds a base that may be `fixed`, read once per list whatever the values: each
 * part of a wide inline `allOf` has a list of the other parts, none of them typed at a location
 * of its own, and a reading per list and values would hold the square of the parts.
 */
function holdsFixedBase(parts: BaseParts, request: SchemaRequest): boolean {
  const memo = request.context.baseReadings?.fixedBases;
  const known = memo?.get(parts);
  if (known !== undefined) {
    return known;
  }
  const holds = parts.items.some((part) =>
    isBaseParts(part) ? holdsFixedBase(part, request) : isFixedBase(part),
  );
  memo?.set(parts, holds);
  return holds;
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
  if (!holdsFixedBase(parts, request)) {
    return null;
  }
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
      : isFixedBase(part)
        ? decisionAt(part, query.values, query.form, request)
        : null;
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
 * Whether a variant's schema can decide the values' form. One typed inline lists them as members
 * of its enum only where it is a later part than the values' own, as an inline part does
 * (`isInlineTarget`); a literal takes any variant's form. The place's own unions come after its
 * `allOf` (`placeVariantBases`).
 */
function isVariantTarget(base: BaseSchema, form: ValueForm, rank: InlineRank): boolean {
  return base.pointer !== null || isInlineTarget(base, form, rank);
}

/** The decision of each variant group, in each variant's own order; none keeps every form. */
function groupDecisions(
  groups: readonly (readonly BaseSchema[])[],
  values: readonly unknown[],
  form: ValueForm,
  request: SchemaRequest,
): Decision[] {
  return groups.map((group) => {
    const targets = group.filter((base) => isVariantTarget(base, form, request.inlineRank));
    const decision = firstDecision(targets, values, form, request);
    return decision === null
      ? { base: group[0] as BaseSchema, targets: values.map(() => OWN) }
      : printedDecision(decision, values, request);
  });
}

/**
 * The targets of one value: its target at the deciding base, or its targets at the variants that
 * admit it. A value no variant admits takes its fallback: its own form where the document leaves
 * the place no value.
 */
export function targetsOf(decisions: Decisions, index: number): readonly ValueTarget[] {
  const targets = decisions.items.map((decision) => decision.targets[index] ?? OWN);
  if (!decisions.isOfVariants) {
    return targets;
  }
  const admitted = targets.filter((target) => target !== MISSING);
  return admitted.length === 0 ? [decisions.fallbacks?.[index] ?? OWN] : admitted;
}

/**
 * The decisions of the variants of the unions next to the place. Null where every value keeps
 * its form: a variant that only leaves values out (`enum: []`) changes no type, so the place
 * prints as the document writes it.
 */
function variantDecisions(values: readonly unknown[], form: ValueForm, request: SchemaRequest) {
  const groups = variantGroupsOf(request.baseSchemas, request.context);
  const items = groupDecisions(groups, values, form, request);
  const decisions = { items, isOfVariants: true };
  const isOwnOnly = values.every((_, index) =>
    targetsOf(decisions, index).every((target) => target === OWN),
  );
  return isOwnOnly ? null : decisions;
}

/**
 * The decisions of a base typed at its own location, as it is printed. Where the base intersects
 * unions of its own (`BaseSchema.holder`), its values took the forms of the variants
 * (`variantDecisions` at its place), so a value here takes them too, with the base's form where
 * a variant keeps the value's form or none admits it. Else the base's own decision.
 */
function printedDecisions(
  fixed: Decision,
  values: readonly unknown[],
  form: ValueForm,
  request: SchemaRequest,
): Decisions {
  const { holder } = fixed.base;
  const groups = variantGroupsOf(request.baseSchemas, request.context, { holder });
  if (groups.length === 0) {
    return { items: [fixed], isOfVariants: false, fixed };
  }
  // The base printed its values in its own form: a value it lists is read in that form.
  const formOf = (target: ValueTarget) =>
    target.kind === "listed" ? target.alternative.form : form;
  const byForm = new Map<ValueForm, Decision[]>();
  const decidedIn = (valueForm: ValueForm) => {
    const known = byForm.get(valueForm) ?? groupDecisions(groups, values, valueForm, request);
    byForm.set(valueForm, known);
    return known;
  };
  const items = groups.map((group, groupIndex): Decision => {
    const targets = fixed.targets.map((own, index) => {
      const decision = decidedIn(formOf(own))[groupIndex] as Decision;
      const target = own === MISSING ? MISSING : (decision.targets[index] ?? OWN);
      return target === OWN ? own : target;
    });
    return { base: group[0] as BaseSchema, targets };
  });
  return { items, isOfVariants: true, fallbacks: fixed.targets, fixed };
}

/**
 * How the values are typed (`Decisions`). Bases typed at their own location come first: the place
 * cannot change their type. Then the variants of the unions next to it, then the inline schemas
 * next to the place's own.
 */
export function decisionsOf(
  values: readonly unknown[],
  form: ValueForm,
  request: SchemaRequest,
): Decisions | null {
  const query = { values, form, key: JSON.stringify([form, values]) };
  const fixed = fixedDecisionOf(request.baseSchemas, query, request);
  if (fixed !== null) {
    return printedDecisions(fixed, values, form, request);
  }
  const variants = variantDecisions(values, form, request);
  if (variants !== null) {
    return variants;
  }
  const decision = firstInlineDecision({ values, form, rank: request.inlineRank }, request);
  return decision === null ? null : { items: [decision], isOfVariants: false };
}
