import { type ContextInput, DOCUMENTS } from "./parity-arbitraries.js";

/**
 * With `--enum`, the original intersected a TypeScript enum with literals of its values where an
 * `allOf` put them at one place (`Root & 0`, `"a" & RootKind`): an enum member is no literal, so
 * the type was `never`. The new generator types such a literal by the enum's member on purpose
 * (test/api/enum-intersected-values.test.ts), so these inputs differ.
 */

const ENUM_METADATA_KEYS = [
  "x-enum-varnames",
  "x-enumNames",
  "x-enum-descriptions",
  "x-enumDescriptions",
] as const;

type Node = Readonly<Record<string, unknown>>;

/** The values of a value list and whether `--enum` declares them as a TypeScript enum. */
interface ValueList {
  readonly values: readonly unknown[];
  readonly isEnum: boolean;
}

function isNode(value: unknown): value is Node {
  return typeof value === "object" && value !== null && !Array.isArray(value);
}

/**
 * The schema a node's `$ref` points to among the generated documents (`DOCUMENTS`), else the
 * node: a `$ref` item or variant brings its target's value list to the place.
 */
function followed(value: unknown): unknown {
  const ref = isNode(value) ? value.$ref : undefined;
  return typeof ref === "string" && DOCUMENTS[ref] !== undefined ? DOCUMENTS[ref] : value;
}

function isEnumValue(value: unknown): boolean {
  return typeof value === "string" || typeof value === "number";
}

function valueListOf(node: Node, input: ContextInput): ValueList | null {
  if (node.const !== undefined) {
    return { values: [node.const], isEnum: false };
  }
  if (!Array.isArray(node.enum) || node.type === "object") {
    return null;
  }
  const hasMetadata = ENUM_METADATA_KEYS.some((key) => Array.isArray(node[key]));
  const isEnum = node.enum.every(isEnumValue) && (!input.flags.conditionalEnums || hasMetadata);
  return { values: node.enum, isEnum };
}

/** Every value list in a node, nested ones too. */
function valueListsIn(value: unknown, input: ContextInput): ValueList[] {
  if (Array.isArray(value)) {
    return value.flatMap((item) => valueListsIn(item, input));
  }
  const node = followed(value);
  if (!isNode(node)) {
    return [];
  }
  const own = valueListOf(node, input);
  const nested = Object.values(node).flatMap((item) => valueListsIn(item, input));
  return own === null ? nested : [own, ...nested];
}

function shareValue(left: ValueList, right: ValueList): boolean {
  const keys = new Set(left.values.map((value) => JSON.stringify(value)));
  return right.values.some((value) => isEnumValue(value) && keys.has(JSON.stringify(value)));
}

/** Whether some node's `allOf` holds a TypeScript enum and literals of one of its values. */
export function intersectsEnumWithLiterals(value: unknown, input: ContextInput): boolean {
  if (!input.flags.enum) {
    return false;
  }
  const lists = isNode(value) && Array.isArray(value.allOf) ? valueListsIn(value, input) : [];
  const enums = lists.filter((list) => list.isEnum);
  const literals = lists.filter((list) => !list.isEnum);
  const isIntersected = enums.some((list) => literals.some((other) => shareValue(list, other)));
  const children = isNode(value) || Array.isArray(value) ? Object.values(value) : [];
  return isIntersected || children.some((child) => intersectsEnumWithLiterals(child, input));
}

function valueKey(list: ValueList): string {
  return JSON.stringify([...new Set(list.values.map((value) => JSON.stringify(value)))].sort());
}

/** The parts of one location: the node and its inline `allOf` items, nested `allOf` ones too. */
function locationParts(node: Node): Node[] {
  const items = Array.isArray(node.allOf) ? node.allOf.filter(isNode) : [];
  return [node, ...items.flatMap(locationParts)];
}

/** The TypeScript enums of one location: the value lists of all its parts. */
function locationEnums(node: Node, input: ContextInput): ValueList[] {
  const lists = locationParts(node).map((part) => valueListOf(part, input));
  return lists.filter((list): list is ValueList => list?.isEnum === true);
}

/**
 * Whether some location's `allOf` holds enums of different values under `--dedupe-enums`. The
 * original declared one enum per part and deduped each with other enums of its values; the new
 * generator declares one enum per location (TypeScript intersects the parts), so a part of fewer
 * values reads the location's enum narrowed (`never` for an empty list). Without dedupe the
 * original repeated the declaration (`hasRepeatedEnumDeclarations`).
 */
export function dedupesEnumsOfOneLocation(value: unknown, input: ContextInput): boolean {
  if (!(input.flags.enum && input.flags.dedupeEnums)) {
    return false;
  }
  const enums = isNode(value) ? locationEnums(value, input) : [];
  const isSplit = new Set(enums.map(valueKey)).size > 1;
  const children = isNode(value) || Array.isArray(value) ? Object.values(value) : [];
  return isSplit || children.some((child) => dedupesEnumsOfOneLocation(child, input));
}

/** The keywords whose values are schemas below a node, by key (`properties`) or by index. */
const SCHEMA_KEYWORDS = ["properties", "patternProperties", "items", "prefixItems"] as const;

/** The keywords that give a node a type next to its unions (`intersectedVariants`). */
const INTERSECTED_KEYWORDS = [
  "type",
  "properties",
  "additionalProperties",
  "patternProperties",
  "unevaluatedProperties",
  "allOf",
] as const;

/** Value lists by the steps from a place to them (`/a/items`). */
type ListsBySteps = Map<string, ValueList[]>;

