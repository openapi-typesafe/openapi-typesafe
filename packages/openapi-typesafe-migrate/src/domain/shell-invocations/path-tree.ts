/**
 * The paths of one file's shells, each interned once as a node of a tree (shared-file-runs.ts).
 * A path resolves from its working directory's node one segment at a time, so its cost is its
 * own length, never the depth of the directory: a `WORKDIR` of n folders and n files written in
 * it cost n, not n squared. Two spellings of one path (`/app/x/../gen.sh`, `/app/gen.sh`) give
 * the same node, so paths compare by identity.
 */

/** A folder or file of the tree: its parent and its name, none for the root. */
export interface PathNode {
  readonly parent: PathNode | undefined;
  readonly name: string;
  readonly children: Map<string, PathNode>;
}

const SEPARATOR = "/";
const CURRENT = ".";
const PARENT = "..";

const newNode = (parent: PathNode | undefined, name: string): PathNode => ({
  parent,
  name,
  children: new Map(),
});

/** The interned paths of one file; a node is only ever compared with nodes of its own tree. */
export class PathTree {
  readonly root: PathNode = newNode(undefined, "");

  /**
   * The node of `path` as the file system sees it: from the root when it is absolute, else from
   * `directory`; undefined for a relative path whose directory is unknown. `..` of the root is
   * the root, as for the kernel.
   */
  resolve(path: string, directory: PathNode | undefined): PathNode | undefined {
    const isAbsolute = path.startsWith(SEPARATOR);
    let node = isAbsolute ? this.root : directory;
    if (node === undefined) {
      return undefined;
    }
    for (const segment of path.split(SEPARATOR)) {
      node = this.#step(node, segment);
    }
    return node;
  }

  /** The node one segment from `node`: itself for `.` or an empty segment, its parent for `..`. */
  #step(node: PathNode, segment: string): PathNode {
    if (segment === "" || segment === CURRENT) {
      return node;
    }
    if (segment === PARENT) {
      return node.parent ?? node;
    }
    const known = node.children.get(segment);
    if (known !== undefined) {
      return known;
    }
    const child = newNode(node, segment);
    node.children.set(segment, child);
    return child;
  }
}

/** The path of a node, `/` for the root: for messages and tests, never for comparing. */
export function pathText(node: PathNode): string {
  const names: string[] = [];
  for (let at: PathNode | undefined = node; at?.parent !== undefined; at = at.parent) {
    names.push(at.name);
  }
  return `${SEPARATOR}${names.reverse().join(SEPARATOR)}`;
}
