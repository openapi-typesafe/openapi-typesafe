import type { ManualStep } from "../migration-findings.js";
import { scriptCalls } from "../package-script-calls.js";
import type { PackageScripts } from "../package-scripts.js";
import { findInvocations } from "../shell-invocations/invocation-finder.js";
import { callerArgumentsSteps, passedFlags } from "./caller-arguments.js";

/** The scripts a package.json script may call: its own package's, and the workspace's. */
export interface ScriptScopes {
  readonly own: PackageScripts;
  readonly workspace: PackageScripts;
}

/**
 * The steps of a package.json script that passes words on to a script that runs the generator
 * (`npm run gen -- -it`, `pnpm -r gen -it`): the runner appends them to the generator's words,
 * which the tool does not rename (caller-arguments.ts). Literal words with no old flag give none.
 */
export function scriptCallSteps(
  text: string,
  location: string,
  scopes: ScriptScopes,
): ManualStep[] {
  const locate = () => location;
  const names = { own: scopes.own.names, workspace: scopes.workspace.names };
  return findInvocations(text).invocations.flatMap(({ words }) =>
    scriptCalls(
      words.map((word) => word.value),
      names,
    )
      .filter(({ name, isWorkspace }) =>
        (isWorkspace ? scopes.workspace : scopes.own).generators.has(name),
      )
      .flatMap(({ passed }) => callerArgumentsSteps(0, passedFlags(passed), locate))
      .flatMap(({ manualStep }) => manualStep ?? []),
  );
}
