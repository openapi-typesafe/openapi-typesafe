/**
 * The options of the old generator, openapi-typescript 6 and 7, and of openapi-typesafe, as data
 * (ADR-048, "Fail closed", the argv rule): which take the next word as their value and which
 * are booleans. The tables follow the published help of each CLI; a long option is read in its
 * kebab-case and its camelCase spelling, as yargs-parser reads both. An option outside them is
 * proven harmless where it is plain text and no old flag, and the word after it is no value:
 * openapi-typesafe gives an unknown option none (its CLI, `withoutUnknownLongFlags`).
 * The tool runs without the generator package, so the options of openapi-typesafe are listed here
 * too; generator-options.test.ts compares them with the generator's own list.
 */

/** The long options of openapi-typesafe that take a value. */
const TYPESAFE_VALUE_OPTIONS = ["output", "redocly", "fix", "local-ref-root", "remote-ref-hosts"];
/** The letters of openapi-typesafe that take a value, and those that do not. */
const TYPESAFE_VALUE_LETTERS = ["o", "c"];
const TYPESAFE_BOOLEAN_LETTERS = ["t"];

/** The long options that only openapi-typescript 6 had and that take a value. */
const OLD_VALUE_OPTIONS = [
  "auth",
  "header",
  "headers-object",
  "http-method",
  // Renamed in 7: `--redoc` is an old flag that keeps its value.
  "redoc",
];
/** The short options that only openapi-typescript 6 had and that take a value. */
const OLD_VALUE_SHORT_OPTIONS = ["-h", "-x", "-m"];

/** The long boolean options of openapi-typesafe. */
const TYPESAFE_BOOLEAN_OPTIONS = [
  "help",
  "version",
  "check",
  "enum",
  "enum-values",
  "dedupe-enums",
  "conditional-enums",
  "export-type",
  "immutable",
  "additional-properties",
  "empty-objects-unknown",
  "default-non-nullable",
  "properties-required-by-default",
  "array-length",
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

/** The boolean options of openapi-typescript 6 that version 7 renamed. */
const OLD_BOOLEAN_OPTIONS = ["immutable-types", "support-array-length"];
const OLD_BOOLEAN_SHORT_OPTIONS = ["-it", "-ap"];

const LONG_PREFIX = "--";
const SHORT_PREFIX = "-";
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

/** A letter with one dash and with two: yargs-parser reads `--o` as `-o`. */
const letterSpellings = (letter: string): string[] => [
  `${SHORT_PREFIX}${letter}`,
  `${LONG_PREFIX}${letter}`,
];

/** The options that name a file, as written, each with its long name. */
export const LOCATION_OPTIONS: ReadonlyMap<string, "output" | "redocly"> = new Map([
  ...[...longSpellings("output"), ...letterSpellings("o")].map((name) => [name, "output"] as const),
  ...[...longSpellings("redocly"), ...letterSpellings("c")].map(
    (name) => [name, "redocly"] as const,
  ),
]);

const withArity = (names: readonly string[], arity: OptionArity) =>
  names.map((name) => [name, arity] as const);

/** Every option of openapi-typesafe, as written, with its arity. */
export const TYPESAFE_OPTIONS: ReadonlyMap<string, OptionArity> = new Map([
  ...withArity(TYPESAFE_VALUE_OPTIONS.flatMap(longSpellings), "value"),
  ...withArity(TYPESAFE_VALUE_LETTERS.flatMap(letterSpellings), "value"),
  ...withArity(TYPESAFE_BOOLEAN_OPTIONS.flatMap(longSpellings), "boolean"),
  ...withArity(TYPESAFE_BOOLEAN_LETTERS.flatMap(letterSpellings), "boolean"),
]);

/** Every option of the old generator and of openapi-typesafe, as written, with its arity. */
export const GENERATOR_OPTIONS: ReadonlyMap<string, OptionArity> = new Map([
  ...TYPESAFE_OPTIONS,
  ...withArity(OLD_VALUE_OPTIONS.flatMap(longSpellings), "value"),
  ...withArity(OLD_VALUE_SHORT_OPTIONS, "value"),
  ...withArity(OLD_BOOLEAN_OPTIONS.flatMap(longSpellings), "boolean"),
  ...withArity(OLD_BOOLEAN_SHORT_OPTIONS, "boolean"),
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

/** The options of the command line that no API of a Redocly config sets, or that do nothing. */
const COMMAND_ONLY_OPTIONS: ReadonlySet<string> = new Set([
  ...["help", "version", "check", "content-never"],
  // openapi-typescript 7 read `output` too, and the config cannot name itself.
  ...["output", "redocly"],
]);

/**
 * The settings of an API in a Redocly config (`x-openapi-ts`) that openapi-typesafe applies and
 * openapi-typescript 7 ignored, in both spellings: its options, but for those above.
 */
export const API_SETTINGS: ReadonlySet<string> = new Set(
  [...TYPESAFE_VALUE_OPTIONS, ...TYPESAFE_BOOLEAN_OPTIONS]
    .filter((name) => !COMMAND_ONLY_OPTIONS.has(name))
    .flatMap((name) => [name, camelCase(name)]),
);

/** The options that take the next word as their value: a variable there is a path or a header. */
export const GENERATOR_VALUE_OPTIONS: ReadonlySet<string> = new Set(
  [...GENERATOR_OPTIONS].filter(([, arity]) => arity === "value").map(([name]) => name),
);
