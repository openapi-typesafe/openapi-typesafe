/**
 * What the migration renames (ENGINEERING_PLAN 10.1). openapi-typesafe is a drop-in successor, so
 * moving a project is a matter of names: packages, the CLI command and a few renamed CLI flags.
 */

/** Original package name → openapi-typesafe package name. */
export const PACKAGE_RENAMES: ReadonlyMap<string, string> = new Map([
  ["openapi-typescript", "openapi-typesafe"],
  ["openapi-fetch", "openapi-typesafe-fetch"],
  ["openapi-react-query", "openapi-typesafe-react-query"],
  ["openapi-typescript-helpers", "openapi-typesafe-helpers"],
]);

/**
 * Whether `text` names an original package as written. Every rename and every report starts at
 * such a name, so a text without one has nothing to migrate. The generator command is one of the
 * names. A name written with escapes (`"openapi\x2dfetch"` in YAML) is not found here; the
 * command files are read with `mayNameGenerator`, which allows for them.
 */
export function namesOriginalPackage(text: string): boolean {
  return [...PACKAGE_RENAMES.keys()].some((name) => text.includes(name));
}

/**
 * What can complete the generator's name where the file writes only part of it: an escape that
 * a JSON or YAML scalar or a shell decodes (`openapi-\x74ypescript`, `$'\x74'`, a line join),
 * a variable or a hole that a tool fills (`openapi-$KIND`, `${A}typescript`,
 * `openapi-${{ matrix.v }}`, `openapi-{{v}}`, `openapi-$(V)`), or a quote that the shell
 * removes (`'openapi-'typescript`, `open"api-typescript"`), or a backquote that joins
 * lines where a Dockerfile sets it as its escape. Each such construct opens with one of these
 * characters (`{{`, `$(`, `${`), and the gate reads the whole file, so its closes need no entry.
 */
const NAME_COMPLETERS: ReadonlySet<string> = new Set(["\\", "$", "{", "'", '"', "`"]);
/** The halves of the generator's name: either one, completed by other text, can spell it. */
const GENERATOR_HALVES: readonly string[] = ["openapi-", "typescript"];

/** Whether `text` holds a completer anywhere: one pass over the text. */
function holdsCompleter(text: string): boolean {
  for (const char of text) {
    if (NAME_COMPLETERS.has(char)) {
      return true;
    }
  }
  return false;
}

/**
 * Whether the commands of `text` may name the generator: as written, or as one half of the name
 * in a file that holds anything that can complete it, anywhere: an expansion may get its value
 * far from the word (`A=openapi-` and then `"$A$B"`). Two linear passes; every file this lets
 * through is read by the normal path, which decides. A name with an escape in each half is not
 * found (migrate-reader.md).
 */
export const mayNameGenerator = (text: string): boolean =>
  namesOriginalPackage(text) || (namesGeneratorPart(text) && holdsCompleter(text));

/** Whether `text` holds a half of the generator's name, which other text can complete. */
export const namesGeneratorPart = (text: string): boolean =>
  GENERATOR_HALVES.some((half) => text.includes(half));

/** The generator's command, as package.json scripts and shell lines run it. */
export const GENERATOR_COMMAND = "openapi-typescript";
export const MIGRATED_GENERATOR_COMMAND = "openapi-typesafe";

/**
 * Flags that openapi-typescript 6 and 7 renamed; the openapi-typesafe CLI rejects the old spelling
 * with CLI_FLAG_REMOVED, so the migration writes the new one. Only the exact word is renamed:
 * openapi-typescript 7 acted on that word alone (its `args.includes` check), and ignored any
 * other spelling (`--immutableTypes`, `--immutable-types=true`, `--redoc=r.yaml`) or read it as
 * other flags (`-it=true` is `-t`). A rename there would turn on an option that did nothing, so
 * such a spelling gets a step (round 28, rounds/r28/v7-parse.mjs).
 */
export const FLAG_RENAMES: ReadonlyMap<string, string> = new Map([
  ["--immutable-types", "--immutable"],
  ["-it", "--immutable"],
  ["--support-array-length", "--array-length"],
  ["--redoc", "--redocly"],
  ["-ap", "--additional-properties"],
]);

/**
 * The long options of the old generator that no other tool spells (ADR-048, "Fail closed"):
 * the accounting looks for them in every final text outside prose, with the camelCase spellings
 * the old CLI also read and the old Node API took as option keys.
 */
