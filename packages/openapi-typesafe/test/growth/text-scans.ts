import { countNodes } from "../../src/domain/openapi/alias-expansion.js";
import { redactUrlSecrets } from "../../src/domain/url-secrets.js";

/**
 * Inputs of the domain scans that grow with a size, for the growth checks of
 * `test/domain/url-secrets.test.ts` and `test/domain/openapi/alias-expansion.test.ts`.
 */

/** Children of each level of a billion-laughs value. */
export const BOMB_WIDTH = 3;

/** A "billion laughs" value: each level holds the previous level `width` times. */
export function laughs(levels: number, width: number): unknown {
  let level: unknown = Array(width).fill("lol");
  for (let index = 1; index < levels; index++) {
    level = Array(width).fill(level);
  }
  return level;
}

/** The redaction of a text of `size` copies of a unit (`input`), each of which may start a URL. */
export const redactedRun = (size: number, unit: unknown) => redactUrlSecrets(String(unit).repeat(size));

/** The node counts of a billion-laughs value of `size` levels. */
export const laughsCount = (size: number) => countNodes(laughs(size, BOMB_WIDTH));
