import { ERROR_CODES, OpenAPITypesafeError } from "../domain/errors.js";
import { withDriveHint } from "../domain/location-text.js";

/** The `OPTION_INVALID` errors of the Node API's options, checked before anything loads. */

/** What a value is, for the error; a URL is named by its protocol only, as it may hold secrets. */
export function kindOf(value: unknown): string {
  if (value instanceof URL) {
    return `a ${value.protocol} URL`;
  }
  if (Array.isArray(value)) {
    return "a list";
  }
  return value === null ? "null" : `a ${typeof value}`;
}

/** `OPTION_INVALID` for options that are no object; `details.option` is absent, as no one is. */
export function optionsInvalid(got: string): OpenAPITypesafeError {
  return new OpenAPITypesafeError({
    code: ERROR_CODES.OPTION_INVALID,
    message: `The options must be an object; got ${got}.`,
    details: {},
  });
}

/**
 * `OPTION_INVALID` for one option. `value` is what the option names, a `URL` or the text as
 * written, which adds the drive hint to a URL of a one-letter scheme (`C://specs/`).
 */
export function optionInvalid(
  option: string,
  expected: string,
  got: string,
  value?: unknown,
): OpenAPITypesafeError {
  return new OpenAPITypesafeError({
    code: ERROR_CODES.OPTION_INVALID,
    message: withDriveHint(`The ${option} option must be ${expected}; got ${got}.`, value),
    details: { option },
  });
}
