import { spawnSync } from "node:child_process";
import { ARE_ORACLES_REQUIRED, type Skipper } from "./bash-oracle.js";

/**
 * The real just for the differential tests of the just front-end. `JUST` names the binary
 * (scripts/build-shell-oracles.sh installs the pinned one); a `just` on the PATH is not used, so
 * a run checks against a known version or says that it did not.
 */

const JUST_RE = /^just 1\./;

const MISSING_JUST =
  "no just oracle: JUST does not name a just 1 binary " +
  "(scripts/build-shell-oracles.sh installs the pinned version).";

function justBinary(): string | undefined {
  const binary = process.env.JUST;
  const run =
    binary === undefined ? undefined : spawnSync(binary, ["--version"], { encoding: "utf8" });
  return run?.status === 0 && JUST_RE.test(run.stdout) ? binary : undefined;
}

const JUST = justBinary();

if (JUST === undefined && ARE_ORACLES_REQUIRED) {
  throw new Error(MISSING_JUST);
}

/** The just oracle, or a skip of the test that says why there is none. */
export const justFor = (context: Skipper): string => JUST ?? context.skip(MISSING_JUST);
