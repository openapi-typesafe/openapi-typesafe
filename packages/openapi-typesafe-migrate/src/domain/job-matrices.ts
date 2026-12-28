import {
  type DocumentAliasUse,
  type DocumentPath,
  type DocumentPlace,
  type DocumentString,
  type DocumentValue,
  isAliasUse,
  isDocumentString,
  placeLookup,
} from "./config-documents.js";
import { appendAll } from "./list-append.js";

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
/**
 * Where a job and its matrix are, by the first keys of a path: `jobOf`, `isMatrixPath` and
 * `isAliasPath` read at most `HEAD_KEYS` keys (config-tree.ts), so a value's `head` serves
 * as its path, at the same cost at any depth.
 */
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
/**
 * The value of a key that an expression gives (`${{ fromJSON(needs.p.outputs.flags) }}`,
 * `${{ inputs.flags }}`): the run decides it, so it may be any text. A whole matrix given so
 * makes every key open. It is never a text of a word: matrix-holes.ts reads it as an open hole.
 */
export const OPEN_MATRIX_VALUE = "\u0000open";
const KEY_SEPARATOR = ".";

/** The key and the keys above it: `cfg.tool`, `cfg` and the matrix itself (""). */
function keysAbove(key: string): string[] {
  const keys = ["", key];
  for (let at = key.indexOf(KEY_SEPARATOR); at !== -1; at = key.indexOf(KEY_SEPARATOR, at + 1)) {
    keys.push(key.slice(0, at));
  }
  return keys;
}

/** A tree of the places where aliases give their nodes, by path part. */
interface PlaceNode {
  readonly children: Map<string | number, PlaceNode>;
  /** The values at and below the place, when an alias gives its node here. */
  region?: DocumentValue[];
}

const placeNode = (): PlaceNode => ({ children: new Map() });

/** The regions that hold a place: of the place itself and of the places above it. */
interface HeldRegions {
  readonly region: DocumentValue[];
  readonly above: HeldRegions | undefined;
}

/** A place in the tree of given places, and the regions that hold it. */
interface RegionLookup {
  readonly node: PlaceNode | undefined;
  readonly held: HeldRegions | undefined;
}

const regionBelow = (above: RegionLookup, place: DocumentPlace): RegionLookup => {
  const node = above.node?.children.get(place.key);
  const region = node?.region;
  return { node, held: region === undefined ? above.held : { region, above: above.held } };
};

/**
 * The values at and below each place where an alias gives its node, in document order. A value
 * finds the regions that hold it from its place (`placeLookup`), so it costs the regions above
 * it, not the depth of its path.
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
  const top = root.region === undefined ? undefined : { region: root.region, above: undefined };
  const lookUp = placeLookup<RegionLookup>({ node: root, held: top }, regionBelow);
  for (const value of values) {
    // The place itself too: a scalar's value is at the place where it is given.
    for (let held = lookUp(value.place).held; held !== undefined; held = held.above) {
      held.region.push(value);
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

/**
 * The keys and values of pairs, as a matrix. A key under an open one (the matrix, or `cfg` for
 * `cfg.tool`) is open too.
 */
function matrixOf(chunks: readonly Pairs[]): JobMatrix {
  const keys = new Map<string, string[]>();
  const open = new Set<string>();
  for (const [key, value] of chunks.flat()) {
    if (value === OPEN_MATRIX_VALUE) {
      open.add(key);
      continue;
    }
    const known = keys.get(key) ?? [];
    known.push(value);
    keys.set(key, known);
  }
  return (key) => {
    const values = keys.get(key) ?? NO_VALUES;
    return keysAbove(key).some((above) => open.has(above))
      ? [...values, OPEN_MATRIX_VALUE]
      : values;
  };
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
    const { head } = value.place;
    const job = layout.jobOf(head);
    if (job !== undefined && isAliasUse(value) && layout.isAliasPath(head)) {
      add(job, pairsOfAlias(value));
    } else if (job !== undefined && isDocumentString(value) && layout.isMatrixPath(head)) {
      const written = own.get(job) ?? [];
      if (!own.has(job)) {
        own.set(job, written);
        add(job, written);
      }
      appendAll(written, layout.pairsOf(value));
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
