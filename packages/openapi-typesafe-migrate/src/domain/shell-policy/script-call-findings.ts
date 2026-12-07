import type { ManualStep } from "../migration-findings.js";
import { scriptCalls } from "../package-script-calls.js";
import { findInvocations } from "../shell-invocations/invocation-finder.js";
import { passedOldFlags } from "./caller-arguments.js";

/** The scripts of a package.json: each one's names, and those that run the generator. */
export interface PackageScripts {
  readonly names: ReadonlySet<string>;
  readonly generators: ReadonlySet<string>;
}

/**
 * The steps of a package.json script that passes words on to a script that runs the generator
 * (`npm run gen -- -it`): the manager appends them to the generator's words, which the tool
 * does not rename (caller-arguments.ts). Literal words with no old flag give no step.
 */
export function scriptCallSteps(
  text: string,
  location: string,
  scripts: PackageScripts,
): ManualStep[] {
  return findInvocations(text).invocations.flatMap(({ words }) =>
    scriptCalls(
      words.map((word) => word.value),
      scripts.names,
    )
      .filter(({ name }) => scripts.generators.has(name))
      .map(({ passed }) => passedOldFlags(passed))
      .filter((flags) => flags.length > 0)
      .map((flags): ManualStep => ({ kind: "caller-arguments", location, flags })),
  );
}
