import type { FileMigration, ManualStep } from "./migration-findings.js";

/**
 * One place of a file can give the same step twice: the command line of `sh -c "…"` is read as
 * a word of the outer command and as a command of its own, and both name the old binary there.
 * A user reads such steps as two tasks, so a step of the same kind, place and text is kept once.
 * Steps are plain data built by the same code for one kind, so their JSON text is their key.
 */
export function uniqueSteps(steps: readonly ManualStep[]): ManualStep[] {
  const seen = new Set<string>();
  return steps.filter((step) => {
    const key = JSON.stringify(step);
    const isNew = !seen.has(key);
    seen.add(key);
    return isNew;
  });
}

/** A file migration whose manual steps are each kept once. */
export const withUniqueSteps = (migration: FileMigration): FileMigration => ({
  ...migration,
  manualSteps: uniqueSteps(migration.manualSteps),
});
