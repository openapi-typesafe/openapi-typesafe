import openapiTS, { astToString, type OpenAPI3, type OpenAPITSOptions } from "../../src/index.js";
import { documentWith } from "../defensive/defensive-helpers.js";

/** Discriminators of many members, through the real entry point. */

const SCHEMAS = "#/components/schemas/";
const ref = (name: string) => ({ $ref: SCHEMAS + name });

/** A discriminator owner of one string property whose mapping names every member. */
function ownerOf(propertyName: string, names: readonly string[]): Record<string, unknown> {
  return {
    type: "object",
    required: [propertyName],
    properties: { [propertyName]: { type: "string" } },
    discriminator: {
      propertyName,
      mapping: Object.fromEntries(names.map((name) => [`${propertyName}${name}`, SCHEMAS + name])),
    },
  };
}

/**
 * An owner `Pet` whose `mapping` names `size` members, each an `allOf` of `Pet` (the inherited
 * form) and a property of its own; `Pet` itself `allOf`s an owner `Animal` of another property
 * whose mapping names every member too.
 */
function inheritedMembersSchemas(size: number): Record<string, unknown> {
  const names = Array.from({ length: size }, (_, at) => `M${at}`);
  const members = names.map((name, at) => [
    name,
    { allOf: [ref("Pet"), { type: "object", properties: { [`p${at}`]: { type: "string" } } }] },
  ]);
  return {
    Pet: { ...ownerOf("kind", names), allOf: [ref("Animal")] },
    Animal: ownerOf("family", names),
    ...Object.fromEntries(members),
  };
}

/**
 * An owner whose `mapping` and `oneOf` name `size` members, each of whose discriminator property
 * allows another value than its mapping key: every member conflicts.
 */
function conflictingMembersSchemas(size: number): Record<string, unknown> {
  const names = Array.from({ length: size }, (_, at) => `Member${at}`);
  // A new object per member: the run still patches the discriminator value into the schema object
  // it was given (an open bug, fixed on its own), so one object shared by every member, as YAML
  // anchors give, would print another member's value.
  const member = () => ({
    type: "object",
    properties: { kind: { type: "string", enum: ["other"] } },
  });
  return {
    Owner: {
      discriminator: {
        propertyName: "kind",
        mapping: Object.fromEntries(names.map((name) => [name, SCHEMAS + name])),
      },
      oneOf: names.map(ref),
    },
    ...Object.fromEntries(names.map((name) => [name, member()])),
  };
}

async function generated(schemas: Record<string, unknown>, options: unknown): Promise<string> {
  const document = documentWith(schemas) as unknown as OpenAPI3;
  const given = (options ?? {}) as OpenAPITSOptions;
  return astToString(await openapiTS(document, { silent: true, ...given }));
}

/** An inherited discriminator of `size` mapped members, under the options given as input. */
export const inheritedMembersRun = (size: number, options: unknown) =>
  generated(inheritedMembersSchemas(size), options);

/** A discriminator of `size` members that each conflict with the mapping. */
export const conflictingMembersRun = (size: number, options: unknown) =>
  generated(conflictingMembersSchemas(size), options);
