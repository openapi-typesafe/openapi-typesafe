import {
  type AliasTarget,
  aliasTargets,
  type DocumentPath,
  type DocumentString,
  type Span,
  type TreeList,
  type TreeMap,
  type TreeNode,
  type TreeOther,
  type TreeScalar,
  textEntries,
} from "./config-tree.js";
import { type FileMigration, unchanged } from "./migration-findings.js";
import { mayNameGenerator } from "./package-names.js";
import { columnAt, lineAt } from "./text-lines.js";

// The tree of a config is defined in config-tree.ts; its values where they are used are here.
export * from "./config-tree.js";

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
