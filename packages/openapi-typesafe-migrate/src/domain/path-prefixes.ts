import { type DocumentPath, type DocumentPlace, placeLookup } from "./config-tree.js";

/**
 * Entries keyed by a document key path, looked up along the prefixes of another path: what a
 * value inherits from the maps above it (a `shell`, a `working-directory`, variable groups). A
 * lookup walks the path once from the top, so it costs the depth of the path, not its square.
 */

interface PrefixNode<T> {
  readonly entries: T[];
  readonly below: Map<string | number, PrefixNode<T>>;
}

export interface PathPrefixes<T> {
  /**
   * The entries at the path of `place` and at each prefix of it, from the top, in the order
   * added. A place is looked up once by its parents, so it costs the entries it gets.
   */
  readonly alongPlace: (place: DocumentPlace) => T[];
  /**
   * The last entry added at the longest prefix of the path of `place` above it, by its parents:
   * each place is looked up once, so the values of a deep chain cost no square work.
   */
  readonly nearestAbove: (place: DocumentPlace) => { readonly entry: T } | undefined;
}

/** The prefix nodes with entries at a place and above it, the nearest first. */
interface HeldNodes<T> {
  readonly node: PrefixNode<T>;
  readonly above: HeldNodes<T> | undefined;
}

/** What a place finds: its prefix node, if the entries have one, and the nodes that hold it. */
interface PlaceLookup<T> {
  readonly node: PrefixNode<T> | undefined;
  readonly held: HeldNodes<T> | undefined;
}

const emptyNode = <T>(): PrefixNode<T> => ({ entries: [], below: new Map() });

/**
 * The lookup of a place: its prefix node, and that node on top of the nodes above when it holds
 * entries.
 */
function lookUpAt<T>(
  node: PrefixNode<T> | undefined,
  above: HeldNodes<T> | undefined,
): PlaceLookup<T> {
  const isHolding = node !== undefined && node.entries.length > 0;
  return { node, held: isHolding ? { node, above } : above };
}

/** The entries of held nodes, from the top. */
function heldEntries<T>(held: HeldNodes<T> | undefined): T[] {
  const nodes: PrefixNode<T>[] = [];
  for (let at = held; at !== undefined; at = at.above) {
    nodes.push(at.node);
  }
  return nodes.reverse().flatMap((node) => node.entries);
}

/** The entries of `pairs`, each at its path, in the order given. */
export function pathPrefixes<T>(pairs: Iterable<readonly [DocumentPath, T]>): PathPrefixes<T> {
  const top = emptyNode<T>();
  for (const [path, entry] of pairs) {
    let node = top;
    for (const key of path) {
      const next = node.below.get(key) ?? emptyNode<T>();
      node.below.set(key, next);
      node = next;
    }
    node.entries.push(entry);
  }
  const lookUp = placeLookup<PlaceLookup<T>>(lookUpAt(top, undefined), (above, place) =>
    lookUpAt(above.node?.below.get(place.key), above.held),
  );
  // An entry may be undefined itself (a working directory known only to the run): a held node
  // always has one, so its last entry is the answer whatever its value.
  const nearestAt = (place: DocumentPlace) => {
    const held = lookUp(place).held;
    return held === undefined ? undefined : { entry: held.node.entries.at(-1) as T };
  };
  return {
    nearestAbove: (place) => (place.parent === undefined ? undefined : nearestAt(place.parent)),
    alongPlace: (place) => heldEntries(lookUp(place).held),
  };
}
