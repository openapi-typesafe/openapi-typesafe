import {
  type AliasTarget,
  aliasTargets,
  type DocumentPath,
  type DocumentString,
  type Span,
  type TreeList,
  type TreeMap,
  type TreeNode,
  type TreeScalar,
  textEntries,
} from "./config-tree.js";
import { type FileMigration, unchanged } from "./migration-findings.js";
import { mayNameGenerator } from "./package-names.js";
import { columnAt, lineAt } from "./text-lines.js";

// The tree of a config is defined in config-tree.ts; its values where they are used are here.
export * from "./config-tree.js";
/**
 * What a list that refers to a node gives (a GitLab `!reference [.job, script]`): the node, or
 * none when the reader cannot find it; undefined for a list that refers to nothing.
 */
export type ListReference = (list: TreeList) => { readonly node: TreeNode | undefined } | undefined;
/** The list references of each document of a file kind. */
export type DocumentReferences = (document: TreeNode) => ListReference;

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

/** A list that refers to a node the reader cannot find: another file may hold it. */
export interface DocumentUnreadReference extends Span {
  readonly kind: "unread-reference";
  readonly path: DocumentPath;
}

/** A value of a document with its key path: a string, none, an alias, an unread reference. */
export type DocumentValue =
  | DocumentString
  | DocumentEmptyValue
  | DocumentAliasUse
  | DocumentUnreadReference;

export const isDocumentString = (value: DocumentValue): value is DocumentString =>
  value.kind === "scalar";

export const isAliasUse = (value: DocumentValue): value is DocumentAliasUse =>
  value.kind === "alias";

/** How a walk follows aliases: their targets, their classes, and where nodes are given. */
interface ValueWalk {
  readonly targetOf: AliasTarget;
  readonly referenceOf: ListReference;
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
    // A reference can use the node before it is written (GitLab): keep where it gave it.
    const given = walk.given.get(node) ?? new Map<string, DocumentPath>();
    walk.given.set(
      node,
      given.has(walk.classOf(path)) ? given : given.set(walk.classOf(path), path),
    );
  }
}

/** A node the walk still has to read, with the key path it is read at. */
type Visit = readonly [node: TreeNode, path: DocumentPath];

/**
 * What a use of a node gives (an alias, a list reference): the node to read the first time a
 * class uses it, else a reference to where its values are given.
 */
function useValues(use: Span, target: TreeNode, path: DocumentPath, walk: ValueWalk): Step {
  const useClass = walk.classOf(path);
  const given = walk.given.get(target) ?? new Map<string, DocumentPath>();
  const earlier = given.get(useClass);
  if (earlier !== undefined) {
    const anchor = walk.written.get(target) ?? earlier;
    return { kind: "alias", path, start: use.start, end: use.end, anchor, given: earlier };
  }
  walk.given.set(target, given.set(useClass, path));
  return [[target, path]];
}

/** What reading one node gives: its value, or the nodes below it to read in order. */
type Step = DocumentValue | readonly Visit[];

const isVisits = (step: Step): step is readonly Visit[] => Array.isArray(step);

/** Pushes the nodes last first, so the first is read next, in document order. */
function pushInOrder(pending: Visit[], below: readonly Visit[]): void {
  for (let index = below.length - 1; index >= 0; index -= 1) {
    pending.push(below[index] as Visit);
  }
}

/** Reads one node of the walk; aliases and references give the node they use (`useValues`). */
function stepOf(node: TreeNode, path: DocumentPath, walk: ValueWalk): Step {
  const empty: DocumentEmptyValue = { kind: "empty", path, start: node.start, end: node.end };
  if (node.kind === "other") {
    const target = node.alias === undefined ? undefined : walk.targetOf(node);
    return target === undefined ? empty : useValues(node, target, path, walk);
  }
  const reference = node.kind === "list" ? walk.referenceOf(node) : undefined;
  if (reference !== undefined) {
    const { start, end } = node;
    return reference.node === undefined
      ? { kind: "unread-reference", path, start, end }
      : useValues(node, reference.node, path, walk);
  }
  noteWritten(node, path, walk);
  if (node.kind === "scalar") {
    return { ...node, path };
  }
  const below: Visit[] =
    node.kind === "list"
      ? node.items.map((item, index) => [item, [...path, index]])
      : textEntries(node).map(({ key, value }) => [value, [...path, key.value]]);
  return below.length === 0 ? empty : below;
}

/**
 * The string and empty values below `node` in document order; none below a key that is not
 * text. An alias gives the values of the node it uses at its own path, with the offsets where
 * they are written, once per use class. The walk keeps its own stack, as a chain of aliases or
 * references can be deeper than the call stack.
 */
function valuesBelow(node: TreeNode, path: DocumentPath, walk: ValueWalk): DocumentValue[] {
  const values: DocumentValue[] = [];
  const pending: Visit[] = [[node, path]];
  for (let visit = pending.pop(); visit !== undefined; visit = pending.pop()) {
    const step = stepOf(visit[0], visit[1], walk);
    if (isVisits(step)) {
      pushInOrder(pending, step);
    } else {
      values.push(step);
    }
  }
  return values;
}

/** A walk of `document` that follows its aliases (`aliasTargets`) with `classOf`. */
const valueWalk = (
  targetOf: AliasTarget,
  classOf: AliasUseClass,
  referenceOf: ListReference = NO_REFERENCES,
): ValueWalk => ({
  targetOf,
  referenceOf,
  classOf,
  written: new Map(),
  given: new Map(),
});

const NO_ALIASES: AliasTarget = () => undefined;
const NO_REFERENCES: ListReference = () => undefined;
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
  references?: DocumentReferences,
): DocumentValue[] {
  return documents.flatMap((document) =>
    valuesBelow(document, [], valueWalk(aliasTargets(document), classOf, references?.(document))),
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
