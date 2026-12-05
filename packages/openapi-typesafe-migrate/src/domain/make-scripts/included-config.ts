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

const TARGET_KEYS: ReadonlySet<string> = new Set(TARGET_REFERENCES.map(fileKey));

/** Whether the recipe of a rule with some targets writes a file key make reads as lines. */
export type IncludedConfig = (targets: readonly string[]) => (key: string) => boolean;

/**
 * The file keys that the recipes of a Makefile write and make reads as Makefile lines, by the
 * targets of each rule; `included` holds the paths of the included files as written from the
 * Makefile's folder. The keys are built once, so a Makefile with many rules and includes is
 * read in linear work.
 */
export function includedConfig(included: ReadonlySet<string>): IncludedConfig {
  const keys = new Set([...included].map(fileKey));
  const isIncluded = (key: string): boolean => keys.has(key);
  const isIncludedOrTarget = (key: string): boolean => keys.has(key) || TARGET_KEYS.has(key);
  return (targets) =>
    targets.some((target) => included.has(target)) ? isIncludedOrTarget : isIncluded;
}
