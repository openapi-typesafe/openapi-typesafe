import type { ManualStep } from "../domain/migration-findings.js";
import type { UnaccountedFile } from "./project-accounting.js";

/**
 * The version that a step at a pinned old package tells the user to write: the exact one that the
 * renamed dependencies of the manifests get, so the command and the manifest agree. The readers of
 * commands do not know it, so it is added to their steps in one place.
 */

const isPinned = (
  step: ManualStep,
): step is Extract<ManualStep, { kind: "versioned-command" | "pinned-package" }> =>
  step.kind === "versioned-command" || step.kind === "pinned-package";

/** The planned files, with the new version in each step at a pinned old package. */
export const withPinnedVersions = (
  planned: readonly UnaccountedFile[],
  newVersion: string,
): UnaccountedFile[] =>
  planned.map((file) => {
    const manualSteps = file.report.manualSteps.map((step) =>
      isPinned(step) ? { ...step, newVersion } : step,
    );
    return { ...file, report: { ...file.report, manualSteps } };
  });
