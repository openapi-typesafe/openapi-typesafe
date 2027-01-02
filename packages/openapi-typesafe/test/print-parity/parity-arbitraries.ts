import { pascalCase } from "change-case";
import * as fc from "fast-check";
import ts from "typescript";
import { HANG_STOPS } from "../../../../vitest.limits.js";
import { irObject } from "../../src/domain/ir/constructors.js";
import type { IrMember, IrType, IrTypeAliasDeclaration } from "../../src/domain/ir/nodes.js";
import { astToString } from "../../src/index.js";
import type { GlobalContext, OpenAPITSOptions, TransformNodeOptions } from "../../src/types.js";
import { DEFAULT_CTX } from "../test-helpers.js";
import {
  enumCache,
  JS_PROPERTY_INDEX_INVALID_CHARS_RE,
  NULL,
  stringToAST,
  tsUnion,
} from "./original/lib/ts.js";

/**
 * Shared inputs of the parity tests (ENGINEERING_PLAN Phase 5): random schemas, option flags,
 * callbacks and documents, and a runner that prints what a legacy-signature transformer returns.
 * Set PARITY_RUNS to run more cases.
 */

export const RUNS = Number(process.env.PARITY_RUNS ?? 3_000);
/**
 * The run counts are bounded (RUNS), so a parity test's time depends only on the machine's load,
 * and its timeout only stops a hung run. A single-node test takes about 1.1 ms per run with
 * coverage on an idle machine (2026-11-02: 3351 ms for 3000 runs) and up to 11 ms per run under
 * coverage at a load of 94 to 163 (2026-11-26: 33.8 s for 3000 runs of the path transformer,
 * which then failed a 30 s budget). 50 ms per run leaves four times the room above that.
 */
const MS_PER_RUN_BUDGET = 50;
export const TIMEOUT_MS = Math.max(HANG_STOPS.testTimeout, RUNS * MS_PER_RUN_BUDGET);
export const KEYS = ["a", "b", "c-d", "1", "$x", "é"] as const;
/**
 * The `$ref` targets of generated schemas. `E` lists values the generated enums list too, so an
 * `allOf` item or a union variant can be a `$ref` to an enum that meets the place's values.
 */
export const REFS = [
  "#/components/schemas/A",
  "#/components/schemas/B",
  "#/components/schemas/C",
  "#/components/schemas/E",
] as const;
export const PATHS = [
  "#/components/schemas/Root",
  "#/components/schemas/B",
  "#/paths/~1items/get/requestBody/content/application~1json/schema",
  "#/components/schemas/Root/properties/a/anyOf/0",
] as const;

export const DOCUMENTS: Readonly<Record<string, unknown>> = {
  "#/components/schemas/A": { type: "object", properties: { a: { type: "string" }, b: {} } },
  "#/components/schemas/B": {
    type: "object",
    properties: { kind: { type: "string" } },
    deprecated: true,
  },
  "#/components/schemas/C": { type: "string" },
  "#/components/schemas/E": { type: "string", enum: ["x", "ünïcode"] },
  "#/components/parameters/Id": {
    name: "id",
    in: "path",
    required: true,
    schema: { type: "string" },
  },
  "#/components/parameters/Old": { name: "old", in: "query", deprecated: true },
  "#/components/parameters/Alias": { $ref: "#/components/parameters/Id", in: "path" },
  "#/components/parameters/Count": {
    name: "count",
    in: "path",
    required: true,
    schema: { type: "integer" },
  },
  "#/components/requestBodies/Body": {
    required: true,
    content: { "application/json": { schema: { type: "string" } } },
  },
  "#/components/requestBodies/Optional": { content: {} },
  "#/paths/~1old/get": {
    deprecated: true,
    parameters: [{ name: "flag", in: "path", schema: { type: "boolean" } }],
  },
  "#/paths/~1new/get": {
    operationId: "getNew",
    parameters: [{ $ref: "#/components/parameters/Count" }],
  },
};

