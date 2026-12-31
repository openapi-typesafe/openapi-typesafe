import { isScalar, mapsAt, type TreeMap, textEntries } from "./config-tree.js";
import { NO_LIMIT, overlaps, parseRange, type Version } from "./semver-range.js";

/**
 * The TypeScript and Node.js that a manifest declares where openapi-typesafe runs with no
 * version of them: npm stops at the TypeScript, and the command fails on the Node.js. Only the
 * manifest that installs the generator is read, and only a range with no version that fits
 * counts: `^5.2.2` also gives 5.9. The tool runs without the generator package, so the versions
 * are listed here; older-toolchain.test.ts compares them with the generator's manifest.
 */

/** A program that openapi-typesafe needs, and the first version of it that fits. */
interface NeededProgram {
  readonly name: "typescript" | "node";
  readonly fields: readonly string[];
  readonly from: Version;
}

/** A range of `peerDependencies` says what users may have, not what the project installs. */
export const NEEDED_PROGRAMS: readonly NeededProgram[] = [
  {
    name: "typescript",
    fields: ["dependencies", "devDependencies", "optionalDependencies"],
    from: [5, 4, 0],
  },
  { name: "node", fields: ["engines"], from: [22, 12, 0] },
];

const VERSION_SEPARATOR = ".";

/** A declared range that openapi-typesafe cannot run with. */
export interface OlderProgram {
  readonly name: NeededProgram["name"];
  readonly field: string;
  /** The range as written. */
  readonly spec: string;
  /** The first version that fits: `5.4.0`. */
  readonly needed: string;
}

/** The step at a manifest with such ranges: one for all of them. */
export type OlderToolchainStep = {
  readonly kind: "older-toolchain";
  readonly programs: readonly OlderProgram[];
};

/** Whether a range has no version from `from` on; a text that is no range is not judged. */
function isOlder(spec: string, from: Version): boolean {
  const range = parseRange(spec);
  return range !== undefined && !overlaps(range, { from, below: NO_LIMIT });
}

const olderPrograms = (manifest: TreeMap, { name, fields, from }: NeededProgram): OlderProgram[] =>
  fields.flatMap((field) =>
    mapsAt(manifest, field)
      .flatMap(textEntries)
      .flatMap(({ key, value }) =>
        key.value === name && isScalar(value) && isOlder(value.value, from)
          ? [{ name, field, spec: value.value, needed: from.join(VERSION_SEPARATOR) }]
          : [],
      ),
  );

/** The step of a manifest that installs the generator, or none (above). */
export function olderToolchainSteps(manifest: TreeMap): OlderToolchainStep[] {
  const programs = NEEDED_PROGRAMS.flatMap((program) => olderPrograms(manifest, program));
  return programs.length === 0 ? [] : [{ kind: "older-toolchain", programs }];
}
