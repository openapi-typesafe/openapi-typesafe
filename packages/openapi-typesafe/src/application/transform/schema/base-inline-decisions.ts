import type { ValueForm } from "./base-alternatives.js";
import { type Decision, decisionAt, decisionOf } from "./base-decision-at.js";
import { partsOf } from "./base-parts.js";
import type { BaseSchema, InlineRank } from "./base-types.js";
import { OWN, type ValueTarget } from "./base-value-targets.js";
import { isLaterThan } from "./inline-ranks.js";
import type { SchemaRequest } from "./schema-rule.js";

/**
 * How the inline schemas next to a place type its values (`decisionsOf`), and how an inline union
 * variant prints the values it lists: both are read at a rank (`inline-ranks.ts`), the place's or
 * the variant's, by one rule, so a place takes a variant's member only where the variant prints it.
 */

/** The values whose form is read, and the rank of the schema that lists them. */
export interface ValuesAt {
  readonly values: readonly unknown[];
  readonly form: ValueForm;
  readonly rank: InlineRank;
}

/**
 * Whether the values can take every form an inline schema next to them lists them in: a literal
 * always (that schema's enum stays as it is), an enum member only of a later part than the
 * values' own (`inline-ranks.ts`), so of two enums each typed by the other's members, one keeps
 * its own.
 */
export function isInlineTarget(base: BaseSchema, form: ValueForm, rank: InlineRank): boolean {
  return form === "literal" || isLaterThan(base, rank);
}

/** Whether a target is a member of a schema at a location of its own, which no place retypes. */
function isOwnLocated(target: ValueTarget): boolean {
  return target.kind === "listed" && target.alternative.base.pointer !== null;
}

/**
 * The decision of an inline part for values at a rank (`isInlineTarget`). An earlier part still
 * decides a value its union lists in a schema at a location of its own (a `$ref` variant): that
 * enum is printed as it is, so it never takes this place's members in turn.
 */
function inlineDecision(base: BaseSchema, at: ValuesAt, request: SchemaRequest): Decision | null {
  const decision = decisionAt(base, at.values, at.form, request);
  if (decision === null || isInlineTarget(base, at.form, at.rank)) {
    return decision;
  }
  return decisionOf(
    base,
    decision.targets.map((target) => (isOwnLocated(target) ? target : OWN)),
  );
}

/**
 * The first inline part that decides the form of values at a rank, as the values print there
 * (`printedDecision`). A union variant decides as a variant (`variantDecisions`), never as an
 * inline part.
 */
export function firstInlineDecision(at: ValuesAt, request: SchemaRequest): Decision | null {
  for (const base of partsOf(request.baseSchemas, true, request.context.workMeter)) {
    const decision = base.variant === null ? inlineDecision(base, at, request) : null;
    if (decision !== null) {
      return printedDecision(decision, at.values, request);
    }
  }
  return null;
}

/**
 * The rank of an inline union variant that lists a value: a variant the place intersects, or an
 * alternative of a whole union; null for any other target.
 */
function variantRankOf(target: ValueTarget): InlineRank | null {
  if (target.kind !== "listed") {
    return null;
  }
  const { base } = target.alternative;
  const isVariant = base.variant !== null || base.isAlternative;
  return isVariant ? (base.inline?.rank ?? null) : null;
}

/**
 * The decision with each value an inline union variant lists typed as the variant prints it. The
 * variant's own place types the value by the first inline part that decides there
 * (`firstInlineDecision` at the variant's rank), so its own enum prints no such value. That part
 * is a later one or a schema at a location of its own, so the reads end.
 */
export function printedDecision(
  decision: Decision,
  values: readonly unknown[],
  request: SchemaRequest,
): Decision {
  const there = new Map<string, Decision | null>();
  const targets = decision.targets.map((target, index) => {
    const rank = variantRankOf(target);
    if (rank === null || target.kind !== "listed") {
      return target;
    }
    const { form } = target.alternative;
    const key = JSON.stringify([rank, form]);
    if (!there.has(key)) {
      there.set(key, firstInlineDecision({ values, form, rank }, request));
    }
    const printed = there.get(key)?.targets[index];
    return printed?.kind === "listed" ? printed : target;
  });
  return { base: decision.base, targets };
}
