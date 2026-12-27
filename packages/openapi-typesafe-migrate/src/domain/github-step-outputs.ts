/**
 * The outputs of GitHub Actions steps (round 23): a step with an `id` that writes `name=value`
 * to the file `$GITHUB_OUTPUT` gives `${{ steps.<id>.outputs.<name> }}` that value in the later
 * steps of its job, as a write to `$GITHUB_ENV` gives `$NAME` (github-env-ops.ts). An output is
 * kept among the names the earlier steps leave under a name no shell variable has
 * (`steps.c.outputs.cmd`, with dots), so one reading serves both files.
 */

export const OUTPUT_FILE = "GITHUB_OUTPUT";

const STEPS_PREFIX = "steps.";
const OUTPUTS_PART = ".outputs.";

/** The prefix of the names of the outputs of the step `id`. */
export const outputPrefix = (id: string): string => `${STEPS_PREFIX}${id}${OUTPUTS_PART}`;

/** Whether a name is an output of any step. */
export const isAnyOutput = (name: string): boolean => name.startsWith(STEPS_PREFIX);

/** A word that is one output expression, quoted or not: `"${{ steps.c.outputs.cmd }}"`. */
const OUTPUT_EXPRESSION_RE =
  /^("?)\$\{\{[ \t]*(steps\.[A-Za-z_][\w-]*\.outputs\.[A-Za-z_][\w-]*)[ \t]*\}\}\1$/;

/** The name of the output a word reads whole, or undefined. */
export const outputExpressionName = (raw: string): string | undefined =>
  OUTPUT_EXPRESSION_RE.exec(raw)?.[2];