export const text = fc.constantFrom("", "x", "Line one\nline two", "a */ b", "ünïcode");
// Task 7.4 fixes `--enum` output for an empty value and for line breaks in member descriptions on
// purpose (upstream #2807, #2838; test/api/enum-invalid-output.test.ts), so enums leave them out.
const enumValueText = fc.constantFrom("x", "Line one\nline two", "a */ b", "ünïcode");
const enumDescriptionText = fc.constantFrom("", "x", "a */ b", "ünïcode");
export const key = fc.constantFrom(...KEYS);

/**
 * Whether an object's index signature holds more than one schema's type: properties next to a
 * typed `additionalProperties` or `patternProperties`, or both of these.
 */
function hasWidenedIndexSignature(object: {
  readonly properties?: object;
  readonly additionalProperties?: unknown;
  readonly patternProperties?: object;
}): boolean {
  const hasKeys = (value: unknown) =>
    typeof value === "object" && value !== null && Object.keys(value).length > 0;
  const hasValue = hasKeys(object.additionalProperties);
  const hasPatterns = hasKeys(object.patternProperties);
  return (hasKeys(object.properties) && (hasValue || hasPatterns)) || (hasValue && hasPatterns);
}

export function schemaArbitrary(): fc.Arbitrary<unknown> {
  const { schema } = fc.letrec((tie) => ({
    schema: fc.oneof(
      { depthSize: "small", withCrossShrink: true },
      // Invalid and boolean schemas are rare in documents; they only check that errors match.
      {
        weight: 1,
        arbitrary: fc.oneof(
          { weight: 8, arbitrary: fc.constant(true) },
          fc.constant(false),
          fc.constant(null),
        ),
      },
      { weight: 2, arbitrary: fc.record({ $ref: fc.constantFrom(...REFS) }) },
      { weight: 4, arbitrary: tie("primitive") },
      { weight: 3, arbitrary: tie("enum") },
      { weight: 2, arbitrary: tie("array") },
      { weight: 3, arbitrary: tie("object") },
      { weight: 2, arbitrary: tie("composition") },
    ),
    primitive: fc.record(
      {
        type: fc.oneof(
          fc.constantFrom("string", "number", "integer", "boolean", "null", "object"),
          fc.uniqueArray(fc.constantFrom("string", "number", "null", "boolean", "array"), {
            minLength: 1,
            maxLength: 3,
          }),
        ),
        format: fc.constantFrom("binary", "date-time", "int64"),
        description: text,
        title: text,
        default: fc.oneof(text, fc.integer(), fc.constant(null)),
        example: fc.oneof(text, fc.record({ a: fc.integer() })),
        nullable: fc.boolean(),
        deprecated: fc.boolean(),
        readOnly: fc.boolean(),
        writeOnly: fc.boolean(),
        // No `const: null`: the original typed it `unknown`, and it is `null` on purpose now
        // (test/api/const-null.test.ts).
        const: fc.oneof(text, fc.integer()),
        oneOf: fc.array(tie("schema"), { maxLength: 2 }),
      },
      { requiredKeys: ["type"] },
    ),
    enum: fc.record(
      {
        type: fc.constantFrom("string", "number", "object", undefined),
        enum: fc.array(
          fc.oneof(
            enumValueText,
            fc.integer({ min: -3, max: 3 }),
            fc.constant(null),
            fc.record({ a: fc.integer() }),
          ),
          {
            maxLength: 4,
          },
        ),
        nullable: fc.boolean(),
        additionalProperties: fc.boolean(),
        "x-enum-varnames": fc.array(fc.constantFrom("One", "Two"), { maxLength: 2 }),
        "x-enum-descriptions": fc.array(enumDescriptionText, { maxLength: 2 }),
      },
      { requiredKeys: ["enum"] },
    ),
    array: fc.record(
      {
        type: fc.constant("array"),
        items: fc.oneof(tie("schema"), fc.array(tie("schema"), { maxLength: 2 })),
        prefixItems: fc.array(tie("schema"), { maxLength: 2 }),
        minItems: fc.integer({ min: -1, max: 4 }),
        maxItems: fc.integer({ min: -1, max: 4 }),
        nullable: fc.boolean(),
      },
      { requiredKeys: ["type"] },
    ),
    // Objects have no `$defs`: the original printed it as a required member (legacy bug 17,
    // upstream #2664), and the fix makes it optional on purpose (test/api/defs-types.test.ts).
    // Nor properties next to a typed index signature: its type now takes the property types it
    // does not admit (test/transform/schema-object/object.test.ts, test/api/index-signature-
    // property-types.test.ts). Nor `additionalProperties` next to `patternProperties`: the
    // `--enum-values` array of such a value is typed by its values, since `[string]` reads the
    // union (test/api/enum-values-record-values.test.ts).
    object: fc
      .record(
        {
          type: fc.constantFrom("object", undefined),
          properties: fc.dictionary(key, tie("schema"), { maxKeys: 3 }),
          required: fc.uniqueArray(key, { maxLength: 3 }),
          additionalProperties: fc.oneof(fc.boolean(), fc.constant({}), tie("schema")),
          patternProperties: fc.dictionary(fc.constantFrom("^a", "^b"), tie("schema"), {
            maxKeys: 2,
          }),
          nullable: fc.boolean(),
          description: text,
        },
        { requiredKeys: [] },
      )
      .filter((object) => !hasWidenedIndexSignature(object)),
    composition: fc.record(
      {
        type: fc.constantFrom("object", "string", undefined),
        allOf: fc.array(tie("schema"), { maxLength: 3 }),
        anyOf: fc.array(tie("schema"), { maxLength: 2 }),
        oneOf: fc.array(tie("schema"), { maxLength: 3 }),
        required: fc.uniqueArray(key, { maxLength: 2 }),
        discriminator: fc.record({ propertyName: fc.constantFrom("kind", "type") }),
        properties: fc.dictionary(key, tie("schema"), { maxKeys: 2 }),
        nullable: fc.boolean(),
      },
      { requiredKeys: [] },
    ),
  }));
  return schema;
}

