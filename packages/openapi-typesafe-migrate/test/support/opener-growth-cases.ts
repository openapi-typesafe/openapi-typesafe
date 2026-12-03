import { lexShell, nestedTokens, wordsOf } from "../../src/domain/shell-lexer/shell-lexer.js";
import type { GrowthCase } from "./growth-cases.js";
import { REFACTOR_STEP_DONE } from "./known-regressions.js";
import { READER_FILES, stepsOf } from "./reader-growth-cases.js";

/**
 * One growth case per opener and per front-end (ADR-048 step 0): N lines that each open the
 * opener and never close it, then one line of N openers, around a generator command, so a
 * reader that looks for the close of each opener to the end of its text shows square work.
 * Cases the current readers fail are listed with the ADR-048 step that removes the reader;
 * work-growth.test.ts wants those to fail until then, so the list shrinks with each step.
 */

/** The openers of shell, make, just and CI text that a reader must find the close of. */
export const OPENERS = ["${", "$((", "$(", "`", '"', "A=(", "${{", "{{", "$${"] as const;
export type Opener = (typeof OPENERS)[number];

const BASE = 400;
const GENERATOR_LINE = "npx openapi-typescript a.yaml -o a.ts";

/** The lines of a case of `size` openers: one per line, then all on one line. */
export function openerLines(opener: Opener, size: number): string[] {
  const line = `echo ${opener}x`;
  return [
    GENERATOR_LINE,
    ...Array.from({ length: size }, () => line),
    Array.from({ length: size }, () => line).join(" "),
  ];
}

/** The case of the front-end of `READER_FILES` named `reader`, for one opener. */
const readerCase =
  (reader: string, opener: Opener) =>
  (size: number): Promise<number> =>
    stepsOf(READER_FILES[reader]?.(openerLines(opener, size)) ?? {});

/** The case of an ignored file that a Makefile includes, for one opener. */
const ignoredCase =
  (opener: Opener) =>
  (size: number): Promise<number> =>
    stepsOf(
      { Makefile: "-include .env\ngen:\n\t$(GEN) a.yaml -it\n" },
      {
        ".env": openerLines(opener, size)
          .map((line, index) => `A${index} := ${line}\n`)
          .join(""),
      },
    );

/** The new lexer on the text of a case: both passes over the whole text. */
const lexerCase =
  (opener: Opener) =>
  (size: number): number =>
    lexShell({ text: openerLines(opener, size).join("\n") }).tokens.length;

/**
 * The cases the current readers fail, each with the step of ADR-048 that switches its front-end
 * to the lexer; the key is the case name of `OPENER_GROWTH_CASES`.
 */
const caseName = (opener: Opener, frontEnd: string): string =>
  `the opener ${opener} left open in ${frontEnd}`;

/** The step of ADR-048 that moves each front-end to the lexer. */
const STEP_OF_FRONT_END: Readonly<Record<string, number>> = {
  "a shell script": 2,
  "package.json scripts": 2,
  "justfile recipes": 3,
  "Dockerfile RUN lines": 3,
  "GitHub workflow steps": 3,
  "GitLab CI scripts": 3,
  "compose commands": 3,
  "Makefile recipes": 4,
  "Makefile eval text": 4,
  "an ignored file": 5,
};

const ALL_FRONT_ENDS = Object.keys(STEP_OF_FRONT_END);

/**
 * The front-ends whose old reader does square work on an opener (measured on 2026-11-29 at the
 * tip of step 1: 10 to 16 times the blocks from N to 4N, where linear work gives 4).
 */
const SQUARE_FRONT_ENDS: Readonly<Partial<Record<Opener, readonly string[]>>> = {
  "${": ALL_FRONT_ENDS,
  "$((": ALL_FRONT_ENDS,
  "A=(": ALL_FRONT_ENDS.filter((frontEnd) => frontEnd !== "an ignored file"),
  "${{": ALL_FRONT_ENDS,
  "$${": ALL_FRONT_ENDS,
  "{{": ["justfile recipes"],
};

/** The square cases of the front-ends that a step not done yet switches. */
export const EXPECTED_GROWTH_FAILURES: Readonly<Record<string, number>> = Object.fromEntries(
  Object.entries(SQUARE_FRONT_ENDS).flatMap(([opener, frontEnds]) =>
    (frontEnds ?? [])
      .map((frontEnd) => [caseName(opener as Opener, frontEnd), STEP_OF_FRONT_END[frontEnd] ?? 0])
      .filter(([, step]) => (step as number) > REFACTOR_STEP_DONE),
  ),
);

