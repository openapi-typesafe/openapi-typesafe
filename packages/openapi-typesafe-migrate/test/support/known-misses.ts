import type { FuzzCase, FuzzKind } from "./shell-fuzz.js";

/**
 * The broken fuzz properties of the current readers (ADR-048), each with the step that removes
 * it. An entry exempts one property only, and only in a case whose generator command and noise
 * line are the ones it names, so the other cases keep every check. A listed miss that its witness
 * no longer shows fails the fuzz test, so the list shrinks with each step.
 */

/** A broken property of the current readers that a later step of ADR-048 removes. */
export interface KnownMiss {
  readonly rule: `ADR-048: ${string}`;
  /** The step of ADR-048 that switches the path that has the miss. */
  readonly step: 5;
  /** The broken property, as brokenProperties words it. */
  readonly property: RegExp;
  /** The generator commands that show the miss, as the grammar writes them. */
  readonly generator?: RegExp;
  /** The noise lines that show the miss, exactly as the grammar writes them. */
  readonly noise?: readonly string[];
  readonly kinds?: readonly FuzzKind[];
  /** A case that shows the miss: the fuzz test wants it broken until the step removes it. */
  readonly witness: FuzzCase;
}

/**
 * Step 4 removed every miss of the make readers; the list stays for the misses a later step
 * finds, each with a witness the fuzz test wants broken until that step.
 */
export const KNOWN_OLD_READER_MISSES: readonly KnownMiss[] = [];

/** Whether `miss` names the generator command and a noise line of `fuzz`, each it keys to. */
const namesCase = (miss: KnownMiss, fuzz: FuzzCase): boolean =>
  (miss.generator !== undefined || miss.noise !== undefined) &&
  (miss.generator?.test(fuzz.generator) ?? true) &&
  (miss.noise === undefined || fuzz.noise.some((line) => miss.noise?.includes(line)));

/** The known miss that explains a broken property of a fuzz case, or undefined. */
export function knownOldReaderMiss(fuzz: FuzzCase, problem: string): string | undefined {
  const miss = KNOWN_OLD_READER_MISSES.find(
    (entry) =>
      entry.property.test(problem) &&
      namesCase(entry, fuzz) &&
      (entry.kinds === undefined || entry.kinds.includes(fuzz.kind)),
  );
  return miss === undefined ? undefined : `step ${miss.step}: ${miss.rule}`;
}