export const LONG_OPTION_RENAMES: ReadonlyMap<string, string> = new Map([
  ["--immutable-types", "--immutable"],
  ["--support-array-length", "--array-length"],
  ["--immutableTypes", "--immutable"],
  ["--supportArrayLength", "--array-length"],
  ["--no-immutable-types", "--no-immutable"],
  ["--no-immutableTypes", "--no-immutable"],
  ["--no-support-array-length", "--no-array-length"],
  ["--no-supportArrayLength", "--no-array-length"],
  ["immutableTypes", "immutable"],
  ["supportArrayLength", "arrayLength"],
]);

/** The dependency fields of package.json that install packages, in the order npm documents them. */
export const DEPENDENCY_FIELDS = [
  "dependencies",
  "devDependencies",
  "peerDependencies",
  "optionalDependencies",
] as const;

/**
 * Fields keyed by the name of a dependency: `peerDependenciesMeta` (npm, its `optional` flag),
 * `dependenciesMeta` (pnpm and Yarn). A key left with the old name loses its meaning: an optional
 * peer becomes required (finding M3).
 */
export const NAME_KEYED_FIELDS = ["peerDependenciesMeta", "dependenciesMeta"] as const;

/** Fields that list the names of dependencies to bundle (npm reads both spellings). */
export const NAME_LIST_FIELDS = ["bundleDependencies", "bundledDependencies"] as const;

/**
 * Catalogs in package.json: bun reads `catalog` and `catalogs` at the top level and under
 * `workspaces`. Their names are what `catalog:` dependencies point at.
 */
export const CATALOG_FIELD = "catalog";
export const NAMED_CATALOGS_FIELD = "catalogs";
export const WORKSPACES_FIELD = "workspaces";

/** Fields that can name a package without installing it; they are reported, not rewritten. */
export const OVERRIDE_FIELDS = ["overrides", "resolutions"] as const;

/** The pnpm settings of package.json; `pnpm.overrides` is one of them. */
export const PNPM_SETTINGS_FIELD = "pnpm";

/** An original package that another package still needs as a peer dependency. */
export interface OldPeer {
  readonly peer: string;
  readonly range: string;
}

/**
 * Packages that keep a peer dependency on an original package after the migration. swr-openapi 5
 * takes its client type from openapi-fetch (`peerDependencies: { "openapi-fetch": ">=0.15" }`).
 * TypeScript infers the paths of that generic type only from the same declaration, so the
 * project must alias openapi-fetch to openapi-typesafe-fetch (ADR-030).
 */
export const OLD_PEER_DEPENDENTS: ReadonlyMap<string, OldPeer> = new Map([
  ["swr-openapi", { peer: "openapi-fetch", range: ">=0.15" }],
]);

const PATH_SEPARATOR = "/";
/** Bundlers read a query after a specifier (`?url`, `?raw`) as how to load the module. */
const QUERY_START = "?";

/** A module specifier with the package renamed, and whether it reaches into the package. */
export interface RenamedSpecifier {
  readonly to: string;
  readonly isDeep: boolean;
}

/**
 * The new name of a whole package name, or of a name and a subpath (`openapi-fetch/x`, and the
 * `openapi-fetch/` prefix of an import map), with any query of a bundler kept as written
 * (`openapi-fetch?url`, `openapi-fetch/x.js?raw`); undefined for other specifiers.
 */
export function renamedSpecifier(value: string): RenamedSpecifier | undefined {
  const ends = [value.indexOf(PATH_SEPARATOR), value.indexOf(QUERY_START)].filter(
    (at) => at !== -1,
  );
  const name = value.slice(0, ends.length === 0 ? value.length : Math.min(...ends));
  const renamed = PACKAGE_RENAMES.get(name);
  if (renamed === undefined) {
    return undefined;
  }
  const rest = value.slice(name.length);
  const subpath = rest.split(QUERY_START, 1)[0] ?? rest;
  return { to: `${renamed}${rest}`, isDeep: subpath !== "" && subpath !== PATH_SEPARATOR };
}

const NODE_MODULES_FOLDER = "node_modules/";

/**
 * The old package whose installed files a path points into (`../node_modules/openapi-fetch/x.js`,
 * `node_modules/openapi-typescript/bin/cli.js`) or whose folder it names
 * (`./node_modules/openapi-fetch`), or undefined.
 */
export function oldPackageInNodeModules(path: string): string | undefined {
  return [...PACKAGE_RENAMES.keys()].find(
    (name) =>
      path.includes(`${NODE_MODULES_FOLDER}${name}${PATH_SEPARATOR}`) ||
      path.endsWith(`${NODE_MODULES_FOLDER}${name}`),
  );
}
