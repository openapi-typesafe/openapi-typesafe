import {
  type AliasTarget,
  aliasTargets,
  type DocumentPath,
  type DocumentPlace,
  type DocumentString,
  type PlacedValue,
  pathOf,
  placeBelow,
  placedValue,
  type Span,
  TOP_PLACE,
  type TreeList,
  type TreeNode,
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
 * same node read at two places of one class gives the same findings. A reader names one of a
 * few classes (the key of a command, of a variable map, or none), so the work stays linear. The
 * walk gives each place a scope made from its parent's and its own key (`below`), so a class
 * costs the same at any depth.
 */
export interface AliasUseClasses<Scope> {
  readonly top: Scope;
  readonly below: (scope: Scope, key: string | number) => Scope;
  readonly nameOf: (scope: Scope) => string;
}

/** The use class of a whole key path, for a reader that holds a path and not a walk. */
export const useClassAt = <Scope>(classes: AliasUseClasses<Scope>, path: DocumentPath): string =>
  classes.nameOf(path.reduce<Scope>((scope, key) => classes.below(scope, key), classes.top));

/**
 * A value that holds no string: an empty list or map, `null`, an empty value (`entrypoint:`). A
 * key set to one is still set: Compose `entrypoint: []` clears the entrypoint a merge key gives.
 */
export interface DocumentEmptyValue extends Span, PlacedValue {
  readonly kind: "empty";
}

/**
 * A YAML alias whose node an earlier place of the same use class gives already. Its values are
 * not given again: each node is read once per class, so the work is linear in the text and the
 * aliases, also for anchors that use each other (ADR-048). A reader that needs the node at this
 * place (a container that merges a map) refers to the values where they are given.
 */
export interface DocumentAliasUse extends Span, PlacedValue {
  readonly kind: "alias";
  /** Where the node is written. */
  readonly anchor: DocumentPath;
  /** Where the values of the node are given for this class: where it is written, or an alias. */
  readonly given: DocumentPath;
}

/** A list that refers to a node the reader cannot find: another file may hold it. */
export interface DocumentUnreadReference extends Span, PlacedValue {
  readonly kind: "unread-reference";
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

/** A node the walk still has to read, with its place and the use class scope of the place. */
interface Visit<Scope> {
  readonly node: TreeNode;
  readonly place: DocumentPlace;
  readonly scope: Scope;
}

/** How a walk follows aliases: their targets, their classes, and where nodes are given. */
interface ValueWalk<Scope> {
  readonly targetOf: AliasTarget;
  readonly referenceOf: ListReference;
  readonly classes: AliasUseClasses<Scope>;
  /** Where each anchored node is written. */
  readonly written: Map<TreeNode, DocumentPlace>;
  /** Where the values of each node are given, by use class. */
  readonly given: Map<TreeNode, Map<string, DocumentPlace>>;
}

/** Notes where an anchored node is given: the first time the walk meets it, where it is written. */
function noteWritten<Scope>({ node, place, scope }: Visit<Scope>, walk: ValueWalk<Scope>): void {
  if (node.kind !== "other" && node.anchor !== undefined && !walk.written.has(node)) {
    walk.written.set(node, place);
    // A reference can use the node before it is written (GitLab): keep where it gave it.
    const given = walk.given.get(node) ?? new Map<string, DocumentPlace>();
    const useClass = walk.classes.nameOf(scope);
    walk.given.set(node, given.has(useClass) ? given : given.set(useClass, place));
  }
}

/** What reading one node gives: its value, or the nodes below it to read in order. */
type Step<Scope> = DocumentValue | readonly Visit<Scope>[];

/**
 * What a use of a node gives (an alias, a list reference): the node to read the first time a
 * class uses it, else a reference to where its values are given.
 */
function useValues<Scope>(
  use: Span,
  target: TreeNode,
  visit: Visit<Scope>,
  walk: ValueWalk<Scope>,
) {
  const useClass = walk.classes.nameOf(visit.scope);
  const given = walk.given.get(target) ?? new Map<string, DocumentPlace>();
  const earlier = given.get(useClass);
  if (earlier === undefined) {
    walk.given.set(target, given.set(useClass, visit.place));
    return [{ ...visit, node: target }];
  }
  const anchor = pathOf(walk.written.get(target) ?? earlier);
  const { start, end } = use;
  const alias = { kind: "alias", start, end, anchor, given: pathOf(earlier) } as const;
  return placedValue(alias, visit.place);
}

/** The nodes below a list or map, each with its place and scope. */
function visitsBelow<Scope>(visit: Visit<Scope>, walk: ValueWalk<Scope>): Visit<Scope>[] {
  const { node, place, scope } = visit;
  const entries: [TreeNode, string | number][] =
    node.kind === "list"
      ? node.items.map((item, index) => [item, index])
      : node.kind === "map"
        ? textEntries(node).map(({ key, value }) => [value, key.value])
        : [];
  return entries.map(([below, key]) => ({
    node: below,
    place: placeBelow(place, key),
    scope: walk.classes.below(scope, key),
  }));
}

/** Reads one node of the walk; aliases and references give the node they use (`useValues`). */
function stepOf<Scope>(visit: Visit<Scope>, walk: ValueWalk<Scope>): Step<Scope> {
  const { node, place } = visit;
  const empty = (): DocumentEmptyValue => placedValue({ kind: "empty", ...spanOf(node) }, place);
  if (node.kind === "other") {
    const target = node.alias === undefined ? undefined : walk.targetOf(node);
    return target === undefined ? empty() : useValues(node, target, visit, walk);
  }
  const reference = node.kind === "list" ? walk.referenceOf(node) : undefined;
  if (reference !== undefined) {
    return reference.node === undefined
      ? placedValue({ kind: "unread-reference", ...spanOf(node) }, place)
      : useValues(node, reference.node, visit, walk);
  }
  noteWritten(visit, walk);
  if (node.kind === "scalar") {
    return placedValue(node, place);
  }
  const below = visitsBelow(visit, walk);
  return below.length === 0 ? empty() : below;
}

const spanOf = ({ start, end }: Span): Span => ({ start, end });

const isVisits = <Scope>(step: Step<Scope>): step is readonly Visit<Scope>[] => Array.isArray(step);

/** Pushes the nodes last first, so the first is read next, in document order. */
function pushInOrder<Scope>(pending: Visit<Scope>[], below: readonly Visit<Scope>[]): void {
  for (let index = below.length - 1; index >= 0; index -= 1) {
    pending.push(below[index] as Visit<Scope>);
  }
}

/**
 * The string and empty values of a document in document order; none below a key that is not
 * text. An alias gives the values of the node it uses at its own path, with the offsets where
 * they are written, once per use class. The walk keeps its own stack, as a chain of aliases or
 * references can be deeper than the call stack.
 */
function valuesBelow<Scope>(document: TreeNode, walk: ValueWalk<Scope>): DocumentValue[] {
  const values: DocumentValue[] = [];
  const pending: Visit<Scope>[] = [{ node: document, place: TOP_PLACE, scope: walk.classes.top }];
  for (let visit = pending.pop(); visit !== undefined; visit = pending.pop()) {
    const step = stepOf(visit, walk);
    if (isVisits(step)) {
      pushInOrder(pending, step);
    } else {
      values.push(step);
    }
  }
  return values;
}

/** A walk of `document` that follows its aliases (`aliasTargets`) with `classes`. */
const valueWalk = <Scope>(
  targetOf: AliasTarget,
  classes: AliasUseClasses<Scope>,
  referenceOf: ListReference = NO_REFERENCES,
): ValueWalk<Scope> => ({ targetOf, referenceOf, classes, written: new Map(), given: new Map() });

const NO_ALIASES: AliasTarget = () => undefined;
const NO_REFERENCES: ListReference = () => undefined;
const ONE_CLASS: AliasUseClasses<undefined> = {
  top: undefined,
  below: () => undefined,
  nameOf: () => "",
};

/** Every string value of the documents (not the keys), with its key path, in document order. */
export function documentStrings(documents: readonly TreeNode[]): DocumentString[] {
  return documents
    .flatMap((document) => valuesBelow(document, valueWalk(NO_ALIASES, ONE_CLASS)))
    .filter(isDocumentString);
}

/**
 * Every string and empty value of the documents where it is used: where it is written, and at
 * the first alias of each use class that uses it (`script: [*gen_scripts]`), with the same
 * offsets; a later alias of a class is a `DocumentAliasUse`.
 */
export function usedDocumentValues<Scope>(
  documents: readonly TreeNode[],
  classes: AliasUseClasses<Scope>,
  references?: DocumentReferences,
): DocumentValue[] {
  return documents.flatMap((document) =>
    valuesBelow(document, valueWalk(aliasTargets(document), classes, references?.(document))),
  );
}

/** Every string value of the documents where it is used (`usedDocumentValues`). */
export function usedDocumentStrings<Scope>(
  documents: readonly TreeNode[],
  classes: AliasUseClasses<Scope>,
): DocumentString[] {
  return usedDocumentValues(documents, classes).filter(isDocumentString);
}

/**
 * The key a value belongs to: the last key of its path, past list indexes, so the items of a list
 * (also of a nested list) belong to the key that holds the list.
 */
export function ownerKey(path: DocumentPath): string | undefined {
  return path.findLast((part): part is string => typeof part === "string");
}

/** The key a value belongs to (`ownerKey`), from its place: the same cost at any depth. */
export const ownerKeyOf = (value: PlacedValue): string | undefined => value.place.owner;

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
