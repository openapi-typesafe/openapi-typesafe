import { kebabCase } from "scule";

/** The names of the CLI's flags, in the spellings yargs-parser is told about. */

/** Boolean flags that become generator options (camelCase; yargs also accepts kebab-case). */
export const GENERATOR_FLAGS = [
  "additionalProperties",
  "alphabetize",
  "arrayLength",
  "binaryAsBlob",
  "conditionalEnums",
  "dedupeEnums",
  "defaultNonNullable",
  "emptyObjectsUnknown",
  "enum",
  "enumValues",
  "excludeDeprecated",
  "exportType",
  "generatePathParams",
  "immutable",
  "lint",
  "makePathsEnum",
  "pathParamsAsTypes",
  "propertiesRequiredByDefault",
  "readWriteMarkers",
  "rootTypes",
  "rootTypesKeepCasing",
  "rootTypesNoSchemaPrefix",
] as const;

export type GeneratorFlag = (typeof GENERATOR_FLAGS)[number];

export type GeneratorFlags = Readonly<Partial<Record<GeneratorFlag, boolean>>>;

// `contentNever` was a boolean flag of the original CLI that no code reads; it stays in the list
// so that `--content-never <input>` keeps parsing as a flag and an input.
const CAMEL_CASE_BOOLEAN_FLAGS = [...GENERATOR_FLAGS, "check", "contentNever", "help"];

// yargs-parser matches the `boolean` list by the exact spelling of the flag: with camelCase names
// only, `--root-types schema.yaml` took the path as the flag's value (upstream #2523). Both
// spellings are listed.
export const BOOLEAN_FLAGS = [
  ...CAMEL_CASE_BOOLEAN_FLAGS,
  ...CAMEL_CASE_BOOLEAN_FLAGS.map((flag) => kebabCase(flag)),
];

export const ALIASES = { redocly: ["c"], exportType: ["t"], output: ["o"] };

const CAMEL_CASE_STRING_FLAGS = ["output", "redocly", "fix", "localRefRoot", "remoteRefHosts"];

/** String flags, in both spellings, so that a value such as `8080` is not read as a number. */
export const STRING_FLAGS = [
  ...CAMEL_CASE_STRING_FLAGS,
  ...CAMEL_CASE_STRING_FLAGS.map((flag) => kebabCase(flag)),
];

/** Every name yargs-parser can return for a flag this CLI reads. */
export const KNOWN_FLAGS: ReadonlySet<string> = new Set<string>([
  ...BOOLEAN_FLAGS,
  ...STRING_FLAGS,
  ...Object.values(ALIASES).flat(),
  "version",
]);

export const LONG_PREFIX = "--";
export const SHORT_PREFIX = "-";
export const NEGATION_PREFIX = "--no-";

export const VALUE_SEPARATOR = "=";

/** The short aliases of `flags`, without a prefix (`t`). */
function aliasesOf(flags: readonly string[]): string[] {
  return Object.entries(ALIASES)
    .filter(([flag]) => flags.includes(flag))
    .flatMap(([, aliases]) => aliases);
}

/** The names with `--`. */
function longNamesOf(flags: readonly string[]): string[] {
  return flags.map((flag) => `${LONG_PREFIX}${flag}`);
}

/** The names with `-`. */
function shortNamesOf(flags: readonly string[]): string[] {
  return flags.map((flag) => `${SHORT_PREFIX}${flag}`);
}

/**
 * The boolean flags as written, `--` and `-` included; they take `=true` or `=false`. A short
 * alias has both forms, since yargs-parser reads `--t` as `-t`.
 */
export const BOOLEAN_FLAG_NAMES: ReadonlySet<string> = new Set([
  ...longNamesOf([...BOOLEAN_FLAGS, ...aliasesOf(CAMEL_CASE_BOOLEAN_FLAGS)]),
  ...shortNamesOf(aliasesOf(CAMEL_CASE_BOOLEAN_FLAGS)),
]);

/**
 * The flags that take a value, in the spellings yargs-parser reads as them, with `--`: kebab-case,
 * camelCase, and the short aliases (`--o out.ts` is `-o out.ts`).
 */
export const VALUE_FLAG_NAMES: ReadonlySet<string> = new Set(
  longNamesOf([...STRING_FLAGS, ...aliasesOf(CAMEL_CASE_STRING_FLAGS)]),
);

/**
 * The flags this CLI reads, in the spellings yargs-parser reads as them: kebab-case, camelCase and
 * the short aliases with `--`, and the short aliases with `-`.
 */
export const KNOWN_FLAG_NAMES: ReadonlySet<string> = new Set([
  ...longNamesOf([...KNOWN_FLAGS]),
  ...shortNamesOf(Object.values(ALIASES).flat()),
]);