const MEDIA_TYPES = ["application/json", "text/plain", "a/b~c", "*/*"] as const;
const nestedSchema = schemaArbitrary();

/** A media type object, or a `$ref` in its place. */
export const mediaTypeArbitrary = fc.oneof(
  {
    weight: 3,
    arbitrary: fc.record(
      { schema: nestedSchema, description: text, deprecated: fc.boolean() },
      { requiredKeys: [] },
    ),
  },
  fc.record({ $ref: fc.constantFrom(...REFS) }),
);

/** A `content` map. */
export const contentArbitrary = fc.dictionary(fc.constantFrom(...MEDIA_TYPES), mediaTypeArbitrary, {
  maxKeys: 3,
});

export const headerArbitrary = fc.record(
  {
    schema: nestedSchema,
    content: contentArbitrary,
    required: fc.boolean(),
    deprecated: fc.boolean(),
    description: text,
  },
  { requiredKeys: [] },
);

/** Deterministic callbacks, each one exercising a different callback contract. */
function multiLineType(isParsed: boolean): ts.TypeNode {
  if (isParsed) {
    const [alias] = stringToAST("type X = {\n  a: string;\n  b: { c: `x` };\n};");
    return (alias as ts.TypeAliasDeclaration).type;
  }
  const member = ts.factory.createPropertySignature(undefined, "z", undefined, NULL);
  return ts.factory.createParenthesizedType(ts.factory.createTypeLiteralNode([member]));
}

