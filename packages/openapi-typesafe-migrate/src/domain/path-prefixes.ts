import type { DocumentPath } from "./config-tree.js";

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
  /** The entries at each prefix of `path`, from the top, up to `length` keys, in order added. */
  readonly along: (path: DocumentPath, length: number) => T[];
  /** The last entry added at the longest prefix of `path` of at most `length` keys with one. */
  readonly nearest: (path: DocumentPath, length: number) => { readonly entry: T } | undefined;
}

const emptyNode = <T>(): PrefixNode<T> => ({ entries: [], below: new Map() });

/** The prefix nodes of `path` that hold a node, from the top, up to `length` keys. */
function nodesAlong<T>(top: PrefixNode<T>, path: DocumentPath, length: number): PrefixNode<T>[] {
  const nodes = [top];
  for (let index = 0; index < Math.min(length, path.length); index += 1) {
    const next = nodes.at(-1)?.below.get(path[index] as string | number);
    if (next === undefined) {
      break;
    }
    nodes.push(next);
  }
  return nodes;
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
  return {
    along: (path, length) => nodesAlong(top, path, length).flatMap((node) => node.entries),
    nearest: (path, length) => {
      const node = nodesAlong(top, path, length).findLast((found) => found.entries.length > 0);
      return node === undefined ? undefined : { entry: node.entries.at(-1) as T };
    },
  };
}