function addList(lists: ListsBySteps, steps: string, list: ValueList): void {
  lists.set(steps, [...(lists.get(steps) ?? []), list]);
}

/** The schemas right below a node, each with the steps to it. */
function childSchemas(node: Node, steps: string): [unknown, string][] {
  const children: [unknown, string][] = [];
  for (const keyword of SCHEMA_KEYWORDS) {
    const value = node[keyword];
    const isHolder = keyword === "properties" || keyword === "patternProperties";
    if (isHolder && isNode(value)) {
      const entries = Object.entries(value);
      children.push(
        ...entries.map(([key, child]): [unknown, string] => [child, `${steps}/${key}`]),
      );
    } else if (Array.isArray(value) || isNode(value)) {
      children.push([value, `${steps}/${keyword}`]);
    }
  }
  if (isNode(node.additionalProperties)) {
    children.push([node.additionalProperties, `${steps}/*`]);
  }
  return children;
}

/**
 * The value lists of a node and below it by their steps, through its `allOf` items; with
 * `isThroughUnions`, through its unions too (all of a variant is intersected with the place).
 */
function listsOf(value: unknown, input: ContextInput, isThroughUnions: boolean): ListsBySteps {
  const lists: ListsBySteps = new Map();
  const visit = (value: unknown, steps: string): void => {
    if (Array.isArray(value)) {
      for (const item of value) {
        visit(item, steps);
      }
      return;
    }
    const node = followed(value);
    if (!isNode(node)) {
      return;
    }
    const own = valueListOf(node, input);
    if (own !== null) {
      addList(lists, steps, own);
    }
    const composed = isThroughUnions ? [node.allOf, node.oneOf, node.anyOf] : [node.allOf];
    for (const items of composed) {
      visit(items, steps);
    }
    for (const [child, childSteps] of childSchemas(node, steps)) {
      visit(child, childSteps);
    }
  };
  visit(value, "");
  return lists;
}

/**
 * The unions of an `allOf` item, each as its variants: its `anyOf` and its `oneOf`, whatever other
 * keywords the item has. Each variant is a place the generator types (`inlineVariantBase`), and
 * its values meet the variants of the place's other unions there, also where `properties: {}` or
 * an empty `oneOf` beside the `anyOf` keeps it out of the item's intersected variants (seed 2581).
 */
function itemUnionsOf(item: Node): unknown[][] {
  const anyOf = Array.isArray(item.anyOf) ? [item.anyOf] : [];
  const oneOf = Array.isArray(item.oneOf) ? [item.oneOf] : [];
  const items = Array.isArray(item.allOf) ? item.allOf.filter(isNode) : [];
  return [...anyOf, ...oneOf, ...items.flatMap(itemUnionsOf)];
}

/**
 * The unions a node's place intersects, each as its variants: its own `oneOf` next to other
 * keywords, and the unions of its `allOf` items.
 */
function intersectedUnionsOf(node: Node): unknown[][] {
  const isIntersected = INTERSECTED_KEYWORDS.some((keyword) => node[keyword] !== undefined);
  const own = isIntersected && Array.isArray(node.oneOf) ? [node.oneOf] : [];
  const items = Array.isArray(node.allOf) ? node.allOf.filter(isNode) : [];
  return [...own, ...items.flatMap(itemUnionsOf)];
}

/** Whether a variant of one union and a variant of another meet as an enum and a value of it. */
function meetsOtherUnion(unions: readonly unknown[][], input: ContextInput): boolean {
  const lists = unions.map((union) => listsOf(union, input, true));
  return lists.some((left, index) =>
    lists.slice(index + 1).some((right) => meetsVariantList(left, right)),
  );
}

/** Whether a value list of the place and one of a variant meet as an enum and a value of it. */
function meetsVariantList(placeLists: ListsBySteps, variantLists: ListsBySteps): boolean {
  return [...variantLists].some(([steps, lists]) =>
    lists.some((variant) =>
      (placeLists.get(steps) ?? []).some(
        (place) => (variant.isEnum || place.isEnum) && shareValue(variant, place),
      ),
    ),
  );
}

/**
 * Whether some node's place lists an enum, or values of one, that a union variant the place
 * intersects lists too (`variantDecisions`). With `--enum` the original intersected the two
 * (`Root & RootOneOf0`, `never`); the new generator types the place's values by the variant's
 * members on purpose (test/api/enum-base-variants.test.ts), and prints the place once where it
 * then reads as the union (`RootOneOf0`). So does a variant of one union whose values a variant
 * of another union lists in its enum (`allOf: [{ anyOf: [{ enum: [x] }] }], oneOf: [{ enum: [x]
 * }]`, test/api/enum-base-nested-variants.test.ts).
 */
export function typesValuesByUnionVariants(value: unknown, input: ContextInput): boolean {
  if (!input.flags.enum) {
    return false;
  }
  // A node typed by its own values intersects nothing (`allOfItemsOf`, `intersectedVariants`).
  const isPlace = isNode(value) && valueListOf(value, input) === null;
  const unions = isPlace ? intersectedUnionsOf(value) : [];
  const isMet =
    unions.length > 0 &&
    (meetsVariantList(listsOf(value, input, false), listsOf(unions.flat(), input, true)) ||
      meetsOtherUnion(unions, input));
  const children = isNode(value) || Array.isArray(value) ? Object.values(value) : [];
  return isMet || children.some((child) => typesValuesByUnionVariants(child, input));
}
