import { readFileSync } from "node:fs";
import { join } from "node:path";

/**
 * The fixture Makefile changes sorted by GNU make 4 (make-generator-oracle.ts), each keyed as
 * `index path`, from decision-dumps/make-oracle-cases.json; make-oracle-cases.test.ts checks
 * every list with make in the oracle job.
 * - `falsePositives`: lost reports where make reads the file and runs no generator, also with
 *   every variable set to it in the environment: the report of rc.16 was wrong.
 * - `environmentGaps`: lost reports where a value from the environment, or from a file the tool
 *   cannot see, makes make run the generator; the tool does not read these Makefiles, which
 *   name no old package (UNREAD_MAKEFILE_RULE).
 * - `makeUnknown`: lost reports where make stops with an error and no environment helps.
 * - `unverifiedGains`: new decisions on a file make stops on, so it cannot confirm them.
 */

interface MakeOracleCases {
  readonly falsePositives: readonly string[];
  readonly environmentGaps: readonly string[];
  readonly makeUnknown: readonly string[];
  readonly unverifiedGains: readonly string[];
}

const CASES = JSON.parse(
  readFileSync(join(import.meta.dirname, "decision-dumps", "make-oracle-cases.json"), "utf8"),
) as MakeOracleCases;

export const MAKE_FALSE_POSITIVES: ReadonlySet<string> = new Set(CASES.falsePositives);
export const MAKE_ENVIRONMENT_GAPS: ReadonlySet<string> = new Set(CASES.environmentGaps);
export const MAKE_UNKNOWN_LOSSES: ReadonlySet<string> = new Set(CASES.makeUnknown);
export const MAKE_UNVERIFIED_GAINS: ReadonlySet<string> = new Set(CASES.unverifiedGains);

/** `$(MAKE) -C api` in api/Makefile itself: from inside api/ there is no folder `api`. */
const RECURSE_INTO_SELF = "$(MAKE) -C api runs from inside api/, which has no folder api";
/** The root Makefile includes mk/a.mk with `include`, and the fixture has no rule to make it. */
const MISSING_INCLUDE = "a mandatory include mk/a.mk that the sub-make cannot find";
const STOPPING_KEYS = [343, 345, 346, 349, 360, 367, 368, 373, 374, 375, 382, 383, 385]
  .concat([387, 388, 389, 390, 392, 395, 401, 403, 405])
  .map((index): [string, string] => [`${index} api/Makefile`, RECURSE_INTO_SELF]);

/**
 * The environment gaps that make stops on even with a clean environment, each with the reason:
 * there make reads no whole file, so the clean run is "unknown", never "does not run". Every
 * other environment gap must read the whole file and run no generator when clean.
 */
export const MAKE_STOPPING_GAPS: ReadonlyMap<string, string> = new Map([
  ...STOPPING_KEYS,
  ["385 Makefile", `its sub-make reads api/Makefile, where ${RECURSE_INTO_SELF}`],
  ["397 Makefile", MISSING_INCLUDE],
  ["402 Makefile", MISSING_INCLUDE],
]);

/** The key of a fixture change: its project's index and its path. */
export const caseKey = (change: { readonly index?: number; readonly path: string }): string =>
  `${change.index} ${change.path}`;

/** Whether a change is a fixture change listed in `keys`. */
export const isListedFixture = (
  keys: ReadonlySet<string>,
  change: { readonly kind?: string; readonly index?: number; readonly path: string },
): boolean => change.kind === undefined && keys.has(caseKey(change));