/** Substitutions nested `size` deep, each level's script read by the lexer once. */
function nestedLexerCase(size: number): number {
  const text = `${"$(a ".repeat(size)}x${")".repeat(size)}`;
  const script = lexShell({ text });
  let count = 0;
  let tokens = script.tokens;
  while (tokens.length > 0) {
    count += tokens.length;
    const part = wordsOf(tokens)
      .flatMap((word) => word.parts)
      .find((found) => found.kind === "subst");
    tokens = part?.kind === "subst" ? nestedTokens(script, part) : [];
  }
  return count;
}

/**
 * One eval line of `size` words before the generator (`eval x x … npx …`): bash joins the words
 * into one script, which the reader reads once, not once per word.
 */
const wideEvalCase =
  (reader: string) =>
  (size: number): Promise<number> =>
    stepsOf(READER_FILES[reader]?.([`eval ${"x ".repeat(size)}${GENERATOR_LINE}`]) ?? {});

/**
 * `size` lines whose substitution fills a script that a shell reads (`sh -c "x $(…)"`): each
 * filled text is checked against the commands read once, not against every finding.
 */
const filledHoleCase =
  (reader: string) =>
  (size: number): Promise<number> =>
    stepsOf(
      READER_FILES[reader]?.(
        Array.from({ length: size }, () => `sh -c "x $(${GENERATOR_LINE}) $(echo openapi-fetch)"`),
      ) ?? {},
    );

/**
 * `size` here-documents that substitutions write into eval text: each is matched to the
 * substitution that holds it once, not against every substitution.
 */
const filledHeredocCase =
  (reader: string) =>
  (size: number): Promise<number> =>
    stepsOf(
      READER_FILES[reader]?.(
        Array.from({ length: size }, () => `eval "$(cat <<EOF\n${GENERATOR_LINE}\\$V\nEOF\n)"`),
      ) ?? {},
    );

/** `size` lines whose echo or printf text a second shell reads, by substitution or pipe. */
const writtenTextCase =
  (reader: string) =>
  (size: number): Promise<number> =>
    stepsOf(
      READER_FILES[reader]?.(
        Array.from({ length: size }, (_, index) =>
          index % 2 === 0
            ? `eval "$(echo npx 'openapi-typescript$V' a.yaml -it)"`
            : `printf '%s ' npx 'openapi-typescript$V' a.yaml -it | sh`,
        ),
      ) ?? {},
    );

/** The readers that read eval text as a script since step 2. */
const EVAL_READERS = ["a shell script", "package.json scripts"];

/** The growth cases of every opener in every front-end and in the new lexer. */
export const OPENER_GROWTH_CASES: Readonly<Record<string, GrowthCase>> = {
  ...Object.fromEntries(
    OPENERS.flatMap((opener) => [
      ...Object.keys(READER_FILES).map((reader) => [
        caseName(opener, reader),
        { base: BASE, run: readerCase(reader, opener) },
      ]),
      [caseName(opener, "an ignored file"), { base: BASE, run: ignoredCase(opener) }],
      [caseName(opener, "the shell lexer"), { base: 4 * BASE, run: lexerCase(opener) }],
    ]),
  ),
  "substitutions nested in the shell lexer": { base: 4 * BASE, run: nestedLexerCase },
  ...Object.fromEntries(
    EVAL_READERS.map((reader) => [
      `a wide eval line in ${reader}`,
      { base: BASE, run: wideEvalCase(reader) },
    ]),
  ),
  ...Object.fromEntries(
    EVAL_READERS.map((reader) => [
      `scripts filled by substitutions in ${reader}`,
      { base: BASE, run: filledHoleCase(reader) },
    ]),
  ),
  ...Object.fromEntries(
    EVAL_READERS.map((reader) => [
      `eval text filled by here-documents in ${reader}`,
      { base: BASE, run: filledHeredocCase(reader) },
    ]),
  ),
  ...Object.fromEntries(
    EVAL_READERS.map((reader) => [
      `echo and printf text that a second shell reads in ${reader}`,
      { base: BASE, run: writtenTextCase(reader) },
    ]),
  ),
};
