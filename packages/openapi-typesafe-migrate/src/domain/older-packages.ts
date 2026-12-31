import { npmSpecPackage } from "./npm-alias.js";
import { PACKAGE_RENAMES } from "./package-names.js";
import { NO_LIMIT, overlaps, parseRange, type VersionLine } from "./semver-range.js";
import { bareRange } from "./version-spec.js";

/**
 * Dependencies on original packages older than the versions openapi-typesafe continues
 * (docs/migration-guide.md): the changes between the two are upstream's, and the rename brings
 * them all at once, so the file that declares such a dependency gets a step.
 */

/** The versions that each openapi-typesafe package continues. */
const CONTINUED_LINES: ReadonlyMap<string, VersionLine> = new Map([
  ["openapi-typescript", { from: [7, 0, 0], below: NO_LIMIT }],
  ["openapi-fetch", { from: [0, 17, 0], below: NO_LIMIT }],
  // Its 1.0.0 is an early version (MISNUMBERED).
  ["openapi-react-query", { from: [0, 5, 4], below: [1, 0, 0] }],
  ["openapi-typescript-helpers", { from: [0, 1, 0], below: NO_LIMIT }],
]);

/** Versions with a higher number than later ones: openapi-react-query 1.0.0 came before 0.5.1. */
const MISNUMBERED: ReadonlyMap<string, Misnumbered> = new Map([
  ["openapi-react-query", { version: "1.0.0", publishedBefore: "0.5.1" }],
]);

const VERSION_SEPARATOR = ".";
const GENERATOR = "openapi-typescript";
/** The generator versions that took `-c` as the path of the Prettier config: before 6. */
const PRETTIER_CONFIG_VERSIONS: VersionLine = { from: [0, 0, 0], below: [6, 0, 0] };
const LATER_GENERATORS: VersionLine = { from: PRETTIER_CONFIG_VERSIONS.below, below: NO_LIMIT };

/** A version that is older than its number says. */
export interface Misnumbered {
  readonly version: string;
  readonly publishedBefore: string;
}

/** A dependency on an original package that is older than its successor continues. */
export interface OlderPackage {
  readonly name: string;
  /** The version range as written. */
  readonly spec: string;
  /** The version to update to first: `0.17.0`. */
  readonly continued: string;
  /** Whether `-c` of that generator named the Prettier config, not the Redocly config. */
  readonly tookPrettierConfig: boolean;
  /** The version the range names, where its number is higher than that of later versions. */
  readonly misnumbered?: Misnumbered;
}

/** The step at a file that declares such dependencies: one for all of them. */
export type OlderPackagesStep = {
  readonly kind: "older-packages";
  readonly packages: readonly OlderPackage[];
};

/** The package an entry installs and its range: of the `npm:` spec, or of the entry's own name. */
function installedPackage(name: string, spec: string) {
  const npm = npmSpecPackage(spec);
  return npm !== undefined && PACKAGE_RENAMES.has(npm.name)
    ? npm
    : { name, range: bareRange(spec) };
}

/** What `name: spec` installs when it is older than its successor continues; else undefined. */
export function olderPackage(name: string, spec: string): OlderPackage | undefined {
  const installed = installedPackage(name, spec);
  const line = CONTINUED_LINES.get(installed.name);
  const range = parseRange(installed.range ?? "");
  if (line === undefined || range === undefined || overlaps(range, line)) {
    return undefined;
  }
  const misnumbered = MISNUMBERED.get(installed.name);
  const isMisnumbered = overlaps(range, { from: line.below, below: NO_LIMIT });
  return {
    name: installed.name,
    spec,
    continued: line.from.join(VERSION_SEPARATOR),
    tookPrettierConfig: installed.name === GENERATOR && !overlaps(range, LATER_GENERATORS),
    ...(misnumbered === undefined || !isMisnumbered ? {} : { misnumbered }),
  };
}

/** One step for the older packages of a file, each named once, or none. */
export function olderPackagesSteps(packages: readonly OlderPackage[]): OlderPackagesStep[] {
  const distinct = new Map(packages.map((one) => [`${one.name}@${one.spec}`, one]));
  return distinct.size === 0 ? [] : [{ kind: "older-packages", packages: [...distinct.values()] }];
}
