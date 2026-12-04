import { type FileMigration, unchanged } from "./migration-findings.js";
import { mayNameGenerator } from "./package-names.js";
import { columnAt, lineAt } from "./text-lines.js";

/**
 * A JSON, JSONC or YAML config as a parser adapter reads it: a tree per document with the offsets
 * of its nodes in the text, so a migration replaces one key, value or word and keeps the rest of
 * the file byte for byte (comments, formatting, number literals, key order, duplicate keys).
 * Migrations that look for values by key path read the string values of the tree.
 */

interface Span {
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

const NO_ALIASES: AliasTarget = () => undefined;

/**
 * A value that holds no string: an empty list or map, `null`, an empty value (`entrypoint:`). A
 * key set to one is still set: Compose `entrypoint: []` clears the entrypoint a merge key gives.
 */
export interface DocumentEmptyValue extends Span {
  readonly kind: "empty";
  readonly path: DocumentPath;
}

/** A value of a document with its key path: a string, or a value that holds none. */
export type DocumentValue = DocumentString | DocumentEmptyValue;

export const isDocumentString = (value: DocumentValue): value is DocumentString =>
  value.kind === "scalar";

/**
 * The string and empty values below `node` in document order; none below a key that is not
 * text. An alias gives the values of the node it uses at its own path, with the offsets where
 * they are written.
 */
function valuesBelow(node: TreeNode, path: DocumentPath, targetOf: AliasTarget): DocumentValue[] {
  const empty: DocumentEmptyValue = { kind: "empty", path, start: node.start, end: node.end };
  switch (node.kind) {
    case "scalar":
      return [{ ...node, path }];
    case "list":
      return node.items.length === 0
        ? [empty]
        : node.items.flatMap((item, index) => valuesBelow(item, [...path, index], targetOf));
    case "map":
      return node.entries.length === 0
        ? [empty]
        : textEntries(node).flatMap(({ key, value }) =>
            valuesBelow(value, [...path, key.value], targetOf),
          );
    default: {
      const target = targetOf(node);
      return target === undefined ? [empty] : valuesBelow(target, path, targetOf);
    }
  }
}

/** Every string value of the documents (not the keys), with its key path, in document order. */
export function documentStrings(documents: readonly TreeNode[]): DocumentString[] {
  return documents
    .flatMap((document) => valuesBelow(document, [], NO_ALIASES))
    .filter(isDocumentString);
}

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
 * Every string and empty value of the documents where it is used: once where it is written, and
 * again at the path of each alias that uses it (`script: [*gen_scripts]`), with the same offsets.
 */
export function usedDocumentValues(documents: readonly TreeNode[]): DocumentValue[] {
  return documents.flatMap((document) => valuesBelow(document, [], aliasTargets(document)));
}

/** Every string value of the documents where it is used (`usedDocumentValues`). */
export function usedDocumentStrings(documents: readonly TreeNode[]): DocumentString[] {
  return usedDocumentValues(documents).filter(isDocumentString);
}

/**
 * The key a value belongs to: the last key of its path, past list indexes, so the items of a list
 * (also of a nested list) belong to the key that holds the list.
 */
export function ownerKey(path: DocumentPath): string | undefined {
  return path.findLast((part): part is string => typeof part === "string");
}

/**
 * The migration of a config that the parser could not read. A broken config that names no
 * original package is not this migration's concern; one that may name one, also with an escape
 * that the parser would decode (`openapi-\x74ypescript`), is left to the user, with the place
 * where it stops being valid.
 */
export function unreadableConfig(text: string, offset: number | undefined): FileMigration {
  if (!mayNameGenerator(text)) {
    return unchanged(text);
  }
  const position =
    offset === undefined
      ? undefined
      : { line: lineAt(text, offset), column: columnAt(text, offset) };
  return { ...unchanged(text), manualSteps: [{ kind: "config-unreadable", position }] };
}
