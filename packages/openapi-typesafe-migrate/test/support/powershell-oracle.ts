import { spawnSync } from "node:child_process";
import { ARE_ORACLES_REQUIRED, type Skipper } from "./bash-oracle.js";

/**
 * The real PowerShell 7 for the tests of the scripts that start the generator. `PWSH` names the
 * binary; one on the PATH is not used, so a run checks against it or says that it did not. The
 * `shell-oracles` CI job takes the one of the runner image and requires it.
 */

const PWSH_RE = /^PowerShell ([7-9]|\d{2,})\./;

const MISSING_PWSH = "no PowerShell oracle: PWSH does not name a PowerShell 7 binary or later.";

function pwshBinary(): string | undefined {
  const binary = process.env.PWSH;
  const run = binary ? spawnSync(binary, ["--version"], { encoding: "utf8" }) : undefined;
  return run?.status === 0 && PWSH_RE.test(run.stdout) ? binary : undefined;
}

const PWSH = pwshBinary();

if (PWSH === undefined && ARE_ORACLES_REQUIRED) {
  throw new Error(MISSING_PWSH);
}

/** The PowerShell oracle, or a skip of the test that says why there is none. */
export const pwshFor = (context: Skipper): string => PWSH ?? context.skip(MISSING_PWSH);
