import { describe, expect, it } from "vitest";
import { closedDiamondSchemas, generated } from "../growth/enum-base-shapes.js";
import {
  blockGrowth,
  executedBlocks,
  LINEAR_GROWTH_LIMIT,
  SQUARE_GROWTH_LIMIT,
  superlinearSigns,
} from "../support/executed-blocks.js";

/**
 * Reading the `allOf` bases of a place reads each schema once per place: a diamond of `allOf`s
 * (each level two `$ref`s to the level below) and a dense cycle (each schema an `allOf` of all
 * others) once took time exponential in their size, with or without `--enum`. A linear chain
 * (each schema an `allOf` of the one before and a property of its own) took time quadratic in
 * its length: every place read every schema below it, and a chain of unions copied the variant
 * groups below each place. A wide union next to a value list read every part once per variant.
 * A diamond closed into a cycle shares no list between places, so each read must still meet each
 * schema once. The work is the blocks of the sources a whole run executes (`executed-blocks.ts`),
 * not a time: a count is the same on a busy machine.
 */

const SHAPES = new URL("../growth/enum-base-shapes.ts", import.meta.url);

/** The smaller size of each shape; the larger is four times it (`blockGrowth`). */
const CHAIN_LENGTH = 150;
const DIAMOND_LEVELS = 12;
/** The schemas of the smaller dense cycle, squared: its document grows with the square. */
const CYCLE_SIZE = 36;
const NESTED_DEPTH = 6;
const WIDE_UNION_VARIANTS = 1000;
const INLINE_VALUE_PARTS = 100;
/**
 * The blocks each inline value part may spend on each other part: about 50 here and 41 on the
 * speed branch, which builds the same lists (ADR-021 rule 4). A part that reads every other part's
 * decision, as each did before, spends about 128; one that searches each list for a base at a
 * location of its own, 61.
 */
const BLOCKS_PER_PART_PAIR_LIMIT = 55;
/** The enum items of the smaller place with many candidates; it has as many `const` items. */
const INLINE_LITERAL_PARTS = 50;
/**
 * How much the blocks per pair may grow from N to 2N: exact square counts give 1.003, and a scan
 * of the candidates found so far before each new one (a cube) gives 1.24.
 */
const PER_PAIR_GROWTH_LIMIT = 1.1;
/**
 * The counts decide these tests, not the time; this bound only stops a hung run. Each test runs
 * a child process for a few seconds on an idle machine, and several times that under load.
 */
const HANG_GUARD_MS = 120_000;

const growthOf = (name: string, size: number, signal: AbortSignal) =>
  blockGrowth({ module: SHAPES, name }, size, signal);
const signsOf = async (name: string, size: number, signal: AbortSignal) =>
  superlinearSigns(await growthOf(name, size, signal));

