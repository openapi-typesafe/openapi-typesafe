import { parseRange, type RangeOperator } from "./semver-range.js";

/**
 * The version spec a renamed dependency gets. A semver range keeps its style and gets the
 * openapi-typesafe version: `^` and `>=` give `^`, `~` gives `~`, an exact version stays exact,
 * and a partial version keeps what it fixes (`7` and `7.x` fix the major: `^`; `0.13` and
 * `0.13.x` fix the minor: `~`). A range of several comparators takes the style of its first one.
 * `catalog:` and `workspace:` stay, because they point elsewhere (a dependency on a local package
 * keeps its old name too, domain/dependency-map.ts); anything else (a tag, `*`, an
 * upper bound only, a URL, a file or an `npm:` alias of another package) is kept and reported.
 */

const KEPT_PROTOCOLS = ["catalog:", "workspace:"] as const;
/**
 * The protocols of specs that point at a package on disk (pnpm, Yarn, npm, bun), not at the npm
 * registry: such a dependency is a local package that only shares an original package's name.
 */
const LOCAL_PROTOCOLS = ["workspace:", "link:", "file:", "portal:"] as const;
/** The style a replaced spec keeps: `^`, `~` or exact (no operator). */
type RangeStyle = "^" | "~" | "";

const OPERATOR_STYLES: Readonly<Record<RangeOperator, RangeStyle | undefined>> = {
  "^": "^",
  // `>=` means "this or newer"; with a new package line, a caret range says the same safely.
  ">=": "^",
  ">": "^",
  "~": "~",
  "~>": "~",
  // An upper bound only says nothing about the version to start from.
  "<": undefined,
  "<=": undefined,
  "=": undefined,
};
/** The style of a version without an operator, by the number of the parts it fixes. */
const VERSION_STYLES: readonly (RangeStyle | undefined)[] = [undefined, "^", "~", ""];

export type SpecDecision =
  | { readonly kind: "replaced"; readonly spec: string }
  | { readonly kind: "kept"; readonly spec: string; readonly isReported: boolean };

/** The style of the first comparator of a range, or undefined when the spec is not a range. */
function rangeStyle(spec: string): RangeStyle | undefined {
  const first = parseRange(spec)?.[0]?.comparators[0];
  if (first === undefined) {
    return undefined;
  }
  return first.operator === "="
    ? VERSION_STYLES[first.fixed.length]
    : OPERATOR_STYLES[first.operator];
}

/** True for a spec that points at a package on disk: `workspace:*`, `link:../fork`, `file:…`. */
export const isLocalPackageSpec = (spec: string): boolean =>
  LOCAL_PROTOCOLS.some((protocol) => spec.startsWith(protocol));

/**
 * Yarn's `npm:` protocol before a bare range (`npm:^0.13.0`) names the entry's own package from
 * the registry, so the renamed entry gets the new range after the same protocol. An `npm:` spec
 * with a package name is an alias (domain/npm-alias.ts).
 */
const NPM_PROTOCOL = "npm:";

/** The range of a spec, without Yarn's protocol before it. */
export const bareRange = (spec: string): string =>
  spec.startsWith(NPM_PROTOCOL) ? spec.slice(NPM_PROTOCOL.length) : spec;

/** The new spec for a renamed dependency whose old spec was `spec`. */
export function migrateVersionSpec(spec: string, version: string): SpecDecision {
  if (KEPT_PROTOCOLS.some((protocol) => spec.startsWith(protocol))) {
    return { kind: "kept", spec, isReported: false };
  }
  const protocol = spec.startsWith(NPM_PROTOCOL) ? NPM_PROTOCOL : "";
  const style = rangeStyle(bareRange(spec));
  if (style === undefined) {
    return { kind: "kept", spec, isReported: true };
  }
  return { kind: "replaced", spec: `${protocol}${style}${version}` };
}
