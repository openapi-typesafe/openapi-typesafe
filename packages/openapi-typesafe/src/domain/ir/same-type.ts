import type { IrType } from "./nodes.js";

/**
 * Keys that are no part of the type: the generator's own note on a reference (`enumValues`),
 * which a callback may not copy, and the compiler node a raw type came from (`origin`): the raw
 * text is the type, and a parsed node links back to its parents in a cycle.
 */
const IGNORED_KEYS: ReadonlySet<string> = new Set(["enumValues", "origin"]);

/** The keys a printed type leaves out: an enum request prints by its values (`enumValues`). */
const UNPRINTED_KEYS: ReadonlySet<string> = new Set(["origin"]);

/** The value as JSON text with sorted keys and without the `ignored` keys. */
function canonicalText(value: unknown, ignored: ReadonlySet<string>): string {
  return JSON.stringify(value, (key, child: unknown) => {
    if (ignored.has(key)) {
      return undefined;
    }
    if (typeof child !== "object" || child === null || Array.isArray(child)) {
      return child;
    }
    const entries = Object.entries(child).sort(([left], [right]) => (left < right ? -1 : 1));
    return Object.fromEntries(entries);
  });
}

/** Whether two types are the same type: a callback may hand back a copy of the one it got. */
export function isSameIrType(left: IrType, right: IrType): boolean {
  if (left === right) {
    return true;
  }
  // Most replacements are another kind of type: no need to write out the whole tree.
  return (
    left.kind === right.kind &&
    canonicalText(left, IGNORED_KEYS) === canonicalText(right, IGNORED_KEYS)
  );
}

/**
 * Whether two types print alike, `--enum` requests too: an enum reference prints by the values
 * it requests (`enumValues`), which the run's end narrows by the same enum's members.
 */
export function isSamePrintedType(left: IrType, right: IrType): boolean {
  return canonicalText(left, UNPRINTED_KEYS) === canonicalText(right, UNPRINTED_KEYS);
}
