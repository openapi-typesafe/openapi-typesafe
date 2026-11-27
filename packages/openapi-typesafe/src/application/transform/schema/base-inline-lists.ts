import { alternativesOf } from "./base-alternatives.js";
import { decisionAt } from "./base-decision-at.js";
import { partsOf } from "./base-parts.js";
import type { BaseSchema, InlineList, InlineRank, ValueForm } from "./base-types.js";
import type { ValueTarget } from "./base-value-targets.js";
import { compareRanks } from "./inline-ranks.js";
import type { SchemaRequest } from "./schema-rule.js";

/**
 * The inline parts of a place's list, and the candidate that decides at a rank no part is later
 * than (`endingInlineCandidate`). At such a rank (a union variant's, after every part) only a
 * candidate that ends the list decides, so only the parts that may end it are read: a reading of
 * every part is what each part of a wide inline `allOf` would pay for every other part.
 */

/** The values whose deciding part is read, and their form. */
export interface ValuesIn {
  readonly values: readonly unknown[];
  readonly form: ValueForm;
}

/** Whether a target is a member of a schema at a location of its own, which no place retypes. */
export function isOwnLocated(target: ValueTarget): boolean {
  return target.kind === "listed" && target.alternative.base.pointer !== null;
}

/** Whether a part lists values in a schema at a location of its own: it may end the list. */
function mayEndList(base: BaseSchema, request: SchemaRequest): boolean {
  const alternatives = alternativesOf(base, request) ?? [];
  return alternatives.some(
    (alternative) => alternative.kind === "listed" && alternative.base.pointer !== null,
  );
}

/** The later of two ranks; null is before every rank. */
export function laterRank(first: InlineRank | null, second: InlineRank | null): InlineRank | null {
  if (first === null || second === null) {
    return first ?? second;
  }
  return compareRanks(second, first) > 0 ? second : first;
}

/** One pass over the list, as each part of a wide inline `allOf` reads a list of every other. */
function readInlineList(request: SchemaRequest): InlineList {
  const parts: BaseSchema[] = [];
  const ending: BaseSchema[] = [];
  let latest: InlineRank | null = null;
  for (const base of partsOf(request.baseSchemas, true)) {
    if (base.variant !== null) {
      continue;
    }
    parts.push(base);
    const rank = base.inline?.rank;
    if (rank !== undefined && (latest === null || compareRanks(rank, latest) > 0)) {
      latest = rank;
    }
    if (mayEndList(base, request)) {
      ending.push(base);
    }
  }
  return { parts, latest, ending };
}

/** The inline parts of the place's list (`InlineList`), read once per list. */
export function inlineListOf(request: SchemaRequest): InlineList {
  const memo = request.context.baseReadings?.inlineLists;
  const known = memo?.get(request.baseSchemas);
  if (known !== undefined) {
    return known;
  }
  const list = readInlineList(request);
  memo?.set(request.baseSchemas, list);
  return list;
}

/** Whether a part is later than the rank (`decidingBase`); null is before every rank. */
export function hasLaterPart(list: InlineList, rank: InlineRank): boolean {
  return list.latest !== null && compareRanks(list.latest, rank) > 0;
}

/** Whether a part types some of the values in another form: it is a candidate. */
function isCandidate(base: BaseSchema, at: ValuesIn, request: SchemaRequest): boolean {
  return decisionAt(base, at.values, at.form, request) !== null;
}

/** The first candidate that ends the list: any for a literal, else one of `ending`. */
function readEndingCandidate(list: InlineList, at: ValuesIn, request: SchemaRequest) {
  const found =
    at.form === "literal"
      ? list.parts.find((base) => isCandidate(base, at, request))
      : list.ending.find((base) =>
          decisionAt(base, at.values, at.form, request)?.targets.some(isOwnLocated),
        );
  return found ?? null;
}

/**
 * The candidate that decides at a rank no part is later than (`hasLaterPart`). `decidingBase`
 * gives the last candidate there, and the list ends at its first candidate that decides at any
 * rank (`inlineDecision`); a candidate that does not end it is no later part, so it keeps every
 * value's form and decides nothing. So the candidate that ends the list decides, else none. Read
 * once per list, values and form, as it holds at every such rank.
 */
export function endingInlineCandidate(at: ValuesIn, request: SchemaRequest): BaseSchema | null {
  const list = inlineListOf(request);
  const memo = request.context.baseReadings?.endingInlineCandidates;
  const key = JSON.stringify([at.form, at.values]);
  const known = memo?.get(list)?.get(key);
  if (known !== undefined) {
    return known;
  }
  const found = readEndingCandidate(list, at, request);
  const byKey = memo?.get(list) ?? new Map<string, BaseSchema | null>();
  byKey.set(key, found);
  memo?.set(list, byKey);
  return found;
}
