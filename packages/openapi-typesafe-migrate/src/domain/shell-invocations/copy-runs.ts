import { answerOf, type Search as GenericSearch } from "../explicit-stack.js";
import type { PathNode, PathTree } from "./path-tree.js";
import { type CopyLink, isAnyRun, isOwnRun, isUnderFolder, type RunIndex } from "./run-index.js";

/**
 * The copies out of a file system (`COPY --from=a`, a `RUN --mount` of a stage): a file of `a`
 * runs where a copy of it runs (shared-file-runs.ts). A query follows each copy once on its way
 * and keeps the answers of copies into other file systems, which never change.
 */

const SEPARATOR = "/";

/**
 * The paths that a copy gives a file of its source: the destination, or the file in it, for the
 * source itself; the same path under the destination for a file under a source folder.
 */
function copiedPaths(paths: PathTree, link: CopyLink, below: readonly string[]): PathNode[] {
  const { source, destination, isIntoFolder } = link.copy;
  if (source === undefined || destination === undefined) {
    return [];
  }
  if (below.length > 0) {
    return [paths.resolve(below.join(SEPARATOR), destination) as PathNode];
  }
  const inFolder = paths.resolve(source.name, destination) as PathNode;
  return isIntoFolder ? [inFolder] : [destination, inFolder];
}

/**
 * What a query carries: the paths, and the copies on the way to the current file system, so
 * each copy is followed once on a way (`COPY --from=a /w /w/sub` maps a path deeper each time).
 */
export interface Query {
  readonly paths: PathTree;
  readonly followed: Set<CopyLink>;
  /** Whether a copy was passed over as followed: a no found then may be a no of the way only. */
  isCut: boolean;
}

/** Whether a copy may be followed on the way of the query; one passed over cuts the query. */
function isNewOnWay(link: CopyLink, query: Query): boolean {
  const isNew = !query.followed.has(link);
  query.isCut ||= !isNew;
  return isNew;
}

/** Whether a node is a copied source or lies under one: each node walks up once. */
function isUnderSource(index: RunIndex, node: PathNode): boolean {
  const walked: PathNode[] = [];
  let isUnder = false;
  for (let at: PathNode | undefined = node; at !== undefined; at = at.parent) {
    const known = index.copiesBySource.has(at) ? true : index.underSources.get(at);
    if (known !== undefined) {
      isUnder = known;
      break;
    }
    walked.push(at);
  }
  for (const at of walked) {
    index.underSources.set(at, isUnder);
  }
  return isUnder;
}

/** Whether `node` is `folder` or lies under it. */
function isAtOrUnder(node: PathNode, folder: PathNode): boolean {
  for (let at: PathNode | undefined = node; at !== undefined; at = at.parent) {
    if (at === folder) {
      return true;
    }
  }
  return false;
}

/** A search over copy links, as deep as the chain of copies (one per stage). */
type Search = GenericSearch<boolean>;

/** Whether a file system may run a file at or under `folder`, itself or through its copies. */
function* mayRunUnder(index: RunIndex, folder: PathNode): Search {
  const isOwn =
    index.isEveryFileRun ||
    index.unresolvedSegments.size > 0 ||
    isUnderFolder(index, folder) ||
    [...index.files, ...index.folders].some((node) => isAtOrUnder(node, folder)) ||
    index.uncertainCopies.some((link) => isAnyRun(link.target));
  if (isOwn) {
    return true;
  }
  const isNear = (node: PathNode): boolean =>
    isAtOrUnder(node, folder) || isAtOrUnder(folder, node);
  const links = [...index.copiesBySource].flatMap(([source, each]) => (isNear(source) ? each : []));
  for (const link of links) {
    if (yield isLinkRunUnder(link)) {
      return true;
    }
  }
  return false;
}

/** Whether the copying file system of a link may run anything under its destination. */
function* isLinkRunUnder(link: CopyLink): Search {
  const { destination } = link.copy;
  if (destination === undefined || link.answers === undefined) {
    return true;
  }
  if (link.isRunUnder === undefined) {
    // A way back to this link while its answer is found may run anything: yes until known.
    link.isRunUnder = true;
    link.isRunUnder = yield mayRunUnder(link.target, destination);
  }
  return link.isRunUnder;
}

/** Whether the copy of a path that `link` makes runs, following the link once on the way. */
function* isRunThrough(
  link: CopyLink,
  copy: PathNode | undefined,
  name: string,
  query: Query,
): Search {
  if (!(yield isLinkRunUnder(link))) {
    return false;
  }
  const known = copy === undefined ? undefined : link.answers?.get(copy);
  if (known !== undefined) {
    return known;
  }
  const wasCut = query.isCut;
  query.isCut = false;
  query.followed.add(link);
  const isRun: boolean = yield searchRunIn(link.target, copy, name, query);
  query.followed.delete(link);
  if (copy !== undefined && (isRun || !query.isCut)) {
    link.answers?.set(copy, isRun);
  }
  query.isCut ||= wasCut;
  return isRun;
}

/** Whether a copy of the file of a resolved node runs: of the file, or of a folder above it. */
function* isNodeCopyRun(index: RunIndex, node: PathNode, query: Query): Search {
  if (!isUnderSource(index, node)) {
    return false;
  }
  const below: string[] = [];
  for (let at: PathNode | undefined = node; at !== undefined; at = at.parent) {
    const links = (index.copiesBySource.get(at) ?? []).filter((link) => isNewOnWay(link, query));
    const tries = links.flatMap((link) =>
      copiedPaths(query.paths, link, [...below].reverse()).map((copy) => ({ link, copy })),
    );
    for (const { link, copy } of tries) {
      if (yield isRunThrough(link, copy, copy.name, query)) {
        return true;
      }
    }
    below.push(at.name);
  }
  return false;
}

/** Whether a copy of the file runs, or a copy whose paths are unknown may run it. */
function* isCopyRun(
  index: RunIndex,
  node: PathNode | undefined,
  name: string,
  query: Query,
): Search {
  // This asks the target alone and follows nothing further, so it needs no guard of the way.
  if (index.uncertainCopies.some((link) => isAnyRun(link.target))) {
    return true;
  }
  if (node !== undefined) {
    return yield isNodeCopyRun(index, node, query);
  }
  // A written path of unknown place may be any copied file of its name.
  const links = [...index.copiesBySource.values()].flat();
  for (const link of links.filter((each) => isNewOnWay(each, query))) {
    if (yield isRunThrough(link, undefined, name, query)) {
      return true;
    }
  }
  return false;
}

/** The search of whether the index, or a file system it copies into, runs the file. */
function* searchRunIn(
  index: RunIndex,
  node: PathNode | undefined,
  name: string,
  query: Query,
): Search {
  return isOwnRun(index, node, name) || (yield isCopyRun(index, node, name, query));
}

/** Whether the index, or a file system it copies into, runs the file of `node` (`name`). */
export function isRunIn(
  index: RunIndex,
  node: PathNode | undefined,
  name: string,
  query: Query,
): boolean {
  return answerOf(searchRunIn(index, node, name, query));
}

/** Adds a copy out of the index. */
export function addCopy(index: RunIndex, link: CopyLink): void {
  const { source, destination } = link.copy;
  if (source === undefined || destination === undefined) {
    index.uncertainCopies.push(link);
    return;
  }
  index.copiesBySource.set(source, [...(index.copiesBySource.get(source) ?? []), link]);
}
