import openapiTS, { astToString, type OpenAPI3, type OpenAPITSOptions } from "../../src/index.js";

/**
 * Documents whose `allOf` bases and unions grow with a size, for the growth checks of
 * `test/api/enum-base-reading-work.test.ts`. Each scenario generates one document of `size`
 * units through the real entry point: parse, transform and print.
 */

const ref = (name: string) => ({ $ref: `#/components/schemas/${name}` });
const objectOf = (properties: Record<string, unknown>) => ({ type: "object", properties });
const modeOf = (values: unknown) => objectOf({ mode: values });
const ownMode = (index: number) => modeOf({ type: "string", enum: ["a", "b", `v${index}`] });

/** Each level two schemas, each an `allOf` of both schemas of the level below. */
function diamondSchemas(levels: number): Record<string, unknown> {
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
function unionDiamondSchemas(levels: number): Record<string, unknown> {
  const schemas = diamondSchemas(levels);
  schemas.L0A = { ...ownMode(0), oneOf: [modeOf({ enum: ["a"] }), modeOf({ enum: ["b"] })] };
  return schemas;
}

/** A diamond whose every left schema has a union of its own: a place reaches all those below. */
function unionsDiamondSchemas(levels: number): Record<string, unknown> {
  const schemas = unionDiamondSchemas(levels);
  for (let level = 1; level < levels; level += 1) {
    const left = schemas[`L${level}A`] as Record<string, unknown>;
    const oneOf = [modeOf({ enum: ["a"] }), modeOf({ enum: [`v${level}`] })];
    schemas[`L${level}A`] = { ...left, oneOf };
  }
  return schemas;
}

/** A diamond whose bottom also has the top as a base: no list of it is shared between places. */
export function closedDiamondSchemas(levels: number): Record<string, unknown> {
  const schemas = diamondSchemas(levels);
  schemas.L0A = { allOf: [ref(`L${levels - 1}A`), ownMode(0)] };
  return schemas;
}

/** A cycle of `size` schemas, each an `allOf` of all the others: the document grows with size². */
function denseCycleSchemas(size: number): Record<string, unknown> {
  const names = Array.from({ length: size }, (_, index) => `C${index}`);
  const entries = names.map((name, index) => {
    const others = names.filter((other) => other !== name).map(ref);
    return [name, { allOf: [...others, ownMode(index)] }];
  });
  return Object.fromEntries(entries);
}

/** Each schema an `allOf` of the one before and a property of its own. */
function chainSchemas(length: number): Record<string, unknown> {
  const schemas: Record<string, unknown> = { S0: ownMode(0) };
  for (let index = 1; index < length; index += 1) {
    const own = objectOf({ mode: { enum: ["a", "b"] }, [`p${index}`]: {} });
    schemas[`S${index}`] = { allOf: [ref(`S${index - 1}`), own] };
  }
  return schemas;
}

/** A chain whose every level also intersects a union of two variants. */
function unionChainSchemas(length: number): Record<string, unknown> {
  const schemas: Record<string, unknown> = { S0: ownMode(0) };
  for (let index = 1; index < length; index += 1) {
    const union = { oneOf: [modeOf({ enum: ["a"] }), modeOf({ enum: ["b"] })] };
    schemas[`S${index}`] = { allOf: [ref(`S${index - 1}`), union, modeOf({ enum: ["a", "b"] })] };
  }
  return schemas;
}

/** A chain whose every level has a union of its own next to its own values. */
function ownUnionChainSchemas(length: number): Record<string, unknown> {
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
function nestedUnionsSchemas(depth: number): Record<string, unknown> {
  let node: unknown = modeOf({ enum: ["a"] });
  for (let level = 0; level < depth; level += 1) {
    const own = modeOf({ enum: ["a", "b"] });
    node = { oneOf: [{ allOf: [node, own] }, objectOf({ [`k${level}`]: {} })] };
  }
  return { N: node };
}

/** One place: a value list in its `allOf` next to a union of `size` inline variants. */
function wideUnionSchemas(size: number): Record<string, unknown> {
  const variants = Array.from({ length: size }, (_, index) => modeOf({ enum: [`v${index}`, "a"] }));
  return { P: { allOf: [modeOf({ enum: ["a"] })], oneOf: variants } };
}

/**
 * One place: `size` inline `allOf` items that each list the values of a union next to them, so
 * each variant reads every item as a part that may type its values.
 */
function inlineValuePartsSchemas(size: number): Record<string, unknown> {
  const items = Array.from({ length: size }, (_, index) => ownMode(index));
  return { P: { allOf: items, oneOf: [modeOf({ enum: ["a"] }), modeOf({ enum: ["b"] })] } };
}

/**
 * One place: `size` inline `allOf` items that list a value as an enum, then `size` that give it
 * as a `const`. Each enum item is a place with later parts, and every `const` item types its value
 * in another form without ending the list, so each enum item has `size` candidates
 * (`readInlineCandidates`).
 */
function inlineLiteralPartsSchemas(size: number): Record<string, unknown> {
  const enums = Array.from({ length: size }, () => modeOf({ type: "string", enum: ["a"] }));
  const literals = Array.from({ length: size }, () => modeOf({ const: "a" }));
  return { P: { allOf: [...enums, ...literals] } };
}

/** The types the generator prints for these schemas. */
export async function generated(
  schemas: Record<string, unknown>,
  options: OpenAPITSOptions = { enum: true },
): Promise<string> {
  const components = { schemas };
  const document = { openapi: "3.1.0", info: { title: "t", version: "1" }, paths: {}, components };
  return astToString(await openapiTS(document as OpenAPI3, { silent: true, ...options }));
}

export const chain = (size: number) => generated(chainSchemas(size));
export const unionChain = (size: number) => generated(unionChainSchemas(size));
export const ownUnionChain = (size: number) => generated(ownUnionChainSchemas(size));
export const diamond = (size: number) => generated(diamondSchemas(size));
export const diamondWithoutEnum = (size: number) => generated(diamondSchemas(size), {});
export const unionDiamond = (size: number) => generated(unionDiamondSchemas(size));
export const unionsDiamond = (size: number) => generated(unionsDiamondSchemas(size));
export const closedDiamond = (size: number) => generated(closedDiamondSchemas(size));
export const nestedUnions = (size: number) => generated(nestedUnionsSchemas(size));
export const wideUnion = (size: number) => generated(wideUnionSchemas(size));
export const inlineValueParts = (size: number) => generated(inlineValuePartsSchemas(size));
export const inlineLiteralParts = (size: number) => generated(inlineLiteralPartsSchemas(size));
/** Twice the schemas is about four times the document: each schema lists all the others. */
export const denseCycle = (size: number) =>
  generated(denseCycleSchemas(Math.round(Math.sqrt(size))));
