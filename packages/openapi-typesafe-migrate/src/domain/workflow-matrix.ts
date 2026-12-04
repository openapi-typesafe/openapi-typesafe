import {
  type DocumentPath,
  type DocumentString,
  type DocumentValue,
  isAliasUse,
  isDocumentString,
} from "./config-documents.js";
import { type FileVariables, runsGenerator } from "./file-variables.js";
import { namesGeneratorPart } from "./package-names.js";
import { PARSED_COMMAND_READER } from "./shell-policy/parsed-commands.js";
import type { ShellWord } from "./shell-words.js";
import { EXPRESSION_OPEN } from "./workflow-expressions.js";

/**
 * The matrix of a GitHub Actions job (`jobs.<id>.strategy.matrix`). The runner puts a matrix
 * value into a step's script before the shell runs (`${{ matrix.tool }}`), so a hole of the
 * script that reads one can be any of the values the job lists. A matrix value is data shared
 * by every step and name of the job (`[openapi-typescript, openapi-fetch]` is often a list of
 * packages), so the tool never edits it, and never renames across the hole: where a value would
 * make the program the generator, the use gets a step (ADR-048, step 3 review).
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
/**
 * The most combinations of values that one word is read with. Past it the values that are not
 * read leave the answer unknown, so a word whose values may name the generator gets a step.
 */
const MAX_COMBINATIONS = 64;
/** A matrix or key given by a literal JSON text: `${{ fromJSON('["a", "b"]') }}`. */
const FROM_JSON_RE = /^\$\{\{[ \t]*fromJSON\([ \t]*'([^']*)'[ \t]*\)[ \t]*\}\}$/;
const KEY_SEPARATOR = ".";

/** The values a matrix key of the job can have; empty for a key the job does not list. */
export type JobMatrix = (key: string) => readonly string[];

const NO_VALUES: readonly string[] = [];
const NO_MATRIX: JobMatrix = () => NO_VALUES;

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
  } else if (key !== undefined && !string.value.includes(EXPRESSION_OPEN)) {
    pairs.push([key, string.value]);
  }
  return pairs;
}

/** `jobs.<id>.strategy`, or a path below its `matrix`: where an alias can give a matrix. */
const isStrategyPath = (path: DocumentPath): boolean =>
  path[0] === JOBS_KEY &&
  path[2] === STRATEGY_KEY &&
  (path.length === STRATEGY_DEPTH || path[3] === MATRIX_KEY);

/**
 * The keys and values of the matrix strings below each path of a job's strategy, so a job whose
 * matrix (or strategy, or one key) is an alias that an earlier job gives gets them by reference
 * (config-documents.ts, ADR-048).
 */
type GivenPairs = Map<string, [string, string][]>;

function notePairs(given: GivenPairs, path: DocumentPath, pairs: readonly [string, string][]) {
  for (let end = STRATEGY_DEPTH; end <= path.length; end++) {
    const prefix = JSON.stringify(path.slice(0, end));
    const known = given.get(prefix) ?? [];
    known.push(...pairs);
    given.set(prefix, known);
  }
}

/**
 * The matrices of the jobs of a workflow, as the matrix of the job each value is in. A value
 * that is an expression is known only to the run, so it adds no value.
 */
export function workflowMatrices(
  values: readonly DocumentValue[],
): (path: DocumentPath) => JobMatrix {
  const jobs = new Map<string, Map<string, string[]>>();
  const given: GivenPairs = new Map();
  const add = (job: string, pairs: readonly [string, string][]): void => {
    const keys = jobs.get(job) ?? new Map<string, string[]>();
    jobs.set(job, keys);
    for (const [key, value] of pairs) {
      const known = keys.get(key) ?? [];
      known.push(value);
      keys.set(key, known);
    }
  };
  for (const value of values) {
    if (isAliasUse(value) && isStrategyPath(value.path)) {
      add(String(value.path[1]), given.get(JSON.stringify(value.given)) ?? []);
    } else if (isDocumentString(value) && isMatrixPath(value.path)) {
      const pairs = matrixPairs(value);
      add(String(value.path[1]), pairs);
      notePairs(given, value.path, pairs);
    }
  }
  return (path) => {
    const keys = path[0] === JOBS_KEY ? jobs.get(String(path[1])) : undefined;
    return keys === undefined ? NO_MATRIX : (key) => keys.get(key) ?? NO_VALUES;
  };
}

/** The key that the properties of a matrix reference name: `.cfg.tool` is `cfg.tool`. */
const referenceKey = (properties: string): string =>
  [...properties.matchAll(PROPERTY_RE)]
    .map((property) => property[1] ?? property[2])
    .join(KEY_SEPARATOR);

/** The texts a word can be, and whether the values were too many to read them all. */
interface WordTexts {
  readonly texts: readonly string[];
  readonly isCut: boolean;
  /** The values of the keys the word reads. */
  readonly values: readonly string[];
}

/** The texts a word can be, with each matrix reference replaced by each value of its key. */
function wordTexts(raw: string, matrix: JobMatrix): WordTexts | undefined {
  const references = [...raw.matchAll(MATRIX_REFERENCE_RE)];
  if (references.length === 0) {
    return undefined;
  }
  let texts = [""];
  let copied = 0;
  let isCut = false;
  const allValues: string[] = [];
  for (const reference of references) {
    const values = matrix(referenceKey(reference[1] ?? ""));
    allValues.push(...values);
    const before = raw.slice(copied, reference.index);
    texts = texts.flatMap((text) => values.map((value) => `${text}${before}${value}`));
    isCut ||= texts.length > MAX_COMBINATIONS;
    texts = texts.slice(0, MAX_COMBINATIONS);
    copied = reference.index + reference[0].length;
  }
  return { texts: texts.map((text) => `${text}${raw.slice(copied)}`), isCut, values: allValues };
}

/** Whether a program word that `text` writes runs the generator. */
const runsAsProgram = (text: string): boolean => {
  const [command] = PARSED_COMMAND_READER.commands(text);
  return command !== undefined && runsGenerator(command);
};

/**
 * The variables with the matrix of a job: a program word that a matrix value can make the
 * generator is a value that a hole gives (`isHoleValue`), so its use gets a step and the flags
 * after it are left to the user, as after a program that may be the generator or another.
 */
export function withMatrixValues(variables: FileVariables, matrix: JobMatrix): FileVariables {
  return {
    programAt: (program: ShellWord) => {
      const read = wordTexts(program.raw, matrix);
      if (read === undefined || !(read.texts.some(runsAsProgram) || isUncertain(read))) {
        return variables.programAt(program);
      }
      return { written: program.raw, program: "generator-or-other", isHoleValue: true };
    },
    referenceAt: (word) => variables.referenceAt(word),
    holeValuesAt: (word) => wordTexts(word.raw, matrix)?.texts,
  };
}

/** Whether values left unread may make the word the generator: some value names part of it. */
const isUncertain = (read: WordTexts): boolean =>
  read.isCut && read.values.some(namesGeneratorPart);
