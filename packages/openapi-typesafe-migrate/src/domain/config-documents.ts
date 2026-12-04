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

/**
 * What the place of an alias makes of the node it uses, as the reader of a file sees it: the
 * same node read at two places of one class gives the same findings. A reader returns one of a
 * few classes (the key of a command, of a variable map, or none), so the work stays linear.
 */
export type AliasUseClass = (path: DocumentPath) => string;

/**
 * A value that holds no string: an empty list or map, `null`, an empty value (`entrypoint:`). A
 * key set to one is still set: Compose `entrypoint: []` clears the entrypoint a merge key gives.
 */
export interface DocumentEmptyValue extends Span {
  readonly kind: "empty";
  readonly path: DocumentPath;
}

/**
 * A YAML alias whose node an earlier place of the same use class gives already. Its values are
 * not given again: each node is read once per class, so the work is linear in the text and the
 * aliases, also for anchors that use each other (ADR-048). A reader that needs the node at this
 * place (a container that merges a map) refers to the values where they are given.
 */
export interface DocumentAliasUse extends Span {
  readonly kind: "alias";
  readonly path: DocumentPath;
  /** Where the node is written. */
  readonly anchor: DocumentPath;
  /** Where the values of the node are given for this class: where it is written, or an alias. */
  readonly given: DocumentPath;
}

/** A value of a document with its key path: a string, a value that holds none, an alias. */
export type DocumentValue = DocumentString | DocumentEmptyValue | DocumentAliasUse;

export const isDocumentString = (value: DocumentValue): value is DocumentString =>
  value.kind === "scalar";

export const isAliasUse = (value: DocumentValue): value is DocumentAliasUse =>
  value.kind === "alias";

/** How a walk follows aliases: their targets, their classes, and where nodes are given. */
interface ValueWalk {
  readonly targetOf: AliasTarget;
  readonly classOf: AliasUseClass;
  /** Where each anchored node is written. */
  readonly written: Map<TreeNode, DocumentPath>;
  /** Where the values of each node are given, by use class. */
  readonly given: Map<TreeNode, Map<string, DocumentPath>>;
}

/** Notes where an anchored node is given: the first time the walk meets it, where it is written. */
function noteWritten(node: TreeMap | TreeList | TreeScalar, path: DocumentPath, walk: ValueWalk) {
  if (node.anchor !== undefined && !walk.written.has(node)) {
    walk.written.set(node, path);
    walk.given.set(node, new Map([[walk.classOf(path), path]]));
  }
}

/** The values an alias gives: its node's the first time a class uses it, else a reference. */
function aliasValues(alias: TreeOther, path: DocumentPath, walk: ValueWalk): DocumentValue[] {
  const target = walk.targetOf(alias);
  if (target === undefined) {
    return [{ kind: "empty", path, start: alias.start, end: alias.end }];
  }
  const useClass = walk.classOf(path);
  const given = walk.given.get(target) ?? new Map<string, DocumentPath>();
  const earlier = given.get(useClass);
  if (earlier !== undefined) {
    const anchor = walk.written.get(target) ?? earlier;
    return [{ kind: "alias", path, start: alias.start, end: alias.end, anchor, given: earlier }];
  }
  walk.given.set(target, given.set(useClass, path));
  return valuesBelow(target, path, walk);
}

/**
 * The string and empty values below `node` in document order; none below a key that is not
 * text. An alias gives the values of the node it uses at its own path, with the offsets where
 * they are written, once per use class (`aliasValues`).
 */
function valuesBelow(node: TreeNode, path: DocumentPath, walk: ValueWalk): DocumentValue[] {
  const empty: DocumentEmptyValue = { kind: "empty", path, start: node.start, end: node.end };
  if (node.kind === "other") {
    return node.alias === undefined ? [empty] : aliasValues(node, path, walk);
  }
  noteWritten(node, path, walk);
  if (node.kind === "scalar") {
    return [{ ...node, path }];
  }
  if (node.kind === "list") {
    return node.items.length === 0
      ? [empty]
      : node.items.flatMap((item, index) => valuesBelow(item, [...path, index], walk));
  }
  return node.entries.length === 0
    ? [empty]
    : textEntries(node).flatMap(({ key, value }) => valuesBelow(value, [...path, key.value], walk));
}

/** A walk of `document` that follows its aliases (`aliasTargets`) with `classOf`. */
const valueWalk = (targetOf: AliasTarget, classOf: AliasUseClass): ValueWalk => ({
  targetOf,
  classOf,
  written: new Map(),
  given: new Map(),
});

const NO_ALIASES: AliasTarget = () => undefined;
const ONE_CLASS: AliasUseClass = () => "";

/** Every string value of the documents (not the keys), with its key path, in document order. */
export function documentStrings(documents: readonly TreeNode[]): DocumentString[] {
  return documents
    .flatMap((document) => valuesBelow(document, [], valueWalk(NO_ALIASES, ONE_CLASS)))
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
 * Every string and empty value of the documents where it is used: where it is written, and at
 * the first alias of each use class that uses it (`script: [*gen_scripts]`), with the same
 * offsets; a later alias of a class is a `DocumentAliasUse`.
 */
export function usedDocumentValues(
  documents: readonly TreeNode[],
  classOf: AliasUseClass,
): DocumentValue[] {
  return documents.flatMap((document) =>
    valuesBelow(document, [], valueWalk(aliasTargets(document), classOf)),
  );
}

/** Every string value of the documents where it is used (`usedDocumentValues`). */
export function usedDocumentStrings(
  documents: readonly TreeNode[],
  classOf: AliasUseClass,
): DocumentString[] {
  return usedDocumentValues(documents, classOf).filter(isDocumentString);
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
