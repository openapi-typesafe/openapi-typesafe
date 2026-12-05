import { fileKey } from "../shell-invocations/data-destinations.js";

/**
 * The files a Makefile includes are Makefile lines that make reads after a recipe remade them
 * (make-remade-files.ts): text a recipe writes there runs later, where the tool does not read
 * it, so the policy gives its old names steps (ADR-048 item 6, data-flow.ts `configData`). A
 * recipe names its own target by `$@`, so a rule that makes an included file writes it by
 * that name too.
 */

const SEPARATOR = "/";

/**
 * The project paths `paths` of the files a Makefile includes, as written from `folder`, where
 * its recipes run: a path outside the folder is left out, as no recipe writes it by that name.
 */
export function includedNames(paths: ReadonlySet<string>, folder: string): Set<string> {
  const prefix = folder === "" ? "" : `${folder}${SEPARATOR}`;
  return new Set(
    [...paths].flatMap((path) => (path.startsWith(prefix) ? [path.slice(prefix.length)] : [])),
  );
}

const DOLLAR = "$";
/** The ways a recipe names the target it makes. */
const TARGET_REFERENCES: readonly string[] = [`${DOLLAR}@`, `${DOLLAR}(@)`, `${DOLLAR}{@}`];

/**
 * Whether the recipe of a rule with `targets` writes a file key that make reads as Makefile
 * lines; `included` holds the paths of the included files as written from the Makefile's folder.
 */
export function includedConfig(
  targets: readonly string[],
  included: ReadonlySet<string>,
): (key: string) => boolean {
  const isMade = targets.some((target) => included.has(target));
  const names = [...included, ...(isMade ? TARGET_REFERENCES : [])];
  const keys = new Set(names.map(fileKey));
  return (key) => keys.has(key);
}