export const CALLBACK_SETS: readonly Partial<OpenAPITSOptions>[] = [
  {},
  {
    transform(schema) {
      if (schema.format === "binary") {
        return ts.factory.createTypeReferenceNode("Blob");
      }
      if (schema.format === "date-time") {
        return { schema: ts.factory.createTypeReferenceNode("Date"), questionToken: true };
      }
      // Parsed and explicitly parenthesized multi-line nodes are kept as raw text.
      return schema.format === "int64" ? multiLineType(schema.nullable === true) : undefined;
    },
  },
  {
    postTransform(type, options) {
      return options.path?.endsWith("/a") ? tsUnion([type, NULL]) : undefined;
    },
  },
  {
    transformProperty(property, schema) {
      if (!schema || typeof schema !== "object" || !("readOnly" in schema)) {
        return undefined;
      }
      const updated = ts.factory.updatePropertySignature(
        property,
        [ts.factory.createModifier(ts.SyntaxKind.ReadonlyKeyword)],
        property.name,
        undefined,
        property.type,
      );
      ts.addSyntheticLeadingComment(
        updated,
        ts.SyntaxKind.MultiLineCommentTrivia,
        "* @readonly ",
        true,
      );
      return updated;
    },
  },
];

export const OPTION_KEYS = [
  "additionalProperties",
  "alphabetize",
  "arrayLength",
  "conditionalEnums",
  "dedupeEnums",
  "defaultNonNullable",
  "emptyObjectsUnknown",
  "enum",
  "enumValues",
  "excludeDeprecated",
  "immutable",
  "propertiesRequiredByDefault",
  "readWriteMarkers",
  "generatePathParams",
  "pathParamsAsTypes",
  "rootTypes",
  "rootTypesNoSchemaPrefix",
  "rootTypesKeepCasing",
  "exportType",
  "makePathsEnum",
] as const;

export const contextInput = fc.record({
  flags: fc.record(
    Object.fromEntries(OPTION_KEYS.map((name) => [name, fc.boolean()])) as Record<
      (typeof OPTION_KEYS)[number],
      fc.Arbitrary<boolean>
    >,
  ),
  callbacks: fc.integer({ min: 0, max: CALLBACK_SETS.length - 1 }),
  path: fc.constantFrom(...PATHS),
  isFromAdditionalProperties: fc.boolean(),
  hasDiscriminator: fc.boolean(),
  handledRefs: fc.subarray([...REFS, ...PATHS]),
});

export type ContextInput = typeof contextInput extends fc.Arbitrary<infer T> ? T : never;

/**
 * The input of a pinned counterexample (`examples`): the given options on, every other one off,
 * no callbacks, at the root schema, as fast-check shrinks a failure.
 */
export function pinnedInput(flags: Partial<ContextInput["flags"]>): ContextInput {
  const none = Object.fromEntries(OPTION_KEYS.map((name) => [name, false]));
  return {
    flags: { ...none, ...flags } as ContextInput["flags"],
    callbacks: 0,
    path: "#/components/schemas/Root",
    isFromAdditionalProperties: false,
    hasDiscriminator: false,
    handledRefs: [],
  };
}

export function createContext(input: ContextInput): GlobalContext {
  const callbacks = CALLBACK_SETS[input.callbacks] ?? {};
  return {
    ...DEFAULT_CTX,
    ...input.flags,
    ...callbacks,
    injectFooter: [],
    resolve: <T>(ref: string) => DOCUMENTS[ref] as T | undefined,
    discriminators: {
      objects: input.hasDiscriminator
        ? {
            "#/components/schemas/B": {
              propertyName: "kind",
              mapping: { b: "#/components/schemas/B" },
            },
            "#/components/schemas/Root": { propertyName: "type" },
          }
        : {},
      refsHandled: [...input.handledRefs],
    },
  } as GlobalContext;
}

/**
 * Start the original's module-level enum state fresh, as the ported code starts each run: the
 * dedupe cache and the `lastIndex` of the global regex its enum naming tests with.
 */
