import type { IntentionalDifference } from "../domain/intentional-differences.ts";

/**
 * The intentional differences a comparison applies to the golden text. They describe fixes made in
 * openapi-typesafe, so they belong only in comparisons whose candidate is openapi-typesafe. An
 * exact comparison (two other generators, such as upstream 7.13.0 against the fork base) applies
 * none: there a rewrite would invent a difference where the bytes are the same. `catalog` is
 * called only when needed, as building it reads types with the TypeScript API.
 */
export function selectIntentionalDifferences(
  catalog: () => readonly IntentionalDifference[],
  isExact: boolean,
): readonly IntentionalDifference[] {
  return isExact ? [] : catalog();
}
