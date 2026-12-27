import type { RemovedOptionReplacement } from "./generator-options.js";

/**
 * The step at an option of openapi-typescript 6 passed to the generator that openapi-typesafe
 * removed with no new name (generator-options.ts `REMOVED_OPTIONS`).
 */
export type RemovedOptionStep = {
  readonly kind: "removed-option";
  readonly location: string;
  readonly option: string;
  readonly replacement: RemovedOptionReplacement;
};
