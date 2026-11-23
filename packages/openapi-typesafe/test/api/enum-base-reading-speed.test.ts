import { describe, expect, it } from "vitest";
import openapiTS, { astToString, type OpenAPI3, type OpenAPITSOptions } from "../../src/index.js";

/**
 * Reading the `allOf` bases of a place reads each schema once per place: a diamond of `allOf`s
 * (each level two `$ref`s to the level below) and a dense cycle (each schema an `allOf` of all
 * others) once took time exponential in their size, with or without `--enum`. A linear chain
 * (each schema an `allOf` of the one before and a property of its own) took time quadratic in
 * its length: every place read every schema below it. A diamond closed into a cycle shares no
 * list between places, so each read must still meet each schema once.
 */

/** Far above the time these take (tens of milliseconds), far below the time they once took. */
const TIME_LIMIT_MS = 5000;
const DIAMOND_LEVELS = 22;
/** A closed diamond read each schema once per path took 4 s at 22 levels; 24 takes four times. */
const CLOSED_DIAMOND_LEVELS = 24;
const CYCLE_SIZE = 9;
/** Long enough that reading every schema below each place takes far more than the limit. */
const CHAIN_LENGTH = 2400;

const ref = (name: string) => ({ $ref: `#/components/schemas/${name}` });
const modeOf = (values: unknown) => ({ type: "object", properties: { mode: values } });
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

/** A diamond whose bottom also has the top as a base: no list of it is shared between places. */
function closedDiamond(levels: number): Record<string, unknown> {
  const schemas = diamond(levels);
  schemas.L0A = { allOf: [ref(`L${levels - 1}A`), ownMode(0)] };
  return schemas;
}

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
    const own = { type: "object", properties: { mode: { enum: ["a", "b"] }, [`p${index}`]: {} } };
    schemas[`S${index}`] = { allOf: [ref(`S${index - 1}`), own] };
  }
  return schemas;
}

async function timedRun(schemas: Record<string, unknown>, options: OpenAPITSOptions) {
  const components = { schemas };
  const document = { openapi: "3.1.0", info: { title: "t", version: "1" }, paths: {}, components };
  const startedAt = performance.now();
  const output = astToString(await openapiTS(document as OpenAPI3, { silent: true, ...options }));
  return { output, elapsed: performance.now() - startedAt };
}

describe("allOf bases reading speed", () => {
  it("openapiTS types a deep allOf diamond under --enum in bounded time", async () => {
    const { output, elapsed } = await timedRun(diamond(DIAMOND_LEVELS), { enum: true });

    expect(elapsed).toBeLessThan(TIME_LIMIT_MS);
    expect(output).toContain(`L${DIAMOND_LEVELS - 1}A: `);
  });

  it("openapiTS types a deep allOf diamond without --enum in bounded time", async () => {
    const { elapsed } = await timedRun(diamond(DIAMOND_LEVELS), {});

    expect(elapsed).toBeLessThan(TIME_LIMIT_MS);
  });

  it("openapiTS types a deep allOf diamond closed into a cycle in bounded time", async () => {
    const schemas = closedDiamond(CLOSED_DIAMOND_LEVELS);
    const { output, elapsed } = await timedRun(schemas, { enum: true });

    expect(elapsed).toBeLessThan(TIME_LIMIT_MS);
    expect(output).toContain(`L${CLOSED_DIAMOND_LEVELS - 1}A: `);
  });

  it("openapiTS types a long allOf chain under --enum in bounded time", async () => {
    const { output, elapsed } = await timedRun(chain(CHAIN_LENGTH), { enum: true });

    expect(elapsed).toBeLessThan(TIME_LIMIT_MS);
    expect(output).toContain(`S${CHAIN_LENGTH - 1}: `);
  });

  it("openapiTS types a dense allOf cycle under --enum in bounded time", async () => {
    const { output, elapsed } = await timedRun(denseCycle(CYCLE_SIZE), { enum: true });

    expect(elapsed).toBeLessThan(TIME_LIMIT_MS);
    expect(output).toContain(`C${CYCLE_SIZE - 1}: `);
  });
});
