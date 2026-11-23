import type { IrType } from "../../../domain/ir/nodes.js";
import type { ListedAlternative } from "./base-alternatives.js";
import type { ValueTarget } from "./base-value-targets.js";

/**
 * The values at a place grouped by their targets (`baseValuesType`), and the types they print
 * once each: two bases can list a value as the same literal, or by the same enum.
 */

/** How the values of one group are typed: in their own form, or as a base lists them. */
export type GroupTarget = ListedAlternative | { readonly kind: "own" };

export interface Group {
  readonly target: GroupTarget;
  readonly values: unknown[];
}

/**
 * The values typed by their targets (`targetsOf` a value's index), grouped by target, in the
 * order of their first value: a union lists the values as the document does. Missing values and
 * `null` are in no group, and a value is in a group once.
 */
export function typedGroups(
  values: readonly unknown[],
  targetsOf: (index: number) => readonly ValueTarget[],
): Group[] {
  const groups = new Map<GroupTarget, Group>();
  values.forEach((value, index) => {
    const targets = new Set<GroupTarget>();
    for (const target of value === null ? [] : targetsOf(index)) {
      if (target.kind !== "missing") {
        targets.add(target.kind === "listed" ? target.alternative : target);
      }
    }
    for (const target of targets) {
      const group = groups.get(target) ?? { target, values: [] };
      group.values.push(value);
      groups.set(target, group);
    }
  });
  return [...groups.values()];
}

/**
 * The types once each, by their text: two groups can print a value alike (the same literal from
 * two bases, or from a base and the value's own form; the same enum's members from one base read
 * for two variants).
 */
export function distinctTypes(types: readonly IrType[]): IrType[] {
  const seen = new Set<string>();
  return types.filter((type) => {
    const text = JSON.stringify(type);
    const isNew = !seen.has(text);
    seen.add(text);
    return isNew;
  });
}
