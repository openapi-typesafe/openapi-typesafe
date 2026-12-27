import { type DocumentString, keyAbove } from "./config-documents.js";
import { asGitlabExpressions, gitlabInterpolations } from "./gitlab-interpolations.js";
import type { Span } from "./source/span.js";
import { EXPRESSION_OPEN, mapExpressions } from "./workflow-expressions.js";
import { itemName } from "./yaml-list-items.js";

/**
 * The parameters of a YAML file kind: inputs of a GitHub action or reusable workflow, GitLab
 * `spec: inputs`, CircleCI `parameters`, Azure template `parameters`. The tool puts a parameter's
 * value into a command before the shell runs, so its default is command text, and a reference
 * to it gives the default when the caller passes none. Each kind's references are read as the
 * workflow expressions of input-defaults.ts: `$[[ inputs.gen ]]` and `<< parameters.gen >>` as
 * `${{ inputs.gen }}`.
 */
export interface YamlParameters {
  /** The name of the parameter whose default `strings[index]` is, or undefined. */
  readonly defaultOf: (strings: readonly DocumentString[], index: number) => string | undefined;
  /** Shell text with the references to parameters written as expressions of `inputs`. */
  readonly asExpressions: (text: string) => string;
  /**
   * The references to parameters in shell text that are no `${{ }}` expression (`$[[ ]]`,
   * `<< parameters.x >>`): the tool fills them before the shell runs, so they are holes.
   */
  readonly references: (text: string) => Span[];
}

const NO_REFERENCES = (): Span[] => [];

const DEFAULT_KEY = "default";
const INPUTS_KEY = "inputs";
const PARAMETERS_KEY = "parameters";
const SPEC_KEY = "spec";
/** `spec.inputs.NAME.default`: the levels from a GitLab input default up to `spec`. */
const SPEC_LEVELS = 3;
/** The last parts of a value's path, by levels up: its own key, its owner's and the one above. */
const PATH_TAIL: readonly number[] = [0, 1, 2];

/** The name of a `KEY.NAME.default` value under `key`, or undefined. */
function defaultUnder(key: string, value: DocumentString | undefined): string | undefined {
  const [last, name, owner] = PATH_TAIL.map((levels) => value && keyAbove(value.place, levels));
  return last === DEFAULT_KEY && owner === key && typeof name === "string" ? name : undefined;
}

export const NO_PARAMETERS: YamlParameters = {
  defaultOf: () => undefined,
  asExpressions: (text) => text,
  references: NO_REFERENCES,
};

/**
 * GitHub Actions: `inputs.NAME.default` of an action (`action.yml`) and of a reusable or manual
 * workflow (`on.workflow_call.inputs`), read as `${{ inputs.NAME }}`.
 */
export const GITHUB_INPUTS: YamlParameters = {
  defaultOf: (strings, index) => defaultUnder(INPUTS_KEY, strings[index]),
  asExpressions: (text) => text,
  references: NO_REFERENCES,
};

/** GitLab CI inputs of the header document of a file (`spec: inputs: gen: default: …`). */
export const GITLAB_INPUTS: YamlParameters = {
  defaultOf: (strings, index) => {
    const value = strings[index];
    // `spec` is the top key: nothing is above it.
    const isSpec =
      value !== undefined &&
      keyAbove(value.place, SPEC_LEVELS) === SPEC_KEY &&
      keyAbove(value.place, SPEC_LEVELS + 1) === undefined;
    return isSpec ? defaultUnder(INPUTS_KEY, value) : undefined;
  },
  asExpressions: asGitlabExpressions,
  references: gitlabInterpolations,
};

/** `<< parameters.gen >>` and `<< pipeline.parameters.gen >>`, longer than their expressions. */
const CIRCLECI_PARAMETER_RE =
  /<<[ \t]*(?:pipeline\.)?parameters\.([A-Za-z_][A-Za-z0-9_-]*)[ \t]*>>/g;
const EXPRESSION_CLOSE = "}}";

/**
 * A CircleCI parameter reference as `${{ inputs.NAME }}`. The text is only looked up (a word that
 * a reference makes, a variable's value), never placed, so it need not keep its length.
 */
const asInputExpression = (_written: string, name: string): string =>
  `${EXPRESSION_OPEN} ${INPUTS_KEY}.${name} ${EXPRESSION_CLOSE}`;

/** CircleCI `parameters` of a job, a command, an executor or the pipeline, with defaults. */
export const CIRCLECI_PARAMETERS: YamlParameters = {
  defaultOf: (strings, index) => defaultUnder(PARAMETERS_KEY, strings[index]),
  asExpressions: (text) => text.replace(CIRCLECI_PARAMETER_RE, asInputExpression),
  references: (text) =>
    [...text.matchAll(CIRCLECI_PARAMETER_RE)].map((match) => ({
      start: match.index,
      end: match.index + match[0].length,
    })),
};

/** `parameters` before `.NAME` or `['NAME']` in an expression, not as part of a longer name. */
const AZURE_PARAMETERS_RE = /(?<![\w.-])parameters(?=\.|\[)/g;

/** Azure Pipelines template `parameters`: a list of `- name: … / default: …` items. */
export const AZURE_PARAMETERS: YamlParameters = {
  defaultOf: (strings, index) => {
    const value = strings[index];
    const [last, item, owner] = PATH_TAIL.map((levels) => value && keyAbove(value.place, levels));
    const isDefault = last === DEFAULT_KEY && typeof item === "number" && owner === PARAMETERS_KEY;
    return isDefault ? itemName(strings, index) : undefined;
  },
  asExpressions: (text) =>
    mapExpressions(text, (expression) => expression.replace(AZURE_PARAMETERS_RE, INPUTS_KEY)),
  // Azure writes its parameters in `${{ }}` expressions, which are holes of every file.
  references: NO_REFERENCES,
};

/** The parameter defaults of a file, by value, with the name of the parameter of each. */
export function parameterDefaults(
  strings: readonly DocumentString[],
  parameters: YamlParameters,
): ReadonlyMap<DocumentString, string> {
  return new Map(
    strings.flatMap((value, index) => {
      const name = parameters.defaultOf(strings, index);
      return name === undefined ? [] : [[value, name] as const];
    }),
  );
}
