import {
  type DocumentAliasUse,
  type DocumentPath,
  type DocumentPlace,
  type DocumentString,
  type DocumentValue,
  isAliasUse,
  isDocumentString,
  keyAbove,
  ownerKey,
} from "./config-documents.js";
import { appendAll } from "./list-append.js";

/**
 * The values of the keys that pair in a container's map (yaml-container-keys.ts), read from the
 * values of a YAML file in the order of the text: each value of a paired key, with its strings,
 * and each merge of an anchored map. An alias whose node an earlier place gives is a reference
 * to the strings given there (config-documents.ts, ADR-048), never a copy.
 */

/** The key of an entrypoint, and the keys of its arguments in the same map, the first one used. */
export const ARGUMENT_KEYS: ReadonlyMap<string, readonly string[]> = new Map([
  ["entrypoint", ["command", "args"]],
  ["command", ["args"]],
]);
export const PAIRED_KEYS: ReadonlySet<string> = new Set([
  ...ARGUMENT_KEYS.keys(),
  ...[...ARGUMENT_KEYS.values()].flat(),
]);
/** The key of a YAML merge: its alias or list of aliases adds the entries of their maps. */
const MERGE_KEY = "<<";

/** One value of a paired key: its strings (one scalar, the items of one list, or none). */
export interface KeyValue {
  readonly map: string;
  readonly key: string;
  readonly strings: DocumentString[];
  /** Whether a merge key gives the value, which a key of the map itself overrides. */
  readonly isMerged: boolean;
}

const isItemPath = (path: DocumentPath): boolean => typeof path.at(-1) === "number";

const isItemPlace = (place: DocumentPlace): boolean => typeof place.key === "number";

export const isItem = (string: DocumentString): boolean => isItemPlace(string.place);

/** Whether a value is an item of a container's list, which the container commands read. */
export const isContainerListItem = (string: DocumentString): boolean =>
  isItem(string) && PAIRED_KEYS.has(String(keyAbove(string.place, 1)));

export const isList = (value: KeyValue): boolean =>
  value.strings[0] !== undefined && isItem(value.strings[0]);

/**
 * The map that holds a value, as text: a value that a merge key gives (`<<: *gen`, `<<: [*a,
 * *b]`) belongs to the map that merges it.
 */
function mapOf(value: Pick<DocumentValue, "path">): {
  readonly map: string;
  readonly isMerged: boolean;
} {
  const path = value.path.slice(0, isItemPath(value.path) ? -2 : -1);
  let isMerged = false;
  for (;;) {
    if (path.at(-1) === MERGE_KEY) {
      path.pop();
    } else if (typeof path.at(-1) === "number" && path.at(-2) === MERGE_KEY) {
      path.splice(-2);
    } else {
      return { map: JSON.stringify(path), isMerged };
    }
    isMerged = true;
  }
}

/**
 * The list a paired value is being read into: its path, the index of its last item, and its
 * value. An item continues it when its index grows; an alias item adds the strings it is given.
 */
interface ListCursor {
  readonly list: string;
  readonly index: number;
  readonly value: KeyValue;
}

/** Whether an item at `path` continues the list of `cursor`. */
function continues(cursor: ListCursor | undefined, path: DocumentPath): cursor is ListCursor {
  return (
    cursor !== undefined &&
    isItemPath(path) &&
    cursor.list === JSON.stringify(path.slice(0, -1)) &&
    Number(path.at(-1)) > cursor.index
  );
}

/** The cursor after an item at `path` of `value`, or none for a value that is no list item. */
const cursorAt = (path: DocumentPath, value: KeyValue): ListCursor | undefined =>
  isItemPath(path)
    ? { list: JSON.stringify(path.slice(0, -1)), index: Number(path.at(-1)), value }
    : undefined;

/** Whether a value is the whole value of a paired key, or one item of its list. */
function isPairedPlace(place: DocumentPlace): boolean {
  const key = place.owner ?? "";
  const isValue = keyAbove(place, isItemPlace(place) ? 1 : 0) === key;
  return PAIRED_KEYS.has(key) && isValue;
}

/** Whether a value is a paired one: an empty item (`[null]`) holds no word, but an empty value
 * of the key itself still sets it. */
const isPairedValue = (value: DocumentValue): boolean =>
  !isAliasUse(value) &&
  isPairedPlace(value.place) &&
  (isDocumentString(value) || !isItemPlace(value.place));

