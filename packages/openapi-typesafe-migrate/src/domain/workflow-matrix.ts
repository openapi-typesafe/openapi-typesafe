import type { DocumentPath, DocumentString, DocumentValue } from "./config-documents.js";
import {
  type JobMatrix,
  jobMatrices,
  type MatrixLayout,
  OPEN_MATRIX_VALUE,
} from "./job-matrices.js";
import type { MatrixFormat } from "./matrix-holes.js";
import { EXPRESSION_OPEN } from "./workflow-expressions.js";

/**
 * The matrix of a GitHub Actions job (`jobs.<id>.strategy.matrix`). The runner puts a matrix
 * value into a step's script before the shell runs (`${{ matrix.tool }}`), so a hole of the
 * script that reads one can be any of the values the job lists. A matrix value is data shared
 * by every step and name of the job (`[openapi-typescript, openapi-fetch]` is often a list of
 * packages), so the tool never edits it, and never renames across the hole: where a value would
 * make the program the generator, the use gets a step (job-matrices.ts, matrix-holes.ts).
 */

const JOBS_KEY = "jobs";
export const STRATEGY_KEY = "strategy";
export const MATRIX_KEY = "matrix";
const INCLUDE_KEY = "include";
const EXCLUDE_KEY = "exclude";
/** `jobs.<id>.strategy.matrix`: where the keys of a matrix start in a value's path. */
const MATRIX_DEPTH = 4;
/** `jobs.<id>.strategy`: the path of a job's strategy. */
const STRATEGY_DEPTH = 3;
/**
 * `${{ matrix.KEY }}`, `${{ matrix['KEY'] }}` or a nested key (`${{ matrix.cfg.tool }}`): the
 * properties after `matrix` in group 1.
 */
const MATRIX_REFERENCE_RE =
  /\$\{\{[ \t]*matrix((?:\.[A-Za-z_][\w-]*|\[[ \t]*'[^'\n]*'[ \t]*\])+)[ \t]*\}\}/g;
/** One property of a matrix reference: `.KEY` in group 1 or `['KEY']` in group 2. */
const PROPERTY_RE = /\.([A-Za-z_][\w-]*)|\[[ \t]*'([^'\n]*)'[ \t]*\]/g;
/** A matrix or key given by a literal JSON text: `${{ fromJSON('["a", "b"]') }}`. */
const FROM_JSON_RE = /^\$\{\{[ \t]*fromJSON\([ \t]*'([^']*)'[ \t]*\)[ \t]*\}\}$/;
const KEY_SEPARATOR = ".";

const isMatrixPath = (path: DocumentPath): boolean =>
  path[0] === JOBS_KEY && path[2] === STRATEGY_KEY && path[3] === MATRIX_KEY;

/**
 * The key a matrix string gives a value: the keys of its path below the matrix, list indexes
 * left out (`matrix.tool[0]` is `tool`, `matrix.cfg[0].tool` is `cfg.tool`), and below an
 * `include` item for one of those; undefined for an `exclude`, which only takes combinations
 * away. The key of the matrix itself is "".
 */
function keyOf(path: DocumentPath): string | undefined {
  const below = path.slice(MATRIX_DEPTH);
  if (below[0] === EXCLUDE_KEY) {
    return undefined;
  }
  const keys = below[0] === INCLUDE_KEY ? below.slice(2) : below;
  return keys.filter((key) => typeof key === "string").join(KEY_SEPARATOR);
}

/** A key below another one: `cfg.tool` below `cfg`. */
const keyBelow = (key: string, below: string): string =>
  key === "" ? below : `${key}${KEY_SEPARATOR}${below}`;

/** The value of a literal JSON text, else undefined when it is not valid JSON. */
function parsedJson(text: string): unknown {
  try {
    return JSON.parse(text);
  } catch (error) {
    // A text that is no JSON gives no values: the run fails on it, so it names no program.
    if (error instanceof SyntaxError) {
      return undefined;
    }
    throw error;
  }
}

/**
 * The values of a parsed JSON value of a key: the strings it holds, each under the key of its
 * place, list indexes left out, so a `fromJSON` matrix reads as the same matrix written in YAML.
 */
function jsonValues(key: string, value: unknown, add: (key: string, value: string) => void): void {
  if (typeof value === "string") {
    add(key, value);
  } else if (Array.isArray(value)) {
    for (const item of value) {
      jsonValues(key, item, add);
    }
  } else if (typeof value === "object" && value !== null) {
    for (const [name, item] of Object.entries(value)) {
      jsonValues(name === INCLUDE_KEY && key === "" ? key : keyBelow(key, name), item, add);
    }
  }
}

/** The keys and values that one matrix string gives its job. */
function matrixPairs(string: DocumentString): [string, string][] {
  const key = keyOf(string.path);
  const pairs: [string, string][] = [];
  const json = FROM_JSON_RE.exec(string.value)?.[1];
  if (key !== undefined && json !== undefined) {
    jsonValues(key, parsedJson(json), (at, value) => pairs.push([at, value]));
  } else if (key !== undefined) {
    // An expression gives a value the run decides: the key may hold any text.
    const isOpen = string.value.includes(EXPRESSION_OPEN);
    pairs.push([key, isOpen ? OPEN_MATRIX_VALUE : string.value]);
  }
  return pairs;
}

/** The key that the properties of a matrix reference name: `.cfg.tool` is `cfg.tool`. */
const referenceKey = (properties: string): string =>
  [...properties.matchAll(PROPERTY_RE)]
    .map((property) => property[1] ?? property[2])
    .join(KEY_SEPARATOR);

/** `jobs.<id>.strategy.matrix` of a GitHub Actions workflow. */
const WORKFLOW_MATRIX_LAYOUT: MatrixLayout = {
  keys: [STRATEGY_KEY, MATRIX_KEY],
  jobDepth: 2,
  jobOf: (path) => (path[0] === JOBS_KEY ? String(path[1]) : undefined),
  isMatrixPath,
  isAliasPath: (path) =>
    path[0] === JOBS_KEY &&
    path[2] === STRATEGY_KEY &&
    (path.length === STRATEGY_DEPTH || path[3] === MATRIX_KEY),
  pairsOf: matrixPairs,
};

/** The matrices of a GitHub Actions workflow, read by `${{ matrix.KEY }}`. */
export const WORKFLOW_MATRIX: MatrixFormat = {
  layout: WORKFLOW_MATRIX_LAYOUT,
  references: {
    pattern: MATRIX_REFERENCE_RE,
    keyOf: (match) => referenceKey(match[1] ?? ""),
    isUnlistedKept: false,
  },
};

/** The matrix of the job of each path of a workflow (job-matrices.ts). */
export const workflowMatrices = (
  values: readonly DocumentValue[],
): ((path: DocumentPath) => JobMatrix) => jobMatrices(values, WORKFLOW_MATRIX_LAYOUT);
