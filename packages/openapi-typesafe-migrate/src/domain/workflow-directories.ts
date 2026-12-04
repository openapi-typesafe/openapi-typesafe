import type { DocumentPath, DocumentString } from "./config-documents.js";
import { EXPRESSION_OPEN } from "./workflow-expressions.js";

/**
 * The working directory of each step of a GitHub Actions workflow, against which the relative
 * paths of its script resolve (shared-file-runs.ts): the step's own `working-directory`, else
 * `defaults.run.working-directory` of its job, else of the workflow. A relative one is under the
 * workspace, which every step of a job shares, so it stands for the workspace here; a value with
 * an expression (`${{ inputs.dir }}`) is not known for certain.
 */

const WORKING_DIRECTORY_KEY = "working-directory";
const DEFAULT_PATH: readonly string[] = ["defaults", "run", WORKING_DIRECTORY_KEY];
/**
 * The workspace that a job checks out into: `/github/workspace` in a container job; elsewhere
 * a folder of the runner, the same for every step of the job.
 */
const WORKSPACE = "/github/workspace";
const SEPARATOR = "/";

/** The directory of a `working-directory` value, or undefined when it is not known. */
function directoryOf(value: string): string | undefined {
  if (value.includes(EXPRESSION_OPEN)) {
    return undefined;
  }
  return value.startsWith(SEPARATOR) ? value : `${WORKSPACE}${SEPARATOR}${value}`;
}

const endsWith = (path: DocumentPath, keys: readonly string[]): boolean =>
  keys.every((key, index) => path[path.length - keys.length + index] === key);

/** The map that a `working-directory` value is for, as a key: its step, job or workflow. */
function scopeOf(value: DocumentString): string {
  const keys = endsWith(value.path, DEFAULT_PATH) ? DEFAULT_PATH.length : 1;
  return JSON.stringify(value.path.slice(0, -keys));
}

/** The working directory of the shell that runs a script value; undefined when not known. */
export function workflowDirectories(
  strings: readonly DocumentString[],
): (value: DocumentString) => string | undefined {
  const values = strings.filter(({ path }) => path.at(-1) === WORKING_DIRECTORY_KEY);
  // A step's own value goes after a default of the same map, so it wins.
  const isDefault = (value: DocumentString): boolean => endsWith(value.path, DEFAULT_PATH);
  const ordered = [...values.filter(isDefault), ...values.filter((value) => !isDefault(value))];
  const byScope = new Map(ordered.map((value) => [scopeOf(value), directoryOf(value.value)]));
  return (value) => {
    for (let depth = value.path.length - 1; depth >= 0; depth -= 1) {
      const scope = JSON.stringify(value.path.slice(0, depth));
      if (byScope.has(scope)) {
        return byScope.get(scope);
      }
    }
    return WORKSPACE;
  };
}
