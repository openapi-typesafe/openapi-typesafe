import { redactCauseSecrets } from "./cause-secrets.js";
import { redactUrlSecrets } from "./free-text-urls.js";
import { redactLocationSecrets } from "./url-secrets.js";

/**
 * Typed errors (ENGINEERING_PLAN 4.6, ADR-011). Every expected failure of the generator and the CLI
 * is an `OpenAPITypesafeError` with a stable machine-readable `code` and structured `details`. The
 * `message` is English text for people; programs and the CLI decide by `code`. A bug (a broken
 * invariant) is a plain `Error`, not one of these.
 */

/**
 * Every error code. A minor release may add codes (ADR-034); each one needs a row in the CLI's
 * exit-code table, which the compiler checks.
 */
export const ERROR_CODES = {
  SCHEMA_SOURCE_EMPTY: "SCHEMA_SOURCE_EMPTY",
  SCHEMA_SOURCE_INVALID: "SCHEMA_SOURCE_INVALID",
  SCHEMA_LOAD_FAILED: "SCHEMA_LOAD_FAILED",
  SCHEMA_PARSE_FAILED: "SCHEMA_PARSE_FAILED",
  SCHEMA_VERSION_UNSUPPORTED: "SCHEMA_VERSION_UNSUPPORTED",
  SCHEMA_INVALID: "SCHEMA_INVALID",
  SCHEMA_REF_INVALID: "SCHEMA_REF_INVALID",
  SCHEMA_REF_FORBIDDEN: "SCHEMA_REF_FORBIDDEN",
  SCHEMA_OBJECT_INVALID: "SCHEMA_OBJECT_INVALID",
  SCHEMA_PROPERTY_INVALID: "SCHEMA_PROPERTY_INVALID",
  SCHEMA_TOO_DEEP: "SCHEMA_TOO_DEEP",
  SCHEMA_KEY_UNSUPPORTED: "SCHEMA_KEY_UNSUPPORTED",
  ENUM_NAME_EMPTY: "ENUM_NAME_EMPTY",
  CALLBACK_RESULT_UNREADABLE: "CALLBACK_RESULT_UNREADABLE",
  OPTION_FIX_UNKNOWN: "OPTION_FIX_UNKNOWN",
  OPTION_INVALID: "OPTION_INVALID",
  TYPESCRIPT_NOT_FOUND: "TYPESCRIPT_NOT_FOUND",
  CLI_FLAG_REMOVED: "CLI_FLAG_REMOVED",
  CLI_FLAG_INVALID: "CLI_FLAG_INVALID",
  CLI_GLOB_UNSUPPORTED: "CLI_GLOB_UNSUPPORTED",
  CLI_CONFIG_NOT_FOUND: "CLI_CONFIG_NOT_FOUND",
  CLI_CONFIG_INVALID: "CLI_CONFIG_INVALID",
  CLI_CONFIG_OUTPUT_MISSING: "CLI_CONFIG_OUTPUT_MISSING",
  CLI_CHECK_OUTPUT_MISSING: "CLI_CHECK_OUTPUT_MISSING",
  CLI_INPUT_MISSING: "CLI_INPUT_MISSING",
  CLI_INPUT_EXTRA: "CLI_INPUT_EXTRA",
  CLI_OUTPUT_IS_INPUT: "CLI_OUTPUT_IS_INPUT",
  CLI_OUTPUT_DUPLICATE: "CLI_OUTPUT_DUPLICATE",
  CLI_OUTPUT_INVALID: "CLI_OUTPUT_INVALID",
  CLI_LOCATION_INVALID: "CLI_LOCATION_INVALID",
  OUTPUT_STALE: "OUTPUT_STALE",
  OUTPUT_READ_FAILED: "OUTPUT_READ_FAILED",
  OUTPUT_WRITE_FAILED: "OUTPUT_WRITE_FAILED",
} as const;

export type ErrorCode = (typeof ERROR_CODES)[keyof typeof ERROR_CODES];

/**
 * Structured, JSON-serializable facts about a failure, for programs and logs. Only the keys that
 * docs/node.md (Errors) lists are stable (ADR-034, amendment of 2026-11-08).
 */
export type ErrorDetails = Readonly<Record<string, unknown>>;

export interface OpenAPITypesafeErrorInit {
  readonly code: ErrorCode;
  readonly message: string;
  readonly details?: ErrorDetails;
  /**
   * @internal Details that are each one location, a URL or a path as written (`ref`, `source`):
   * they are hidden by the one-location rule only (url-secrets.ts) and added to `details`.
   * Free text reads a URL in a different way, so it must not read them again.
   */
  readonly locations?: Readonly<Record<string, string>>;
  /**
   * The lower-level error this one reports, if any (kept as the standard `cause`; a copy with URL
   * secrets hidden when its chain names one, see cause-secrets.ts).
   */
  readonly cause?: unknown;
}

/** The details with each location of `init` added, hidden by the one-location rule. */
function withLocations(details: ErrorDetails, init: OpenAPITypesafeErrorInit): ErrorDetails {
  if (init.locations === undefined) {
    return details;
  }
  const locations = Object.entries(init.locations).map(
    ([key, location]) => [key, redactLocationSecrets(location)] as const,
  );
  // Locations come first, as the errors named them first before they were split out of details.
  return { ...Object.fromEntries(locations), ...details };
}

/**
 * The base of every expected failure; check `code`, not the class or the message. The message,
 * the details and the `cause` chain never show the user info or the query of a URL
 * (`free-text-urls.ts`).
 */
export class OpenAPITypesafeError extends Error {
  readonly code: ErrorCode;
  readonly details: ErrorDetails;

  constructor(init: OpenAPITypesafeErrorInit) {
    const message = redactUrlSecrets(init.message);
    const cause = redactCauseSecrets(init.cause);
    super(message, cause === undefined ? undefined : { cause });
    this.name = "OpenAPITypesafeError";
    this.code = init.code;
    // Details hold texts that lower-level code gave too (a YAML string), so they hide URL secrets
    // by the same walk as the cause; details with nothing to hide stay the same object.
    this.details = withLocations(redactCauseSecrets(init.details ?? {}) as ErrorDetails, init);
  }
}

/** Whether a thrown value is one of our typed errors (also across bundled copies of the class). */
export function isOpenAPITypesafeError(value: unknown): value is OpenAPITypesafeError {
  if (value instanceof OpenAPITypesafeError) {
    return true;
  }
  const code = (value as { code?: unknown } | null)?.code;
  return (
    value instanceof Error &&
    typeof code === "string" &&
    Object.hasOwn(ERROR_CODES, code) &&
    typeof (value as { details?: unknown }).details === "object"
  );
}
