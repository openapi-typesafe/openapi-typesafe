import {
  type DocumentAliasUse,
  type DocumentPath,
  type DocumentString,
  type DocumentValue,
  isAliasUse,
  isDocumentString,
} from "./config-documents.js";

/**
 * The matrices of the jobs of a CI file: a GitHub Actions `strategy.matrix`, a GitLab
 * `parallel.matrix`. The runner starts the job once per combination of the values its matrix
 * lists, and gives the job each value by its key. A matrix value is data that every command and
 * name of the job shares, so it is never edited, and nothing is renamed across it: a use that a
 * value can make the generator gets a step (matrix-holes.ts, ADR-048 step 3).
 */

/** The values a matrix key of the job can have; empty for a key the job does not list. */
export type JobMatrix = (key: string) => readonly string[];

/** Where a CI file kind writes the matrix of a job, and what one of its strings gives. */
export interface MatrixLayout {
  /** The keys of the path to a matrix, which decide the class of an alias of one. */
  readonly keys: readonly string[];
  /** How many parts of a path name its job (`jobs.<id>` is two, a GitLab job one). */
  readonly jobDepth: number;
  /** The job of a path, or undefined for a path in no job. */
  readonly jobOf: (path: DocumentPath) => string | undefined;
  /** Whether a string at the path gives the job's matrix values. */
  readonly isMatrixPath: (path: DocumentPath) => boolean;
  /** Whether an alias at the path can give the job's matrix: the matrix, or what holds it. */
  readonly isAliasPath: (path: DocumentPath) => boolean;
  /** The keys and values one matrix string gives its job. */
  readonly pairsOf: (string: DocumentString) => readonly (readonly [string, string])[];
}

type Pairs = readonly (readonly [string, string])[];

const NO_VALUES: readonly string[] = [];
const NO_MATRIX: JobMatrix = () => NO_VALUES;

/** A tree of the places where aliases give their nodes, by path part. */
interface PlaceNode {
  readonly children: Map<string | number, PlaceNode>;
  /** The values at and below the place, when an alias gives its node here. */
  region?: DocumentValue[];
}

const placeNode = (): PlaceNode => ({ children: new Map() });

/**
 * The values at and below each place where an alias gives its node, in document order. A value
 * walks the tree of those places along its path, so it costs the depth of the places, no more.
 */
function givenRegions(values: readonly DocumentValue[]): Map<string, DocumentValue[]> {
  const root = placeNode();
  const regions = new Map<string, DocumentValue[]>();
  for (const value of values.filter(isAliasUse)) {
    let node = root;
    for (const part of value.given) {
      const child = node.children.get(part) ?? placeNode();
      node.children.set(part, child);
      node = child;
    }
    node.region ??= [];
    regions.set(JSON.stringify(value.given), node.region);
  }
  for (const value of values) {
    let node: PlaceNode | undefined = root;
    // The node itself too: a scalar's value is at the place where it is given.
    for (let at = 0; node !== undefined; at++) {
      node.region?.push(value);
      node =
        at < value.path.length ? node.children.get(value.path[at] as string | number) : undefined;
    }
  }
  return regions;
}

/**
 * The pairs that an alias at `at` gives: those of the values where its node is given, read at
 * the alias's place, also through the aliases inside the node. A later alias of a class gives
 * no values of its own (config-documents.ts), and the place that gives them can be outside any
 * job (`x-strategy: &s`), so the values are read again as the job holds them. The pairs depend
 * on the place below the job only, so a node that many jobs use is read once per place.
 */
function aliasPairs(
  regions: ReadonlyMap<string, readonly DocumentValue[]>,
  layout: MatrixLayout,
): (alias: DocumentAliasUse) => Pairs {
  const known = new Map<string, Pairs>();
  const pairsAt = (given: DocumentPath, at: DocumentPath): Pairs => {
    const key = JSON.stringify([given, at.slice(layout.jobDepth)]);
    const found = known.get(key);
    if (found !== undefined) {
      return found;
    }
    const pairs: (readonly [string, string])[] = [];
    for (const value of regions.get(JSON.stringify(given)) ?? []) {
      const path = [...at, ...value.path.slice(given.length)];
      const found = isAliasUse(value)
        ? pairsAt(value.given, path)
        : isDocumentString(value) && layout.isMatrixPath(path)
          ? layout.pairsOf({ ...value, path })
          : [];
      for (const pair of found) {
        pairs.push(pair);
      }
    }
    known.set(key, pairs);
    return pairs;
  };
  return (alias) => pairsAt(alias.given, alias.path);
}

/** The keys and values of pairs, as a matrix. */
function matrixOf(chunks: readonly Pairs[]): JobMatrix {
  const keys = new Map<string, string[]>();
  for (const [key, value] of chunks.flat()) {
    const known = keys.get(key) ?? [];
    known.push(value);
    keys.set(key, known);
  }
  return (key) => keys.get(key) ?? NO_VALUES;
}

/**
 * The matrix of the job of each path. A value that is an expression adds no value. A job keeps
 * the pairs of each alias as the alias gives them, shared, and the jobs whose pairs are the
 * same get one matrix: many jobs that alias one matrix cost its size once.
 */
export function jobMatrices(
  values: readonly DocumentValue[],
  layout: MatrixLayout,
): (path: DocumentPath) => JobMatrix {
  const jobs = new Map<string, Pairs[]>();
  const own = new Map<string, (readonly [string, string])[]>();
  const add = (job: string, pairs: Pairs): void => {
    const chunks = jobs.get(job) ?? [];
    jobs.set(job, chunks);
    chunks.push(pairs);
  };
  const pairsOfAlias = aliasPairs(givenRegions(values), layout);
  for (const value of values) {
    const job = layout.jobOf(value.path);
    if (job !== undefined && isAliasUse(value) && layout.isAliasPath(value.path)) {
      add(job, pairsOfAlias(value));
    } else if (job !== undefined && isDocumentString(value) && layout.isMatrixPath(value.path)) {
      const written = own.get(job) ?? [];
      if (!own.has(job)) {
        own.set(job, written);
        add(job, written);
      }
      written.push(...layout.pairsOf(value));
    }
  }
  const chunkId = idsOf<Pairs>();
  const matrices = new Map<string, JobMatrix>();
  return (path) => {
    const job = layout.jobOf(path);
    const chunks = job === undefined ? undefined : jobs.get(job);
    if (chunks === undefined) {
      return NO_MATRIX;
    }
    const key = chunks.map(chunkId).join(",");
    const matrix = matrices.get(key) ?? matrixOf(chunks);
    matrices.set(key, matrix);
    return matrix;
  };
}

/** An id per object, for the key of a list of them. */
function idsOf<T extends object>(): (item: T) => number {
  const ids = new Map<T, number>();
  return (item) => {
    const id = ids.get(item) ?? ids.size;
    ids.set(item, id);
    return id;
  };
}
