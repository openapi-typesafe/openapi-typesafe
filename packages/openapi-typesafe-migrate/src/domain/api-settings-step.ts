/**
 * The step at the settings of APIs in a Redocly config that openapi-typescript 7 ignored and
 * openapi-typesafe applies: one for a file (application/api-setting-steps.ts).
 */
export type ApiSettingsStep = {
  readonly kind: "api-settings-apply";
  readonly location: string;
  /** The names of the settings as written, each once, in the order of the text. */
  readonly settings: readonly string[];
  readonly alsoLines?: readonly number[];
};
