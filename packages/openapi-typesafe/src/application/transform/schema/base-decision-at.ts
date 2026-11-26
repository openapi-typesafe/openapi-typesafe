import { alternativesOf, type ValueForm } from "./base-alternatives.js";
import type { BaseSchema } from "./base-types.js";
import { OWN, targetAt, type ValueTarget } from "./base-value-targets.js";
import type { SchemaRequest } from "./schema-rule.js";

/** How the values at a place are typed at one base (`base-decisions.ts`). */

/** The targets of the values at one base; null where every value keeps its form there. */
export interface Decision {
  readonly base: BaseSchema;
  readonly targets: readonly ValueTarget[];
}

/** A decision of these targets; none where every value keeps its form. */
export function decisionOf(base: BaseSchema, targets: readonly ValueTarget[]): Decision | null {
  return targets.every((target) => target === OWN) ? null : { base, targets };
}

/** The decision of a base for the values in `form`; none where the base types none of them. */
export function decisionAt(
  base: BaseSchema,
  values: readonly unknown[],
  form: ValueForm,
  request: SchemaRequest,
): Decision | null {
  const alternatives = alternativesOf(base, request);
  if (alternatives === null) {
    return null;
  }
  return decisionOf(
    base,
    values.map((value) => targetAt(base, value, alternatives, form)),
  );
}