describe("allOf bases reading work", { timeout: HANG_GUARD_MS }, () => {
  it("openapiTS reads a long allOf chain under --enum in linear steps", async ({ signal }) => {
    expect(await signsOf("chain", CHAIN_LENGTH, signal)).toEqual([]);
  });

  it("openapiTS reads a long chain of unions under --enum in linear steps", async ({ signal }) => {
    expect(await signsOf("unionChain", CHAIN_LENGTH, signal)).toEqual([]);
  });

  it("openapiTS reads a long chain of own unions under --enum in linear steps", async ({ signal }) => {
    expect(await signsOf("ownUnionChain", CHAIN_LENGTH, signal)).toEqual([]);
  });

  it("openapiTS reads a deep allOf diamond under --enum in linear steps", async ({ signal }) => {
    expect(await signsOf("diamond", DIAMOND_LEVELS, signal)).toEqual([]);
  });

  it("openapiTS reads a deep allOf diamond over a union under --enum in linear steps", async ({ signal }) => {
    expect(await signsOf("unionDiamond", DIAMOND_LEVELS, signal)).toEqual([]);
  });

  it("openapiTS reads a deep allOf diamond without --enum in linear steps", async ({ signal }) => {
    expect(await signsOf("diamondWithoutEnum", DIAMOND_LEVELS, signal)).toEqual([]);
  });

  it("openapiTS reads a deep allOf diamond closed into a cycle in steps square in its size", async ({ signal }) => {
    expect((await growthOf("closedDiamond", DIAMOND_LEVELS, signal)).ratio).toBeLessThan(SQUARE_GROWTH_LIMIT);
  });

  it("openapiTS reads a dense allOf cycle under --enum in steps linear in the document", async ({ signal }) => {
    // The schemas at 2N are not a whole number, so only the ratio is read.
    expect((await growthOf("denseCycle", CYCLE_SIZE, signal)).ratio).toBeLessThan(LINEAR_GROWTH_LIMIT);
  });

  it("openapiTS reads a deep allOf diamond of unions under --enum in linear steps", async ({ signal }) => {
    expect(await signsOf("unionsDiamond", DIAMOND_LEVELS, signal)).toEqual([]);
  });

  it("openapiTS reads unions nested in unions in steps square in the depth", async ({ signal }) => {
    expect((await growthOf("nestedUnions", NESTED_DEPTH, signal)).ratio).toBeLessThan(SQUARE_GROWTH_LIMIT);
  });

  it("openapiTS reads a wide union next to a value list under --enum in linear steps", async ({ signal }) => {
    expect(await signsOf("wideUnion", WIDE_UNION_VARIANTS, signal)).toEqual([]);
  });

  // Each of the N items is a place whose values the union variants list, and each reads the
  // other items as parts that may type its values: the square of the items (ADR-021 rule 4).
  it("openapiTS reads many inline value parts next to a union in steps square in their count", async ({ signal }) => {
    const growth = await growthOf("inlineValueParts", INLINE_VALUE_PARTS, signal);

    expect(growth.ratio).toBeLessThan(SQUARE_GROWTH_LIMIT);
  });

  it("openapiTS spends a few blocks on each pair of inline value parts", async ({ signal }) => {
    const scenario = { module: SHAPES, name: "inlineValueParts" };
    const sizes = [INLINE_VALUE_PARTS, INLINE_VALUE_PARTS * 2];

    const [single = 0, double = 0] = await executedBlocks(scenario, sizes, signal);

    // For blocks a·n² + b·n + c, g(2N) − 2·g(N) is 2·a·N² − c: the linear work drops out.
    const perPair = (double - 2 * single) / (2 * INLINE_VALUE_PARTS ** 2);
    expect(perPair).toBeLessThan(BLOCKS_PER_PART_PAIR_LIMIT);
  });

  // Each enum item reads its candidates, every `const` item, once (`readInlineCandidates`). For
  // blocks a·n² + b·n + c the blocks per pair are a at every size; work per candidate that grows
  // with the list adds a cube, whose blocks per pair double with the size.
  it("openapiTS spends the same blocks on each pair of inline parts with many candidates at any size", async ({
    signal,
  }) => {
    const scenario = { module: SHAPES, name: "inlineLiteralParts" };
    const sizes = [INLINE_LITERAL_PARTS, INLINE_LITERAL_PARTS * 2, INLINE_LITERAL_PARTS * 4];

    const [single = 0, double = 0, quadruple = 0] = await executedBlocks(scenario, sizes, signal);

    const perPair = (small: number, large: number, size: number) => (large - 2 * small) / (2 * size ** 2);
    const growth = perPair(double, quadruple, 2 * INLINE_LITERAL_PARTS) / perPair(single, double, INLINE_LITERAL_PARTS);
    expect(growth).toBeLessThan(PER_PAIR_GROWTH_LIMIT);
  });

  it("openapiTS types every schema of the shapes it counts", async () => {
    const output = await generated(closedDiamondSchemas(DIAMOND_LEVELS));

    expect(output).toContain(`L${DIAMOND_LEVELS - 1}A: `);
  });
});
