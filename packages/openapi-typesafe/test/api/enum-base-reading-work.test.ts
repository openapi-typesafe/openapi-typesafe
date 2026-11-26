import { describe, expect, it } from "vitest";
import { createDocumentRun } from "../../src/api/document-run.js";
import { defaultGeneratorPorts } from "../../src/api/openapi-ts.js";
import transformSchema from "../../src/api/transform-schema.js";
import { astToString, type OpenAPI3, type OpenAPITSOptions } from "../../src/index.js";
import { CountingWorkMeter, LINEAR_GROWTH_LIMIT, stepGrowth } from "../fakes/counting-work-meter.js";

/**
 * Reading the `allOf` bases of a place reads each schema once per place: a diamond of `allOf`s
 * (each level two `$ref`s to the level below) and a dense cycle (each schema an `allOf` of all
 * others) once took time exponential in their size, with or without `--enum`. A linear chain
 * (each schema an `allOf` of the one before and a property of its own) took time quadratic in
 * its length: every place read every schema below it, and a chain of unions copied the variant
 * groups below each place. A diamond closed into a cycle shares no list between places, so each
 * read must still meet each schema once. The steps are counted (`SchemaContext.workMeter`), not
 * timed: a count is the same on a busy machine.
 */

/** The smaller size of each shape; the larger is four times it (`stepGrowth`). */
const CHAIN_LENGTH = 150;
const DIAMOND_LEVELS = 12;
const CYCLE_SIZE = 6;
const NESTED_DEPTH = 6;
/**
 * The most the steps may grow from N to 4N where they grow with the square of the size, as
 * ADR-021 states for two shapes: a cycle (each place reads each schema of its cycle once, since
 * no list of a cycle is shared between places) and unions nested in unions (each place reads the
 * variant groups and inline bases of every union around it). The square is 16 at four times the
 * size, a cube 64, and an exponential read far more.
 */
const SQUARE_GROWTH_LIMIT = 20;
/**
 * The steps decide these tests, not the time; this bound only stops a hung run. Each test takes
 * well under a second on an idle machine and several under coverage on a loaded one.
 */
const HANG_GUARD_MS = 120_000;

const ref = (name: string) => ({ $ref: `#/components/schemas/${name}` });
const objectOf = (properties: Record<string, unknown>) => ({ type: "object", properties });
const modeOf = (values: unknown) => objectOf({ mode: values });
const ownMode = (index: number) => modeOf({ type: "string", enum: ["a", "b", `v${index}`] });

function diamond(levels: number): Record<string, unknown> {
  const schemas: Record<string, unknown> = { L0A: ownMode(0), L0B: ownMode(1) };
  for (let level = 1; level < levels; level += 1) {
    for (const side of ["A", "B"]) {
      const below = [ref(`L${level - 1}A`), ref(`L${level - 1}B`)];
      schemas[`L${level}${side}`] = { allOf: [...below, modeOf({ enum: ["a"] })] };
    }
  }
  return schemas;
}

/** A diamond whose bottom schema has a union of its own: every place reaches it on many paths. */
function unionDiamond(levels: number): Record<string, unknown> {
  const schemas = diamond(levels);
  schemas.L0A = { ...ownMode(0), oneOf: [modeOf({ enum: ["a"] }), modeOf({ enum: ["b"] })] };
  return schemas;
}

/** A diamond whose every left schema has a union of its own: a place reaches all those below. */
function unionsDiamond(levels: number): Record<string, unknown> {
  const schemas = unionDiamond(levels);
  for (let level = 1; level < levels; level += 1) {
    const left = schemas[`L${level}A`] as Record<string, unknown>;
    schemas[`L${level}A`] = { ...left, oneOf: [modeOf({ enum: ["a"] }), modeOf({ enum: [`v${level}`] })] };
  }
  return schemas;
}

/** A diamond whose bottom also has the top as a base: no list of it is shared between places. */
function closedDiamond(levels: number): Record<string, unknown> {
  const schemas = diamond(levels);
  schemas.L0A = { allOf: [ref(`L${levels - 1}A`), ownMode(0)] };
  return schemas;
}

/** A cycle of `size` schemas, each an `allOf` of all the others: the document grows with size². */
function denseCycle(size: number): Record<string, unknown> {
  const names = Array.from({ length: size }, (_, index) => `C${index}`);
  const entries = names.map((name, index) => {
    const others = names.filter((other) => other !== name).map(ref);
    return [name, { allOf: [...others, ownMode(index)] }];
  });
  return Object.fromEntries(entries);
}

function chain(length: number): Record<string, unknown> {
  const schemas: Record<string, unknown> = { S0: ownMode(0) };
  for (let index = 1; index < length; index += 1) {
    const own = objectOf({ mode: { enum: ["a", "b"] }, [`p${index}`]: {} });
    schemas[`S${index}`] = { allOf: [ref(`S${index - 1}`), own] };
  }
  return schemas;
}

/** A chain whose every level also intersects a union of two variants. */
function unionChain(length: number): Record<string, unknown> {
  const schemas: Record<string, unknown> = { S0: ownMode(0) };
  for (let index = 1; index < length; index += 1) {
    const union = { oneOf: [modeOf({ enum: ["a"] }), modeOf({ enum: ["b"] })] };
    schemas[`S${index}`] = { allOf: [ref(`S${index - 1}`), union, modeOf({ enum: ["a", "b"] })] };
  }
  return schemas;
}

