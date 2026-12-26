import { namePassingScripts } from "../domain/make-command-line-overrides.js";
import { namesOriginalPackage } from "../domain/package-names.js";
import { scriptCaller } from "../domain/package-script-sites.js";
import type { CallerSite } from "../domain/shell-policy/script-run-flags.js";
import { isPending, type ReadContext, readRound } from "./makefile-read-context.js";
import type { ProjectCommandIndex } from "./project-command-index.js";
import { baseName, MANIFEST_FILE } from "./project-file-names.js";

/**
 * The places of the project's other files that run a script of a manifest (ADR-048, eighteenth
 * review): `npm run gen -- -it` in a CI step, a recipe or a script, with the words the package
 * manager appends to the script's command (package-script-sites.ts). A script that runs the
 * generator gets a step at each such place that passes old flags or words the tool does not see.
 * A script whose make call gets command-line names from its callers' words gets a step at its
 * own line (make-command-line-overrides.ts `namePassingScripts`). The scripts of the manifests
 * that call it, also across a workspace, are read with their manifest (script-call-findings.ts).
 * The project's commands are read only when a manifest names an old package.
 */

/** The callers of each manifest script, by the manifest's path and the script's name. */
export type ManifestScriptCallers = (manifest: string, name: string) => readonly CallerSite[];

/** What the manifests' scripts are read with from the rest of the project. */
export interface ManifestScriptCalls {
  readonly scriptCallers: ManifestScriptCallers;
  /**
   * The scripts of other manifests that run a script (`npm run types -w web -- -it`, `pnpm -r
   * types -it`): their old flags refuse its rename as one group (round 27), and their steps are
   * given where they are written, with their own manifest.
   */
  readonly scriptRefusers: ManifestScriptCallers;
  /** Whether callers pass a script words that set names of the make call it runs. */
  readonly passesMakeNames: (manifest: string, name: string) => boolean;
}

const NO_CALLS: ManifestScriptCalls = {
  scriptCallers: () => [],
  scriptRefusers: () => [],
  passesMakeNames: () => false,
};

/** The callers of the manifests' scripts outside each manifest (above). */
export async function manifestScriptCallers(
  paths: readonly string[],
  context: ReadContext,
  commandIndex: (() => Promise<ProjectCommandIndex>) | undefined,
): Promise<ManifestScriptCalls> {
  const manifests = paths.filter((path) => baseName(path) === MANIFEST_FILE);
  if (commandIndex === undefined || manifests.length === 0) {
    return NO_CALLS;
  }
  const pending = manifests.filter((path) => isPending(path, context));
  if (pending.length > 0) {
    await readRound({ pending, unknown: [], folders: [] }, context);
  }
  if (!manifests.some((path) => namesOriginalPackage(context.texts.get(path) ?? ""))) {
    return NO_CALLS;
  }
  const { commands, calls } = await commandIndex();
  const passing = namePassingScripts({ commands, calls });
  return {
    scriptCallers: (manifest, name) =>
      calls
        .callers(manifest, name)
        .filter(({ command }) => command.script === undefined)
        .map((call) => scriptCaller(call).site),
    scriptRefusers: (manifest, name) =>
      calls
        .callers(manifest, name)
        .filter(({ command }) => command.script !== undefined && command.path !== manifest)
        .map((call) => scriptCaller(call).site),
    passesMakeNames: (manifest, name) => passing.has(`${manifest}:${name}`),
  };
}
