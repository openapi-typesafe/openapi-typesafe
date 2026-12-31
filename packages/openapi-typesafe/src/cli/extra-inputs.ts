import { redactLocationSecrets } from "../domain/url-secrets.js";
import { cliError } from "./cli-errors.js";
import { MULTIPLE_SCHEMAS_DOCS_URL } from "./docs-links.js";
import type { WordAfterFlag } from "./written-flags.js";

/** Why the CLI got more than one schema argument, and what to do about it. */

const GLOB_HINT =
  "A shell expands an unquoted *; to generate several schemas, list them under `apis` in " +
  `redocly.yaml. See ${MULTIPLE_SCHEMAS_DOCS_URL}`;

/**
 * An unknown flag takes no value, so that a misspelled one never takes the schema; the value of a
 * flag of another tool (`--prettier-config x`) is then an argument of its own.
 */
function unknownFlagHint({ flag, word }: WordAfterFlag): string {
  const shown = redactLocationSecrets(word);
  return (
    `${flag} is an unknown flag, which takes no value, so ${shown} counts as a schema argument. ` +
    `Leave out ${flag} and its value, or correct the name of the flag (see --help).`
  );
}

/**
 * The `CLI_INPUT_EXTRA` error for these schema arguments. `afterUnknownFlags` are the words that
 * stand right after an unknown flag: when there are any, they are the likely cause.
 */
export function extraInputsError(
  inputs: readonly string[],
  afterUnknownFlags: readonly WordAfterFlag[],
): Error {
  // Each argument is a location, which may be a URL with a space before its query.
  const shown = inputs.map(redactLocationSecrets).join(" ");
  const hints = afterUnknownFlags.length > 0 ? afterUnknownFlags.map(unknownFlagHint) : [GLOB_HINT];
  return cliError(
    "CLI_INPUT_EXTRA",
    `Only one schema argument is allowed, but ${inputs.length} were given: ${shown}. ` +
      hints.join(" "),
  );
}
