import type { IrType } from "./nodes.js";

/**
 * Keys that are no part of the type: the generator's own notes on a reference (`enumValues`,
 * `baseEnumChoice`), which a callback may not copy, and the compiler node a raw type came from
 * (`origin`): the raw text is the type, and a parsed node links back to its parents in a cycle.
 */
const IGNORED_KEYS: ReadonlySet<string> = new Set(["enumValues", "baseEnumChoice", "origin"]);

/** The value as JSON text with sorted keys and without `IGNORED_KEYS`. */
function canonicalText(value: unknown): string {
  return JSON.stringify(value, (key, child: unknown) => {
    if (IGNORED_KEYS.has(key)) {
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
  return left.kind === right.kind && canonicalText(left) === canonicalText(right);
}