export function resetLegacyEnumState(): void {
  enumCache.clear();
  JS_PROPERTY_INDEX_INVALID_CHARS_RE.lastIndex = 0;
}

/** Print the type `build` returns with the footer it added, or the error message. */
/** IR nodes have a string `kind`; TypeScript nodes have a numeric `SyntaxKind`. */
function isIr(node: { kind: unknown }): boolean {
  return typeof node.kind === "string";
}

/** `type T = ...`: IR for a ported transformer, TypeScript for an original one. */
function aliasOf(type: IrType | ts.TypeNode): IrTypeAliasDeclaration | ts.TypeAliasDeclaration {
  if (isIr(type)) {
    return { kind: "typeAlias", name: "T", isExported: false, type: type as IrType, comments: [] };
  }
  return ts.factory.createTypeAliasDeclaration(undefined, "T", undefined, type as ts.TypeNode);
}

/** A member list as an object type, so it prints like any type (IR or TypeScript). */
export function objectOf(
  members: readonly IrMember[] | readonly ts.TypeElement[],
): IrType | ts.TypeNode {
  const [first] = members;
  if (first === undefined || isIr(first)) {
    return irObject(members as readonly IrMember[]);
  }
  return ts.factory.createTypeLiteralNode(members as readonly ts.TypeElement[]);
}

/** An error about a property without a value; the original threw a TypeError for it. */
const NULL_PROPERTY_RE = /: invalid property .* got null$/;

/**
 * The result of a run that failed: its message. For a value of a wrong kind (`allOf: [true]`) the
 * original threw a TypeError that named no place, where the generator now names the value
 * (ADR-011), so both give one text.
 */
export function failureText(error: unknown): string {
  const { message } = error as Error;
  const isWrongKind =
    error instanceof TypeError || message.startsWith("Expected ") || NULL_PROPERTY_RE.test(message);
  return isWrongKind ? "error: a value of a wrong kind" : `error: ${message}`;
}

/** Whether a path has no value: the original's paths enum threw, and its types left it out. */
export function hasPathWithoutValue(paths: unknown): boolean {
  return Object.values(paths ?? {}).includes(null);
}

export function runLegacy(
  build: (options: TransformNodeOptions) => IrType | ts.TypeNode,
  input: ContextInput,
  path: string | undefined,
): string {
  resetLegacyEnumState();
  const ctx = createContext(input);
  try {
    return astToString([aliasOf(build({ path, ctx })), ...ctx.injectFooter]);
  } catch (error) {
    return failureText(error);
  }
}

const DIGIT_START_RE = /^[0-9]/;
const NON_IDENTIFIER_CHARACTER_RE = /[^\p{ID_Continue}$]/u;

/** The component schemas of a components object or of a document. */
function schemasOf(value: unknown): Record<string, unknown> {
  const object = value as {
    schemas?: Record<string, unknown>;
    components?: { schemas?: Record<string, unknown> };
  } | null;
  return object?.schemas ?? object?.components?.schemas ?? {};
}

/** Whether a schema has an `enum` anywhere in it, which names an enum after the schema. */
function hasEnum(schema: unknown): boolean {
  return (JSON.stringify(schema) ?? "").includes('"enum":');
}

function hasDuplicates(names: readonly string[]): boolean {
  return new Set(names).size < names.length;
}

/**
 * Whether the input can reach legacy bug 15 or 16 (docs/internal/research/legacy-bugs.md), where
 * the original writes a declaration name or type reference that does not parse, reads as a number
 * literal, or replaces another alias. Enum and root alias names start with the schema name, so
 * only schema names matter: one that starts with a digit (with `--enum`, `--enum-values` or
 * `--root-types-no-schema-prefix`), one with characters that cannot be in an identifier (with
 * `--root-types-keep-casing`), or two with one PascalCase name (without the prefix). We build
 * valid, distinct names, so these inputs differ on purpose; enum-naming.test.ts and
 * components.test.ts cover them.
 */
