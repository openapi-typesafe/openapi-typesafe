import {
  type DocumentReferences,
  type DocumentUnreadReference,
  type DocumentValue,
  isMap,
  ownerKey,
  type TreeMap,
  type TreeNode,
  textEntries,
} from "./config-documents.js";
import type { ManualStep } from "./migration-findings.js";

/**
 * GitLab CI `!reference [.job, script]`: the node at that key path of the file, used in place of
 * the list (ADR-048, step 3 review round 7). It is read as an alias is: its values are read at
 * the place of the reference with the class of that place, so a reference in a command list runs
 * the referenced values as commands, whatever key holds them. A path whose node is not in the
 * file (an included file may hold it, or no file) is an unread reference: in a command list it
 * gets a step (yaml-migration.ts).
 */

export const REFERENCE_TAG = "!reference";

/** The last value of each key of a map: YAML loaders keep the last of a key written twice. */
type KeyIndex = ReadonlyMap<string, TreeNode>;

/**
 * The node at a key path from the top of the document, or undefined where a key is missing. The
 * maps on the path are indexed once each, so a file of many references is read in linear time.
 */
function nodeAt(
  document: TreeNode,
  keys: readonly (string | undefined)[],
  indexOf: (map: TreeMap) => KeyIndex,
): TreeNode | undefined {
  let node: TreeNode | undefined = document;
  for (const key of keys) {
    node = key !== undefined && isMap(node) ? indexOf(node).get(key) : undefined;
  }
  return node;
}

/** An index of each map's keys, built the first time a reference walks through the map. */
function keyIndexes(): (map: TreeMap) => KeyIndex {
  const indexes = new Map<TreeMap, KeyIndex>();
  return (map) => {
    const index =
      indexes.get(map) ?? new Map(textEntries(map).map(({ key, value }) => [key.value, value]));
    indexes.set(map, index);
    return index;
  };
}

/** The references of a GitLab CI file: lists tagged `!reference` whose items are plain keys. */
export const GITLAB_REFERENCES: DocumentReferences = (document) => {
  const indexOf = keyIndexes();
  return (list) => {
    if (list.tag !== REFERENCE_TAG) {
      return undefined;
    }
    const keys = list.items.map((item) => (item.kind === "scalar" ? item.value : undefined));
    return { node: keys.length === 0 ? undefined : nodeAt(document, keys, indexOf) };
  };
};

const isUnreadReference = (value: DocumentValue): value is DocumentUnreadReference =>
  value.kind === "unread-reference";

/** What a file's commands are read with: its text, its command keys, its places. */
interface ReferencePlace {
  readonly text: string;
  readonly commandKeys: ReadonlySet<string>;
  readonly locate: (offset: number) => string;
}

/** The steps of the unread references in the command lists of a file, one per reference. */
export function unreadReferenceSteps(
  values: readonly DocumentValue[],
  { text, commandKeys, locate }: ReferencePlace,
): ManualStep[] {
  return values
    .filter(isUnreadReference)
    .filter((value) => commandKeys.has(ownerKey(value.path) ?? ""))
    .map((value) => ({
      kind: "reference-not-read",
      location: locate(value.start),
      reference: `${REFERENCE_TAG} ${text.slice(value.start, value.end)}`,
    }));
}
