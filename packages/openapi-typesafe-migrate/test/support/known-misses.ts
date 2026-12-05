import type { FuzzCase, FuzzKind } from "./shell-fuzz.js";
import type { ProjectFiles } from "./shell-fuzz-tool.js";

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

/**
 * A gap of the readers against ADR-015 that predates the refactor and that no fuzz property
 * shows, since the oracle sets no make variable from the environment: rc.16 and the base decide
 * the witness the same wrong way. The test wants the witness decided `now` until the step.
 */
export interface KnownGap {
  readonly rule: `ADR-015: ${string}`;
  readonly step: 4;
  /** A project of its own, or a recorded fixture project by its index. */
  readonly witness:
    | { readonly project: ProjectFiles; readonly path: string }
    | { readonly fixture: number; readonly path: string };
  readonly now: "nothing";
  readonly wanted: "reported";
}

const GAP_MANIFEST = JSON.stringify({ devDependencies: { "openapi-typescript": "^7.0.0" } });
const makefileGap = (makefile: string) => ({
  project: { files: { "package.json": GAP_MANIFEST, Makefile: makefile }, unlisted: {} },
  path: "Makefile",
});
const OUTSIDE_VALUE_RULE =
  "ADR-015: a make variable that only the environment or ?= sets may hold the generator, so " +
  "the flags after it are reported";

export const KNOWN_GAPS: readonly KnownGap[] = [
  {
    rule: `${OUTSIDE_VALUE_RULE} (a variable no line sets)`,
    step: 4,
    witness: makefileGap("gen:\n\t$(GEN) a.yaml -it\n"),
    now: "nothing",
    wanted: "reported",
  },
  {
    rule: `${OUTSIDE_VALUE_RULE} (a ?= value)`,
    step: 4,
    witness: makefileGap("GEN ?= npx foo\ngen:\n\t$(GEN) a.yaml -it\n"),
    now: "nothing",
    wanted: "reported",
  },
  {
    // 187 KB of assignments, then `sh:` and `$(DC) exec -it app sh` with DC set by no line.
    rule: `${OUTSIDE_VALUE_RULE} (fixture 132, after an -include and 18000 assignments)`,
    step: 4,
    witness: { fixture: 132, path: "Makefile" },
    now: "nothing",
    wanted: "reported",
  },
];
