import { namePassingScripts } from "../domain/make-command-line-overrides.js";
import { namesOriginalPackage } from "../domain/package-names.js";
import type { ProjectCommandIndex } from "./project-command-index.js";

/** Whether callers pass a script of a manifest words that set names of the make call it runs. */
export type PassesMakeNames = (manifest: string, name: string) => boolean;

/**
 * The scripts whose make call gets command-line names from its callers' words
 * (make-command-line-overrides.ts `namePassingScripts`): each gets a step at its own line. The
 * project's commands are read only when a manifest names an old package.
 */
export async function makeNameScripts(
  manifests: readonly string[],
  texts: ReadonlyMap<string, string>,
  commandIndex: (() => Promise<ProjectCommandIndex>) | undefined,
): Promise<PassesMakeNames> {
  const isNeeded = manifests.some((path) => namesOriginalPackage(texts.get(path) ?? ""));
  if (commandIndex === undefined || !isNeeded) {
    return () => false;
  }
  const passing = namePassingScripts(await commandIndex());
  return (manifest, name) => passing.has(`${manifest}:${name}`);
}
