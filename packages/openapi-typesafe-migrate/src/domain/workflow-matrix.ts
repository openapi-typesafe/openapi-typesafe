import type { DocumentPath, DocumentString } from "./config-documents.js";
import { type FileVariables, runsGenerator } from "./file-variables.js";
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
const STRATEGY_KEY = "strategy";
const MATRIX_KEY = "matrix";
const INCLUDE_KEY = "include";
const EXCLUDE_KEY = "exclude";
/** `jobs.<id>.strategy.matrix`: where the keys of a matrix start in a value's path. */
const MATRIX_DEPTH = 4;
/** `${{ matrix.KEY }}` or `${{ matrix['KEY'] }}`, the key in group 1 or 2. */
const MATRIX_REFERENCE_RE =
  /\$\{\{[ \t]*matrix(?:\.([A-Za-z_][\w-]*)|\[[ \t]*'([^']*)'[ \t]*\])[ \t]*\}\}/g;
/**
 * The most combinations of values that one word is read with; past it, a word that already named
 * an original package gets its step, and one that did not is left as the hole it is.
 */
const MAX_COMBINATIONS = 64;

/** The values a matrix key of the job can have; empty for a key the job does not list. */
export type JobMatrix = (key: string) => readonly string[];

const NO_VALUES: readonly string[] = [];
const NO_MATRIX: JobMatrix = () => NO_VALUES;

const isMatrixPath = (path: DocumentPath): boolean =>
  path[0] === JOBS_KEY && path[2] === STRATEGY_KEY && path[3] === MATRIX_KEY;

/**
 * The key a matrix string gives a value: a value or list item of `matrix.KEY`, or a key of an
 * `include` item; undefined for an `exclude`, which only takes combinations away, and for a
 * matrix or `include` that is one expression, whose values only the run knows.
 */
function keyOf(path: DocumentPath): string | undefined {
  const [first, , third] = path.slice(MATRIX_DEPTH);
  if (first === INCLUDE_KEY) {
    return typeof third === "string" ? third : undefined;
  }
  return first === undefined || first === EXCLUDE_KEY ? undefined : String(first);
}

/**
 * The matrices of the jobs of a workflow, as the matrix of the job each value is in. A value
 * that is an expression is known only to the run, so it adds no value.
 */
export function workflowMatrices(
  strings: readonly DocumentString[],
): (path: DocumentPath) => JobMatrix {
  const jobs = new Map<string, Map<string, string[]>>();
  for (const string of strings.filter(({ path }) => isMatrixPath(path))) {
    const key = keyOf(string.path);
    if (key !== undefined && !string.value.includes(EXPRESSION_OPEN)) {
      const job = String(string.path[1]);
      const keys = jobs.get(job) ?? new Map<string, string[]>();
      keys.set(key, [...(keys.get(key) ?? []), string.value]);
      jobs.set(job, keys);
    }
  }
  return (path) => {
    const keys = path[0] === JOBS_KEY ? jobs.get(String(path[1])) : undefined;
    return keys === undefined ? NO_MATRIX : (key) => keys.get(key) ?? NO_VALUES;
  };
}

/** The texts a word can be, with each matrix reference replaced by each value of its key. */
function wordTexts(raw: string, matrix: JobMatrix): string[] | undefined {
  const references = [...raw.matchAll(MATRIX_REFERENCE_RE)];
  if (references.length === 0) {
    return undefined;
  }
  let texts = [""];
  let copied = 0;
  for (const reference of references) {
    const values = matrix(reference[1] ?? reference[2] ?? "");
    const before = raw.slice(copied, reference.index);
    texts = texts.flatMap((text) => values.map((value) => `${text}${before}${value}`));
    texts = texts.slice(0, MAX_COMBINATIONS);
    copied = reference.index + reference[0].length;
  }
  return texts.map((text) => `${text}${raw.slice(copied)}`);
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
      const texts = wordTexts(program.raw, matrix);
      if (texts === undefined || !texts.some(runsAsProgram)) {
        return variables.programAt(program);
      }
      return { written: program.raw, program: "generator-or-other", isHoleValue: true };
    },
    referenceAt: (word) => variables.referenceAt(word),
  };
}