export function reachesFixedLegacyBug(value: unknown, input: ContextInput): boolean {
  const { flags } = input;
  const schemas = schemasOf(value);
  const names = Object.keys(schemas);
  const isKeptCasing = flags.rootTypes && flags.rootTypesKeepCasing;
  const isUnprefixed = flags.rootTypes && flags.rootTypesNoSchemaPrefix;
  const rootNames = names.map((name) => (isKeptCasing ? name : pascalCase(name)));
  return (
    ((flags.enum || flags.enumValues) &&
      names.some((name) => DIGIT_START_RE.test(name) && hasEnum(schemas[name]))) ||
    (isKeptCasing && names.some((name) => NON_IDENTIFIER_CHARACTER_RE.test(name))) ||
    (isUnprefixed && rootNames.some((name) => DIGIT_START_RE.test(name))) ||
    (isUnprefixed && hasDuplicates(rootNames))
  );
}

const ENUM_BLOCK_RE = /^export (?:declare )?(?:const )?enum (\S+) \{\n([\s\S]*?)^\}/gm;
const ENUM_MEMBER_NAME_RE = /^\s+(\S+) = /gm;
const CONST_ARRAY_NAME_RE = /^export const (\S+): /gm;

/**
 * Whether the original output declares an `--enum-values` array twice (a schema typed twice):
 * that output does not compile (TS2451). The new footer adds the same array once.
 */
export function hasRedeclaredConstArrays(output: string): boolean {
  const names = [...output.matchAll(CONST_ARRAY_NAME_RE)].map((match) => match[1] ?? "");
  return new Set(names).size !== names.length;
}

/**
 * Whether an enum of the original output repeats a member name, also across declarations of the
 * same name, which TypeScript merges: that output does not compile. The new generator numbers
 * the repeats (`ApiPaths`, upstream #2194; `--enum`, roadmap R10.1) and declares an enum once.
 */
export function hasDuplicateEnumMembers(output: string): boolean {
  const membersByEnum = new Map<string, string[]>();
  for (const [, name = "", body = ""] of output.matchAll(ENUM_BLOCK_RE)) {
    const names = [...body.matchAll(ENUM_MEMBER_NAME_RE)].map((match) => match[1] ?? "");
    membersByEnum.set(name, [...(membersByEnum.get(name) ?? []), ...names]);
  }
  return [...membersByEnum.values()].some((names) => new Set(names).size !== names.length);
}

/**
 * Whether the original output declares one enum name twice. TypeScript merges the declarations,
 * so the enums of two schemas whose names come out the same (`status`, `Status`) accepted the
 * values of each other. The new generator numbers the later schema's enum (`Status_2`); the
 * requests of one schema location still share one enum (enum-name-claims.test.ts).
 */
export function hasRepeatedEnumDeclarations(output: string): boolean {
  const names = [...output.matchAll(ENUM_BLOCK_RE)].map((match) => match[1] ?? "");
  return new Set(names).size !== names.length;
}

const OPERATIONS_BLOCK_RE = /^export interface operations \{\n([\s\S]*?)^\}/m;
const OPERATION_KEY_RE = /^ {4}(?:readonly )?("(?:[^"\\]|\\.)*"|[^\s:?]+)\??: /gm;

/**
 * Whether the original output's `operations` interface has one key twice (a repeated
 * `operationId`), which does not compile (TS2300). The new generator numbers the later key.
 */
export function hasRepeatedOperationKeys(output: string): boolean {
  const body = OPERATIONS_BLOCK_RE.exec(output)?.[1] ?? "";
  const keys = [...body.matchAll(OPERATION_KEY_RE)].map((match) => match[1] ?? "");
  return new Set(keys).size !== keys.length;
}

