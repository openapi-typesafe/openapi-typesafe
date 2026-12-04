/**
 * A JSON, JSONC or YAML config as a parser adapter reads it: a tree per document with the offsets
 * of its nodes in the text, so a migration replaces one key, value or word and keeps the rest of
 * the file byte for byte (comments, formatting, number literals, key order, duplicate keys).
 * Migrations that look for values by key path read the string values of the tree.
 */

export interface Span {
  readonly start: number;
  readonly end: number;
}

/** A node that a YAML anchor names (`&scripts`), so an alias (`*scripts`) can use it elsewhere. */
interface Anchorable {
  readonly anchor?: string;
}

/**
 * A text value: a JSON string, a YAML scalar. `start` and `end` cover the node with its quotes;
 * `content` covers its text as written: inside the quotes, and the content lines of a block
 * scalar without its `|` or `>` line. A YAML plain scalar that YAML reads as a number or a
 * boolean has its text as written as `value` (`1.10`, not 1.1).
 */
export interface TreeScalar extends Span, Anchorable {
  readonly kind: "scalar";
  readonly value: string;
  readonly content: Span;
  /** Line breaks fold to spaces in every YAML scalar but a literal block scalar (`|`). */
  readonly isFolded: boolean;
  /**
   * Whether the value differs from its text as written by more than folding: a JSON string or a
   * double-quoted YAML scalar with an escape (`\"`, `\n`), a single-quoted one with `''`.
   */
  readonly isEscaped: boolean;
  /**
   * Writes a new value as the format needs it at this place, in the quoting of the old one when
   * that quoting can hold it. Undefined where a whole new value could change other places or the
   * type: a YAML block scalar, an anchored or a tagged scalar.
   */
  readonly encode: ((value: string) => string) | undefined;
}

export interface TreeEntry {
  readonly key: TreeNode;
  readonly value: TreeNode;
}

/** A JSON object or YAML mapping, every entry as written, duplicate keys included, in order. */
export interface TreeMap extends Span, Anchorable {
  readonly kind: "map";
  readonly entries: readonly TreeEntry[];
}

export interface TreeList extends Span, Anchorable {
  readonly kind: "list";
  readonly items: readonly TreeNode[];
  /** The YAML tag of the list, as written (`!reference`). */
  readonly tag?: string;
}

/** A number, boolean or null in JSON, a YAML alias (with the anchor it names), an empty value. */
export interface TreeOther extends Span {
  readonly kind: "other";
  readonly alias?: string;
}

export type TreeNode = TreeMap | TreeList | TreeScalar | TreeOther;

/**
 * The documents of a config (a YAML stream can hold several), or where the text stops being
 * valid. `offset` is undefined when the parser gives no place (it gave up on nesting deeper than
 * it can follow).
 */
export type DocumentRead =
  | { readonly kind: "read"; readonly documents: readonly TreeNode[] }
  | { readonly kind: "unreadable"; readonly offset: number | undefined };

/** A key path: mapping keys and list indexes, from the root of the document. */
export type DocumentPath = readonly (string | number)[];

/** A string value of a document with its key path. */
export interface DocumentString extends TreeScalar {
  readonly path: DocumentPath;
}

export const isMap = (node: TreeNode | undefined): node is TreeMap => node?.kind === "map";

export const isScalar = (node: TreeNode): node is TreeScalar => node.kind === "scalar";

/** The entries of `map` with a text key, as key and value. */
export function textEntries(map: TreeMap): { key: TreeScalar; value: TreeNode }[] {
  return map.entries.flatMap(({ key, value }) => (isScalar(key) ? [{ key, value }] : []));
}

/** The values of the entries of `map` whose key is `key`, in order. */
export function valuesAt(map: TreeMap, key: string): TreeNode[] {
  return textEntries(map)
    .filter((entry) => entry.key.value === key)
    .map((entry) => entry.value);
}

/** The maps at `key` of `map`, all of them if the key is there more than once. */
export function mapsAt(map: TreeMap, key: string): TreeMap[] {
  return valuesAt(map, key).filter(isMap);
}

/** The node an alias uses, or undefined for none. */
export type AliasTarget = (alias: TreeOther) => TreeNode | undefined;

/** The nodes directly below `node`: the items of a list, the keys and values of a map. */
function childrenOf(node: TreeNode): readonly TreeNode[] {
  if (node.kind === "list") {
    return node.items;
  }
  return node.kind === "map" ? node.entries.flatMap(({ key, value }) => [key, value]) : [];
}

/** The latest anchored node of each name that has ended, and the target found for each alias. */
interface AnchorWalk {
  readonly latest: Map<string, TreeNode>;
  readonly targets: Map<TreeOther, TreeNode>;
}

/** Walks `node` in document order, each alias meeting the anchors that end before it. */
function walkAnchors(node: TreeNode, walk: AnchorWalk): void {
  if (node.kind === "other") {
    const target = node.alias === undefined ? undefined : walk.latest.get(node.alias);
    if (target !== undefined) {
      walk.targets.set(node, target);
    }
    return;
  }
  for (const child of childrenOf(node)) {
    walkAnchors(child, walk);
  }
  const earlier = node.anchor === undefined ? undefined : walk.latest.get(node.anchor);
  // An anchor inside a node with the same anchor is defined later, so it stays the latest.
  if (node.anchor !== undefined && (earlier === undefined || earlier.start < node.start)) {
    walk.latest.set(node.anchor, node);
  }
}

/**
 * The node each alias of a document uses: the node with its anchor defined last before the
 * alias that does not hold the alias, as YAML reads it. A target ends before its alias, so the
 * aliases in it come earlier in the text, and following them always ends. One walk finds all.
 */
export function aliasTargets(document: TreeNode): AliasTarget {
  const walk: AnchorWalk = { latest: new Map(), targets: new Map() };
  walkAnchors(document, walk);
  return (alias) => walk.targets.get(alias);
}

/**
 * A place in a document: its parent and its key. A place below shares its parent, so a walk
 * goes a level down at the same cost at any depth and builds a key path only where it needs one.
 */
export interface DocumentPlace {
  readonly parent?: DocumentPlace;
  readonly key: string | number;
}

/** The top of a document; its key is no part of any path. */
export const TOP_PLACE: DocumentPlace = { key: "" };

/** The key path of a place, from the top of its document. */
export function pathOf(place: DocumentPlace): DocumentPath {
  const keys: (string | number)[] = [];
  for (let at: DocumentPlace = place; at.parent !== undefined; at = at.parent) {
    keys.push(at.key);
  }
  return keys.reverse();
}
