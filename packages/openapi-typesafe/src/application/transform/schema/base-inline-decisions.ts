import type { ValueForm } from "./base-alternatives.js";
import { type Decision, decisionAt, decisionOf } from "./base-decision-at.js";
import { partsOf } from "./base-parts.js";
import type { BaseSchema, InlineCandidates, InlineRank } from "./base-types.js";
import { OWN, type ValueTarget } from "./base-value-targets.js";
import { compareRanks, isLaterThan } from "./inline-ranks.js";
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

/** The later of two ranks; null is before every rank. */
function laterRank(first: InlineRank | null, second: InlineRank | null): InlineRank | null {
  if (first === null || second === null) {
    return first ?? second;
  }
  return compareRanks(second, first) > 0 ? second : first;
}

/**
 * The inline parts that type the values in another form (`InlineCandidates`). A part that
 * decides at any rank ends the list: a literal takes every part's form, and a part that lists a
 * value in a `$ref` variant decides it at any rank (`inlineDecision`).
 */
function readInlineCandidates(at: ValuesAt, request: SchemaRequest): InlineCandidates {
  const bases: BaseSchema[] = [];
  const latest: (InlineRank | null)[] = [];
  for (const base of partsOf(request.baseSchemas, true)) {
    const decision = base.variant === null ? decisionAt(base, at.values, at.form, request) : null;
    if (decision === null) {
      continue;
    }
    bases.push(base);
    latest.push(laterRank(latest.at(-1) ?? null, base.inline?.rank ?? null));
    if (at.form === "literal" || decision.targets.some(isOwnLocated)) {
      break;
    }
  }
  return { bases, latest };
}

/**
 * The inline candidates of the place's list for the values, read once per list, values and form:
 * each union variant of a place reads them at its own rank, so a walk over every part per variant
 * would cost the square of a wide union.
 */
function inlineCandidatesOf(at: ValuesAt, request: SchemaRequest): InlineCandidates {
  const memo = request.context.baseReadings?.inlineCandidates;
  const key = JSON.stringify([at.form, at.values]);
  const known = memo?.get(request.baseSchemas)?.get(key);
  if (known !== undefined) {
    return known;
  }
  const found = readInlineCandidates(at, request);
  const byKey = memo?.get(request.baseSchemas) ?? new Map<string, InlineCandidates>();
  byKey.set(key, found);
  memo?.set(request.baseSchemas, byKey);
  return found;
}

/**
 * The candidate that may decide at a rank: the first later than it (a binary search over the
 * latest ranks, which only grow), else the last. The last decides there only where it decides at
 * any rank (`inlineDecision`); else no candidate decides, as none is later.
 */
function decidingBase(candidates: InlineCandidates, rank: InlineRank): BaseSchema | null {
  const { bases, latest } = candidates;
  let low = 0;
  let high = bases.length;
  while (low < high) {
    const middle = Math.floor((low + high) / 2);
    const at = latest[middle] ?? null;
    if (at !== null && compareRanks(at, rank) > 0) {
      high = middle;
    } else {
      low = middle + 1;
    }
  }
  return bases[low] ?? bases.at(-1) ?? null;
}

/**
 * The first inline part that decides the form of values at a rank, as the values print there
 * (`printedDecision`). A union variant decides as a variant (`variantDecisions`), never as an
 * inline part.
 */
export function firstInlineDecision(at: ValuesAt, request: SchemaRequest): Decision | null {
  const base = decidingBase(inlineCandidatesOf(at, request), at.rank);
  const decision = base === null ? null : inlineDecision(base, at, request);
  return decision === null ? null : printedDecision(decision, at.values, request);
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
