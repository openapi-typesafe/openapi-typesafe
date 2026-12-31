/** Why openapi-typescript 7 did not read a word as a schema, and openapi-typesafe does. */
export type ExtraSchemaReason =
  /** It was the value of an option that openapi-typesafe does not know, which gets none. */
  | { readonly kind: "value-of-unknown-option"; readonly option: string }
  /**
   * The same, where the command has no other schema: openapi-typesafe runs with this one. It may
   * be the schema that openapi-typescript 7 missed, or the value of the option.
   */
  | { readonly kind: "schema-after-unknown-option"; readonly option: string }
  /** It was the value of a boolean option, which takes only `true` or `false`. */
  | { readonly kind: "value-of-boolean-option"; readonly option: string }
  /** It stood after the first schema, the only one openapi-typescript 7 read. */
  | { readonly kind: "second-schema" }
  /** The shell or make may give several schemas for it: a pattern of files, `$^`. */
  | { readonly kind: "list-of-schemas" };

/**
 * The step at a word of a generator command that openapi-typescript 7 left out and at which
 * openapi-typesafe stops, since it takes one schema (shell-policy/extra-schema-words.ts).
 */
export type ExtraSchemaStep = {
  readonly kind: "extra-schema";
  readonly location: string;
  readonly word: string;
  readonly reason: ExtraSchemaReason;
};