const REPEATED_PARAMETERS_RE =
  /^export const \S+: ReadonlyArray<(?:Extract<)*FlattenedDeepRequired<(?:paths>|webhooks>|components>\["pathItems"\])\["[^"]*"\]\["parameters"\]\["parameters"\]/m;

/**
 * Whether the original output types an `--enum-values` array of a path item parameter with
 * `["parameters"]["parameters"]`, which does not exist (TS2339), also inside the `Extract` of a
 * union member. The new one indexes it once.
 */
export function hasRepeatedParametersIndex(output: string): boolean {
  return REPEATED_PARAMETERS_RE.test(output);
}

/** `ReadonlyArray<"a" | "b">`, or `readonly never[]` for an empty enum. */
const RETYPED_ENUM_VALUES_RE =
  /^export const \S+: (?:ReadonlyArray<(?!FlattenedDeepRequired<|Extract<)|readonly never\[\])/m;

/**
 * Whether the new output types an `--enum-values` array by its own values: it does so only where
 * the original location type surely does not hold them (ADR-027), so that output did not compile.
 */
export function hasRetypedEnumValues(output: string): boolean {
  return RETYPED_ENUM_VALUES_RE.test(output);
}

const EXTRACT_PROBE_RE = /, \{\n\s+([^\n:]+): unknown;\n\s*\}>/g;
const PROBE_NAME_RE = /^(?:[A-Za-z_$][A-Za-z_$0-9]*|\d+|"[^"]*")$/;

/**
 * Whether the original output narrows a union with an `Extract` probe whose property name is not
 * an identifier and not quoted (`{ c-d: unknown }`): that output does not parse. The new generator
 * quotes the name.
 */
export function hasUnquotedExtractProbe(output: string): boolean {
  return [...output.matchAll(EXTRACT_PROBE_RE)].some(
    (match) => !PROBE_NAME_RE.test(match[1] ?? ""),
  );
}

/** A `${boolean}` placeholder in a path key: `` [path: `/a/${boolean}`] ``. */
const BOOLEAN_PATH_KEY_RE = /\[path: `[^`]*\$\{boolean\}/;

/**
 * Whether the original output has a `${boolean}` path key, which no index signature takes
 * (TS1337), so that output did not compile. The new generator writes the keys `true` and `false`.
 */
export function hasBooleanPathKey(output: string): boolean {
  return BOOLEAN_PATH_KEY_RE.test(output);
}

/** The values and member metadata of one `--enum` declaration. */
export interface EnumShape {
  readonly values: readonly (string | number)[];
  readonly metadata: readonly (
    | { readonly name?: string; readonly description?: string }
    | undefined
  )[];
}

/** The original's dedupe cache key: a member name stood in for its value. */
function originalEnumKey({ values, metadata }: EnumShape): string {
  const keys = [...values].sort().map((value, index) => {
    const member = metadata[index];
    return `${member?.name ?? String(value)}:${member?.description || ""}`;
  });
  return keys.join(",");
}

/** The current dedupe key: the original pairs, and each value with its own name and description. */
function enumKey({ values, metadata }: EnumShape): string {
  const memberOf = (value: string | number, index: number) => {
    const member = metadata[index];
    return [value, member?.name ?? null, member?.description || null];
  };
  const originalPairs = [...values].sort().map(memberOf);
  const ownPairs = values
    .map((value, index) => ({ text: String(value), member: memberOf(value, index) }))
    .sort((left, right) => (left.text === right.text ? 0 : left.text < right.text ? -1 : 1))
    .map(({ member }) => member);
  return JSON.stringify([originalPairs, ownPairs]);
}

/**
 * Whether the original's `--dedupe-enums` would merge two of these enums whose members differ: its
 * key let a member name stand in for the value, so `A = 0` and `A = "a"` became one enum, and it
 * paired sorted values with unsorted names, so `asc` could be named `Desc`. A type then took
 * values its schema forbids. The new footer keeps them apart (document-footer.test.ts).
 */