/** A chain whose every level has a union of its own next to its own values. */
function ownUnionChain(length: number): Record<string, unknown> {
  const schemas: Record<string, unknown> = { S0: ownMode(0) };
  for (let index = 1; index < length; index += 1) {
    schemas[`S${index}`] = {
      allOf: [ref(`S${index - 1}`)],
      oneOf: [modeOf({ enum: ["a"] }), modeOf({ enum: ["b"] })],
      ...modeOf({ enum: ["a", "b"] }),
    };
  }
  return schemas;
}

/** Unions nested `depth` deep: `oneOf: [{ allOf: [<inner>, own values] }, …]`. */
function nestedUnions(depth: number): Record<string, unknown> {
  let node: unknown = modeOf({ enum: ["a"] });
  for (let level = 0; level < depth; level += 1) {
    const own = modeOf({ enum: ["a", "b"] });
    node = { oneOf: [{ allOf: [node, own] }, objectOf({ [`k${level}`]: {} })] };
  }
  return { N: node };
}

async function countedRun(
  schemas: Record<string, unknown>,
  options: OpenAPITSOptions,
  meter: CountingWorkMeter,
): Promise<string> {
  const components = { schemas };
  const document = { openapi: "3.1.0", info: { title: "t", version: "1" }, paths: {}, components };
  const runOptions = { silent: true, ...options };
  const ports = { ...(await defaultGeneratorPorts(runOptions)), workMeter: meter };
  const { schema, ctx } = await createDocumentRun(document as OpenAPI3, runOptions, ports);
  return astToString(transformSchema(schema, ctx));
}

/** How many times more steps a shape takes at four times its size. */
async function growthOf(
  shape: (size: number) => Record<string, unknown>,
  size: number,
  options: OpenAPITSOptions = { enum: true },
): Promise<number> {
  const run = (scaled: number, meter: CountingWorkMeter) => countedRun(shape(scaled), options, meter);
  return (await stepGrowth(run, size)).growth;
}

describe("allOf bases reading work", { timeout: HANG_GUARD_MS }, () => {
  it("openapiTS reads a long allOf chain under --enum in linear steps", async () => {
    expect(await growthOf(chain, CHAIN_LENGTH)).toBeLessThan(LINEAR_GROWTH_LIMIT);
  });

  it("openapiTS reads a long chain of unions under --enum in linear steps", async () => {
    expect(await growthOf(unionChain, CHAIN_LENGTH)).toBeLessThan(LINEAR_GROWTH_LIMIT);
  });

  it("openapiTS reads a long chain of own unions under --enum in linear steps", async () => {
    expect(await growthOf(ownUnionChain, CHAIN_LENGTH)).toBeLessThan(LINEAR_GROWTH_LIMIT);
  });

  it("openapiTS reads a deep allOf diamond under --enum in linear steps", async () => {
    expect(await growthOf(diamond, DIAMOND_LEVELS)).toBeLessThan(LINEAR_GROWTH_LIMIT);
  });

  it("openapiTS reads a deep allOf diamond over a union under --enum in linear steps", async () => {
    expect(await growthOf(unionDiamond, DIAMOND_LEVELS)).toBeLessThan(LINEAR_GROWTH_LIMIT);
  });

  it("openapiTS reads a deep allOf diamond without --enum in linear steps", async () => {
    expect(await growthOf(diamond, DIAMOND_LEVELS, {})).toBeLessThan(LINEAR_GROWTH_LIMIT);
  });

  it("openapiTS reads a deep allOf diamond closed into a cycle in steps square in its size", async () => {
    expect(await growthOf(closedDiamond, DIAMOND_LEVELS)).toBeLessThan(SQUARE_GROWTH_LIMIT);
  });

  it("openapiTS reads a dense allOf cycle under --enum in steps linear in the document", async () => {
    // Twice the schemas is about four times the document: each schema lists all the others.
    const run = (scaled: number, meter: CountingWorkMeter) =>
      countedRun(denseCycle(Math.round(Math.sqrt(scaled))), { enum: true }, meter);

    const { growth } = await stepGrowth(run, CYCLE_SIZE * CYCLE_SIZE);

    expect(growth).toBeLessThan(LINEAR_GROWTH_LIMIT);
  });

  it("openapiTS reads a deep allOf diamond of unions under --enum in linear steps", async () => {
    expect(await growthOf(unionsDiamond, DIAMOND_LEVELS)).toBeLessThan(LINEAR_GROWTH_LIMIT);
  });

  it("openapiTS reads unions nested in unions in steps square in the depth", async () => {
    expect(await growthOf(nestedUnions, NESTED_DEPTH)).toBeLessThan(SQUARE_GROWTH_LIMIT);
  });

  it("openapiTS types every schema of the shapes it counts", async () => {
    const output = await countedRun(closedDiamond(DIAMOND_LEVELS), { enum: true }, new CountingWorkMeter());

    expect(output).toContain(`L${DIAMOND_LEVELS - 1}A: `);
  });
});
