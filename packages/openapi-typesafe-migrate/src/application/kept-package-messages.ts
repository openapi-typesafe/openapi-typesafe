import type { ManualStep } from "../domain/migration-findings.js";
import { MIGRATED_GENERATOR_COMMAND, PACKAGE_RENAMES } from "../domain/package-names.js";

/** The text of a step on a package command that the tool kept (CODING_PRINCIPLES 7.8). */

const REMOVED_PACKAGE_NOTE =
  "the migration takes it out of the manifests, and pnpm and yarn fail on removing a package " +
  "that is not there: delete the command, or keep it for an install the tool does not see";

const PINNED_PROGRAM_NOTE =
  "no version of the new package matches the pinned one, so the tool renamed neither; " +
  "change both together, the package to";

/**
 * A package command that the tool kept: a pinned old package (with the old program a launch of
 * it runs, `npx -p openapi-typescript@7 openapi-typescript spec`), or a removal of one.
 */
export function keptPackageMessage(
  step: Extract<ManualStep, { kind: "pinned-package" | "removed-package-kept" }>,
): string {
  const successor = PACKAGE_RENAMES.get(step.name) ?? step.name;
  if (step.kind === "removed-package-kept") {
    return `${step.location} removes ${step.name}, kept as it is: ${REMOVED_PACKAGE_NOTE}`;
  }
  const pinned = `${step.location} names a pinned ${step.name}@<version>`;
  return step.program === undefined
    ? `${pinned}: change it to ${successor}@<version>`
    : `${pinned} and runs its program ${step.program}: ${PINNED_PROGRAM_NOTE} ` +
        `${successor}@<version> and the program to ${MIGRATED_GENERATOR_COMMAND}`;
}
