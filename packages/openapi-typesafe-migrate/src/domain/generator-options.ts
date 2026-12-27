/**
 * The options of the old generator, openapi-typescript 6 and 7, and of openapi-typesafe, as data
 * (ADR-048, "Fail closed", the argv rule): which take the next word as their value and which
 * are booleans. The tables follow the published help of each CLI; a long option is read in its
 * kebab-case and its camelCase spelling, as yargs-parser reads both. An option outside them is
 * proven harmless where it is plain text and no old flag, and the word after it is no value:
 * openapi-typesafe gives an unknown option none (its CLI, `withoutUnknownLongFlags`).
 */

/** The long options that take a value, as the help of each version names them. */
const VALUE_LONG_OPTIONS = [
  // openapi-typescript 7 and openapi-typesafe.
  "output",
  "redocly",
  "fix",
  "local-ref-root",
  "remote-ref-hosts",
  // openapi-typescript 6.
  "auth",
  "header",
  "headers-object",
  "http-method",
  // openapi-typescript 6, renamed in 7 (`--redoc` is an old flag that keeps its value).
  "redoc",
];

/** The short options that take a value: `-o`, `-c` (7), and `-h`, `-x`, `-m` (6). */
const VALUE_SHORT_OPTIONS = ["-o", "-c", "-h", "-x", "-m"];

/** The long boolean options, in 6, 7 and openapi-typesafe. */
const BOOLEAN_LONG_OPTIONS = [
  "help",
  "version",
  "check",
  "enum",
  "enum-values",
  "dedupe-enums",
  "conditional-enums",
  "export-type",
  "immutable",
  "immutable-types",
  "additional-properties",
  "empty-objects-unknown",
  "default-non-nullable",
  "properties-required-by-default",
  "array-length",
  "support-array-length",
  "path-params-as-types",
  "alphabetize",
  "exclude-deprecated",
  "root-types",
  "root-types-no-schema-prefix",
  "root-types-keep-casing",
  "make-paths-enum",
  "generate-path-params",
  "read-write-markers",
  "binary-as-blob",
  "lint",
  "content-never",
];

/** The short boolean options: `-t` (6, 7), `-it` and `-ap` (6). */
const BOOLEAN_SHORT_OPTIONS = ["-t", "-it", "-ap"];

const LONG_PREFIX = "--";
/** A dash and the letter after it in a kebab-case name, which camelCase writes as a capital. */
const DASHED_LETTER_RE = /-([a-z])/g;

/** A kebab-case name in camelCase: `local-ref-root` is `localRefRoot`. */
const camelCase = (name: string): string =>
  name.replace(DASHED_LETTER_RE, (_, letter: string) => letter.toUpperCase());

/** A long option in both spellings yargs-parser reads, with `--`. */
const longSpellings = (name: string): string[] => [
  `${LONG_PREFIX}${name}`,
  `${LONG_PREFIX}${camelCase(name)}`,
];

/**
 * What an option takes: the next word as its value (`-o x.ts`), or, a boolean, the next word
 * only where it is `true` or `false` (`--enum false`), which yargs-parser reads as its value.
 */
export type OptionArity = "value" | "boolean";

/** The words a boolean option takes as its value (`--default-non-nullable false`). */
export const BOOLEAN_VALUES: ReadonlySet<string> = new Set(["true", "false"]);

/** Every option of the old generator and of openapi-typesafe, as written, with its arity. */
export const GENERATOR_OPTIONS: ReadonlyMap<string, OptionArity> = new Map([
  ...VALUE_LONG_OPTIONS.flatMap(longSpellings).map((name) => [name, "value"] as const),
  ...VALUE_SHORT_OPTIONS.map((name) => [name, "value"] as const),
  ...BOOLEAN_LONG_OPTIONS.flatMap(longSpellings).map((name) => [name, "boolean"] as const),
  ...BOOLEAN_SHORT_OPTIONS.map((name) => [name, "boolean"] as const),
]);

/**
 * What replaces an option of openapi-typescript 6 that version 7 and openapi-typesafe removed
 * with no new name: the headers of a remote schema are set in the Redocly config
 * (`resolve.http.headers` of redocly.yaml), and nothing replaces the HTTP method.
 */
export type RemovedOptionReplacement = "redocly-headers" | "none";

const REDOCLY_HEADERS: RemovedOptionReplacement = "redocly-headers";
const NO_REPLACEMENT: RemovedOptionReplacement = "none";

/** The removed long options of openapi-typescript 6 (above), each with what replaces it. */
const REMOVED_LONG_OPTIONS: readonly (readonly [string, RemovedOptionReplacement])[] = [
  ["auth", REDOCLY_HEADERS],
  ["header", REDOCLY_HEADERS],
  ["headers-object", REDOCLY_HEADERS],
  ["http-method", NO_REPLACEMENT],
];

/** The removed short options of openapi-typescript 6: `-h` (header), `-x`, `-m`. */
const REMOVED_SHORT_OPTIONS: readonly (readonly [string, RemovedOptionReplacement])[] = [
  ["-h", REDOCLY_HEADERS],
  ["-x", REDOCLY_HEADERS],
  ["-m", NO_REPLACEMENT],
];

/**
 * The options of GENERATOR_OPTIONS that openapi-typesafe removed with no new name, as written,
 * each with what replaces it. They keep their arity above, so the argv rule still reads their
 * value, but a run that passes one gets a step (proven-rename.ts).
 */
export const REMOVED_OPTIONS: ReadonlyMap<string, RemovedOptionReplacement> = new Map([
  ...REMOVED_LONG_OPTIONS.flatMap(([name, replacement]) =>
    longSpellings(name).map((spelling) => [spelling, replacement] as const),
  ),
  ...REMOVED_SHORT_OPTIONS,
]);

/** The options that take the next word as their value: a variable there is a path or a header. */
export const GENERATOR_VALUE_OPTIONS: ReadonlySet<string> = new Set(
  [...GENERATOR_OPTIONS].filter(([, arity]) => arity === "value").map(([name]) => name),
);