export function mergesDifferentEnums(enums: readonly EnumShape[]): boolean {
  return enums.some((first) =>
    enums.some(
      (second) =>
        originalEnumKey(first) === originalEnumKey(second) && enumKey(first) !== enumKey(second),
    ),
  );
}

const ENUM_NAME_KEYS = ["x-enum-varnames", "x-enumNames"] as const;
const ENUM_DESCRIPTION_KEYS = ["x-enum-descriptions", "x-enumDescriptions"] as const;

/** The first string at `index` of the arrays under `keys`, as the enum rule reads metadata. */
function metadataText(schema: Record<string, unknown>, keys: readonly string[], index: number) {
  for (const key of keys) {
    const list = schema[key];
    if (Array.isArray(list) && list[index] !== undefined && list[index] !== null) {
      return String(list[index]);
    }
  }
  return undefined;
}

/** Every schema-like object with a string and number `enum`, anywhere in `value`. */
function enumShapesOf(value: unknown): EnumShape[] {
  if (typeof value !== "object" || value === null) {
    return [];
  }
  const nested = Object.values(value).flatMap(enumShapesOf);
  const schema = value as Record<string, unknown>;
  const values = schema.enum;
  const isTsEnum =
    Array.isArray(values) &&
    values.every((item) => typeof item === "string" || typeof item === "number");
  if (!isTsEnum) {
    return nested;
  }
  const metadata = values.map((_, index) => ({
    name: metadataText(schema, ENUM_NAME_KEYS, index),
    description: metadataText(schema, ENUM_DESCRIPTION_KEYS, index),
  }));
  return [{ values, metadata }, ...nested];
}

/** {@link mergesDifferentEnums} for the enums of a parity input, with `--enum --dedupe-enums`. */
export function mergesDifferentInputEnums(value: unknown, input: ContextInput): boolean {
  const { flags } = input;
  return flags.enum && flags.dedupeEnums && mergesDifferentEnums(enumShapesOf(value));
}

/** The fixture pointers whose object is deprecated, as `"$ref":"…"` text. */
const DEPRECATED_REFS = Object.entries(DOCUMENTS)
  .filter(([, node]) => (node as { deprecated?: unknown }).deprecated === true)
  .map(([ref]) => JSON.stringify({ $ref: ref }).slice(1, -1));

/**
 * Whether the original's `ApiPaths` would list an operation that `--exclude-deprecated` drops
 * (itself deprecated, or a `$ref` to a deprecated fixture): it read every operation, so the enum
 * named URLs the `paths` type no longer has. The new generator leaves them out
 * (test/api/exclude-deprecated-references.test.ts).
 */
export function listsExcludedOperations(value: unknown, input: ContextInput): boolean {
  const { flags } = input;
  const text = JSON.stringify((value as { paths?: unknown } | null)?.paths ?? {});
  const hasDeprecated =
    text.includes('"deprecated":true') || DEPRECATED_REFS.some((ref) => text.includes(ref));
  return flags.excludeDeprecated && flags.makePathsEnum && hasDeprecated;
}

/** An `--enum-values` type that indexes the wrapped `paths` by a key with a `{name}` template. */
const TEMPLATED_ENUM_VALUES_INDEX_RE = /FlattenedDeepRequired<paths>\["[^"]*\{[^"]*\}/;

/**
 * Whether the original's `--enum-values` types index `FlattenedDeepRequired<paths>` by a
 * `{name}` path while `--path-params-as-types` writes the keys as template literals: that key
 * does not exist (TS2339). The new generator indexes by the templated key
 * (test/api/path-template-refs.test.ts).
 */
export function indexesTemplatedEnumValues(original: string, input: ContextInput): boolean {
  return input.flags.pathParamsAsTypes && TEMPLATED_ENUM_VALUES_INDEX_RE.test(original);
}
