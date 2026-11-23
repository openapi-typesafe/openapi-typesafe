import {
  type Alternative,
  type ListedAlternative,
  type ValueForm,
  valueTypeOf,
} from "./base-alternatives.js";
import type { BaseSchema } from "./base-types.js";

/**
 * How each value at a place is typed at one base intersected with it (`baseValuesType`): in its
 * own form where the base admits it so, in the form the base lists it in, or as no value.
 */

/** How one value is typed: as the schema types it, as a base lists it, or as no value. */
export type ValueTarget =
  | { readonly kind: "own" }
  | { readonly kind: "listed"; readonly alternative: ListedAlternative }
  | { readonly kind: "missing" };

export const OWN: ValueTarget = { kind: "own" };
export const MISSING: ValueTarget = { kind: "missing" };

function lists(alternative: ListedAlternative, value: unknown): boolean {
  const key = JSON.stringify(value);
  return alternative.values.some((listed) => JSON.stringify(listed) === key);
}

function listing(alternatives: readonly Alternative[], value: unknown, form: ValueForm) {
  return alternatives.find(
    (alternative): alternative is ListedAlternative =>
      alternative.kind === "listed" && alternative.form === form && lists(alternative, value),
  );
}

/** Whether an alternative admits the value whatever its form: a type, or other strings. */
function admitsAnyForm(alternative: Alternative, value: unknown, form: ValueForm): boolean {
  if (alternative.kind === "any") {
    return alternative.types === null || alternative.types.has(valueTypeOf(value));
  }
  // An open enum admits a string literal; its members are its enum's, as before.
  return form === "literal" && alternative.isOpen && typeof value === "string";
}

function hasEnum(alternatives: readonly Alternative[]): boolean {
  return alternatives.some(
    (alternative) => alternative.kind === "listed" && alternative.form === "enum",
  );
}

/**
 * The target of a value at a base: its own form where the base admits it so, else the form the
 * base lists it in (an enum's members first), else no value (`missing`). Literals intersect as
 * they should, so a literal is no value of a base only where that base has an enum.
 */
function targetAtBase(
  value: unknown,
  alternatives: readonly Alternative[],
  form: ValueForm,
): ValueTarget {
  const isAdmitted =
    alternatives.some((alternative) => admitsAnyForm(alternative, value, form)) ||
    (form === "literal" && listing(alternatives, value, "literal") !== undefined);
  if (isAdmitted) {
    return OWN;
  }
  const listed = listing(alternatives, value, "enum") ?? listing(alternatives, value, "literal");
  if (listed !== undefined) {
    return { kind: "listed", alternative: listed };
  }
  return form === "literal" && !hasEnum(alternatives) ? OWN : MISSING;
}

/**
 * The target of a value at an inline schema intersected with it: a value that schema admits only
 * as a member of its enum is typed by that member. A value it does not list keeps its form; the
 * intersection leaves it out, as two enums of one place do, and nothing warns: the document
 * narrows the place itself.
 */
function targetAtSibling(value: unknown, alternatives: readonly Alternative[]): ValueTarget {
  const target = targetAtBase(value, alternatives, "literal");
  return target === MISSING ? OWN : target;
}

/**
 * The target of a value at a base typed at its own location, or at an inline schema. An inline
 * union variant is read as a base: a value it does not list is no value of that variant, which
 * another variant may admit (`variantDecisions`).
 */
export function targetAt(
  base: BaseSchema,
  value: unknown,
  alternatives: readonly Alternative[],
  form: ValueForm,
): ValueTarget {
  return base.pointer === null && base.variant === null
    ? targetAtSibling(value, alternatives)
    : targetAtBase(value, alternatives, form);
}
