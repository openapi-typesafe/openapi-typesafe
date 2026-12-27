import type { DocumentPath } from "./config-documents.js";
import type { MatrixLayout } from "./job-matrices.js";
import type { MatrixFormat } from "./matrix-holes.js";
import { MATRIX_KEY } from "./workflow-matrix.js";

/**
 * The matrix of a GitLab CI job (`<job>.parallel.matrix`): a list of maps, each of variables
 * with one value or a list of them. GitLab runs the job once per combination and gives it each
 * value as a job variable, which the shell reads (`npx $TOOL`). The values are data the job
 * shares, read by the same rules as a GitHub Actions matrix (job-matrices.ts).
 */

export const PARALLEL_KEY = "parallel";
/** `<job>.parallel`: the path that holds a job's matrix. */
const PARALLEL_DEPTH = 2;
/** `<job>.parallel.matrix.<item>.<NAME>`: where the name of a variable is in a value's path. */
const NAME_AT = 4;

const isParallelPath = (path: DocumentPath): boolean =>
  typeof path[0] === "string" && path[1] === PARALLEL_KEY;

const GITLAB_MATRIX_LAYOUT: MatrixLayout = {
  keys: [PARALLEL_KEY, MATRIX_KEY],
  jobDepth: 1,
  jobOf: (path) => (typeof path[0] === "string" ? path[0] : undefined),
  isMatrixPath: (path) =>
    isParallelPath(path) && path[2] === MATRIX_KEY && typeof path[NAME_AT] === "string",
  isAliasPath: (path) =>
    isParallelPath(path) && (path.length === PARALLEL_DEPTH || path[2] === MATRIX_KEY),
  pairsOf: (string) => [[String(string.path[NAME_AT]), string.value]],
};

/** A shell variable a word reads: `$NAME` or `${NAME}`, the name in group 1 or 2. */
const VARIABLE_RE = /\$(?:([A-Za-z_][A-Za-z0-9_]*)|\{([A-Za-z_][A-Za-z0-9_]*)\})/g;

/** The matrices of a GitLab CI file, read as the job variables they give. */
export const GITLAB_MATRIX: MatrixFormat = {
  layout: GITLAB_MATRIX_LAYOUT,
  references: {
    pattern: VARIABLE_RE,
    keyOf: (match) => String(match[1] ?? match[2]),
    isUnlistedKept: true,
  },
};