/** Whether an alias is a merge key's (`<<: *base`, `<<: [*a, *b]`). */
const isMergeAlias = ({ path }: DocumentAliasUse): boolean =>
  path.at(-1) === MERGE_KEY || (typeof path.at(-1) === "number" && path.at(-2) === MERGE_KEY);

/**
 * A merge of an anchored map whose keys an earlier place gives (config-documents.ts): the map
 * that merges gets the paired values of the anchor's map, as references, not copies.
 */
export interface MergeUse {
  readonly kind: "merge";
  readonly map: string;
  readonly anchor: string;
}

/** The paired values and merges of the text, in its order. */
export type KeyEvent = KeyValue | MergeUse;

/** The strings of the paired values by their path, and by the path of the list that holds them. */
type GivenStrings = Map<string, DocumentString[]>;

function noteGiven(given: GivenStrings, string: DocumentString): void {
  const paths = isItem(string) ? [string.path, string.path.slice(0, -1)] : [string.path];
  for (const key of paths.map((path) => JSON.stringify(path))) {
    const strings = given.get(key);
    if (strings === undefined) {
      given.set(key, [string]);
    } else {
      strings.push(string);
    }
  }
}

/**
 * The event of an alias whose values an earlier place gives: a merge, or the value of a paired
 * key (`entrypoint: *gen`), whose strings are those where they are given. An alias item of a
 * paired list (`entrypoint: [*gen, x]`) is read with the list (`keyEvents`).
 */
function aliasEvent(alias: DocumentAliasUse, given: GivenStrings): KeyEvent | undefined {
  if (isMergeAlias(alias)) {
    // The merged map is the one that holds the merge key: past it, as a value below it would be.
    const { map } = mapOf({ path: [...alias.path, MERGE_KEY] });
    return { kind: "merge", map, anchor: JSON.stringify(alias.anchor) };
  }
  if (!isPairedPlace(alias.place) || isItemPlace(alias.place)) {
    return undefined;
  }
  const strings = given.get(JSON.stringify(alias.given)) ?? [];
  return { ...mapOf(alias), key: alias.place.owner as string, strings };
}

/** The strings of a paired value, or of an alias item of a paired list, at `path`. */
interface PairedItem {
  readonly path: DocumentPath;
  readonly strings: readonly DocumentString[];
}

/** A value or an alias item of a paired list, with its strings; undefined for anything else. */
function pairedItem(value: DocumentValue, given: GivenStrings): PairedItem | undefined {
  if (isAliasUse(value)) {
    const isItemAlias = isItemPlace(value.place) && isPairedPlace(value.place);
    const strings = isItemAlias ? given.get(JSON.stringify(value.given)) : undefined;
    return strings === undefined ? undefined : { path: value.path, strings };
  }
  return isPairedValue(value)
    ? { path: value.path, strings: isDocumentString(value) ? [value] : [] }
    : undefined;
}

/**
 * The values of the paired keys, in the order of the text, also where an alias gives them again.
 * A stream of documents repeats a path, so a scalar, or a list item whose index does not grow,
 * starts another value. An empty value (`entrypoint: []`) is a value with no strings.
 */
export function keyEvents(values: readonly DocumentValue[]): KeyEvent[] {
  const found: KeyEvent[] = [];
  const given: GivenStrings = new Map();
  let cursor: ListCursor | undefined;
  for (const value of values) {
    const item = pairedItem(value, given);
    if (item === undefined) {
      const event = isAliasUse(value) ? aliasEvent(value, given) : undefined;
      appendAll(found, event === undefined ? [] : [event]);
      continue;
    }
    // The strings an alias item is given are noted where they are written already.
    for (const string of isAliasUse(value) ? [] : item.strings) {
      noteGiven(given, string);
    }
    if (continues(cursor, item.path) && cursor.value === found.at(-1)) {
      appendAll(cursor.value.strings, item.strings);
      cursor = cursorAt(item.path, cursor.value);
      continue;
    }
    const key = ownerKey(item.path) as string;
    const keyValue: KeyValue = { ...mapOf(item), key, strings: [...item.strings] };
    found.push(keyValue);
    cursor = cursorAt(item.path, keyValue);
  }
  return found;
}

export const isKeyValue = (event: KeyEvent | undefined): event is KeyValue =>
  event !== undefined && !("kind" in event);
