/** Why openapi-typesafe refuses a flag that openapi-typescript 7 took. */
export type FlagRefusal =
  /** A boolean flag with another value than `true` or `false` (`--enum=1`, `-t5`). */
  | { readonly kind: "boolean-value"; readonly option: string }
  /** The `--no-` form of a boolean flag with a value (`--no-enum=true`). */
  | { readonly kind: "negated-with-value"; readonly option: string }
  /** The `--no-` form of a flag that takes a value (`--no-output`). */
  | { readonly kind: "negated-value-flag"; readonly option: string }
  /** A letter right after a short flag that takes a value (`-ct`, `-oout.ts`). */
  | { readonly kind: "letter-after-value-flag"; readonly option: string }
  /** `-o` or `-c` with an empty value, or with another flag in place of it. */
  | { readonly kind: "empty-location"; readonly option: string }
  /** `--check` of a schema, with no file to compare the types with. */
  | { readonly kind: "check-without-output" };

/**
 * The step at a flag of a generator command that stops openapi-typesafe (`CLI_FLAG_INVALID`,
 * `CLI_CHECK_OUTPUT_MISSING`; shell-policy/refused-flags.ts).
 */
export type RefusedFlagStep = {
  readonly kind: "refused-flag";
  readonly location: string;
  /** The flag as the command gets it, with its value where one is glued to it. */
  readonly flag: string;
  readonly reason: FlagRefusal;
};
